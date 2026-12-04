import type { HttpRequest, HttpResponse } from 'react-native-nitro-http-server';
import { SCHEMA_VERSION } from '../../data/database/schema';
import {
  getDeviceIdentifier,
  listProviderConfigurations,
  upsertPairedDevice,
} from '../../data/database/repository';
import { readApiKey, storeApiKey } from '../../data/secure_storage';
import { getCurrentSynchronizationCursor } from '../../data/database/changeLog';
import {
  listAttachmentInventory,
  readAttachmentPayload,
  writeAttachmentPayload,
} from './attachmentTransfer';
import { listSynchronizedCredentialIdentifiers } from './credentialIdentifiers';
import { publishSynchronizationService } from './discovery';
import {
  getOrCreateLocalPairingIdentity,
  getPairedPeer,
  listPairedPeers,
  savePairedPeer,
} from './pairingIdentity';
import {
  buildJsonResponse,
  parseJsonRequest,
  startSynchronizationServer,
  type SynchronizationServerHandle,
} from './localServer';
import { applyIncomingRecords, readRecordsSince } from './recordStore';
import {
  isPairingSecretValid,
  resolvePairingMode,
} from './realtimeSynchronization';
import {
  SESSION_LIFETIME_MILLISECONDS,
  buildKeyFingerprint,
  decryptEnvelope,
  derivePersistentSessionKey,
  deriveSessionKey,
  encryptEnvelope,
  generateSessionToken,
} from './sessionCrypto';
import {
  SESSION_TOKEN_HEADER,
  SYNCHRONIZATION_ENDPOINTS,
  SYNCHRONIZATION_PROTOCOL_VERSION,
  isPath,
  type AttachmentInventoryResponse,
  type AttachmentPushResponse,
  type DeviceCapabilities,
  type EncryptedEnvelopeMessage,
  type PairingMode,
  type PairingRequest,
  type PairingResponse,
  type ProviderCredentialPayload,
  type PullRequest,
  type PullResponse,
  type PushRequest,
  type PushResponse,
  type SynchronizationErrorResponse,
  type SynchronizationFailureReason,
} from './protocol';

export interface StartHostSessionOptions {
  displayName: string;
  onEvent?: (message: string) => void;
  /** 接收对端推送、写库之前调用（用于同步前快照）；抛错时拒绝本次推送。 */
  beforeApplyingRemoteRecords?: (peerDisplayName: string) => Promise<void>;
}

export interface SynchronizationHostSession {
  port: number;
  pairingCode: string;
  pairingMode: PairingMode;
  displayName: string;
  stop(): Promise<void>;
}

interface HostSessionState {
  sessionKey: string;
  pairingSalt: string;
  pairingCode: string;
  /** 本机长期密钥；persistent 模式下用它派生会话密钥并下发给对端。 */
  pairingSecret: string;
  pairingMode: PairingMode;
  displayName: string;
  sessionToken: string | null;
  expiresAt: number;
  pairedDeviceIdentifier: string | null;
  emit: (message: string) => void;
  beforeApplyingRemoteRecords?: (peerDisplayName: string) => Promise<void>;
}

function failure(
  statusCode: number,
  reason: SynchronizationFailureReason,
  message: string,
): HttpResponse {
  const body: SynchronizationErrorResponse = { error: reason, message };
  return buildJsonResponse(statusCode, body);
}

function encryptedSuccess(payload: unknown, sessionKey: string): HttpResponse {
  const body: EncryptedEnvelopeMessage = {
    envelope: encryptEnvelope(payload, sessionKey),
  };
  return buildJsonResponse(200, body);
}

function readEnvelope<T>(request: HttpRequest, sessionKey: string): T | null {
  const message = parseJsonRequest<EncryptedEnvelopeMessage>(request);
  if (message === null || message.envelope === undefined) {
    return null;
  }
  return decryptEnvelope<T>(message.envelope, sessionKey);
}

function readHeader(request: HttpRequest, name: string): string | null {
  const headers = request.headers ?? {};
  const match = Object.entries(headers).find(
    ([key]) => key.toLowerCase() === name.toLowerCase(),
  );
  return match?.[1] ?? null;
}

function requestPath(request: HttpRequest): string {
  const questionMarkIndex = request.path.indexOf('?');
  return questionMarkIndex === -1
    ? request.path
    : request.path.slice(0, questionMarkIndex);
}

function isSessionValid(state: HostSessionState, request: HttpRequest): boolean {
  if (state.sessionToken === null || Date.now() >= state.expiresAt) {
    return false;
  }
  return readHeader(request, SESSION_TOKEN_HEADER) === state.sessionToken;
}

async function readLocalCredentials(): Promise<ProviderCredentialPayload[]> {
  const credentials: ProviderCredentialPayload[] = [];
  const identifiers = listSynchronizedCredentialIdentifiers(
    listProviderConfigurations().map(configuration => configuration.identifier),
  );
  for (const providerIdentifier of identifiers) {
    const apiKey = await readApiKey(providerIdentifier);
    if (apiKey !== null) {
      credentials.push({ providerIdentifier, apiKey });
    }
  }
  return credentials;
}

async function writeRemoteCredentials(
  credentials: readonly ProviderCredentialPayload[] | undefined,
): Promise<number> {
  if (!Array.isArray(credentials)) {
    return 0;
  }
  let written = 0;
  for (const credential of credentials) {
    if (
      typeof credential?.providerIdentifier !== 'string' ||
      typeof credential.apiKey !== 'string' ||
      credential.providerIdentifier.length === 0 ||
      credential.apiKey.length === 0
    ) {
      continue;
    }
    await storeApiKey(credential.providerIdentifier, credential.apiKey);
    written += 1;
  }
  return written;
}

export function createSynchronizationRequestHandler(
  state: HostSessionState,
): (request: HttpRequest) => Promise<HttpResponse> | HttpResponse {
  const capabilities: DeviceCapabilities = {
    protocolVersion: SYNCHRONIZATION_PROTOCOL_VERSION,
    schemaVersion: SCHEMA_VERSION,
    deviceIdentifier: getDeviceIdentifier(),
    displayName: state.displayName,
    pairingMode: state.pairingMode,
    attachmentCount: 0,
    serverTime: Date.now(),
    pairingSalt: state.pairingSalt,
  };

  return async (request: HttpRequest): Promise<HttpResponse> => {
    const path = requestPath(request);
    const method = request.method.toUpperCase();

    if (
      method === 'GET' &&
      path === SYNCHRONIZATION_ENDPOINTS.capabilities.path
    ) {
      return buildJsonResponse(200, {
        ...capabilities,
        attachmentCount: listAttachmentInventory().length,
        serverTime: Date.now(),
      });
    }

    if (method === 'POST' && path === SYNCHRONIZATION_ENDPOINTS.pair.path) {
      const pairing = readEnvelope<PairingRequest>(request, state.sessionKey);
      if (pairing === null) {
        return failure(401, 'decryption-failed', '配对凭据不正确，请重新配对');
      }
      const hasValidIdentity =
        typeof pairing.deviceIdentifier === 'string' &&
        pairing.deviceIdentifier.length > 0 &&
        typeof pairing.displayName === 'string';
      const accepted =
        state.pairingMode === 'persistent'
          ? pairing.pairingSecret === state.pairingSecret
          : pairing.pairingCode === state.pairingCode;
      if (!hasValidIdentity || !accepted) {
        return failure(401, 'pairing-required', '配对凭据不正确，请重新配对');
      }

      if (
        isPairingSecretValid(pairing.clientPairingSecret) &&
        typeof pairing.clientPairingSalt === 'string' &&
        pairing.clientPairingSalt.length >= 16
      ) {
        savePairedPeer({
          deviceIdentifier: pairing.deviceIdentifier,
          displayName: pairing.displayName,
          pairingSecret: pairing.clientPairingSecret,
          pairingSalt: pairing.clientPairingSalt,
          pairingCode:
            typeof pairing.clientPairingCode === 'string'
              ? pairing.clientPairingCode
              : '',
          pairedAt: Date.now(),
        });
      }

      const serverTime = Date.now();
      state.sessionToken = generateSessionToken();
      state.expiresAt = serverTime + SESSION_LIFETIME_MILLISECONDS;
      state.pairedDeviceIdentifier = pairing.deviceIdentifier;
      upsertPairedDevice(
        pairing.deviceIdentifier,
        pairing.displayName,
        buildKeyFingerprint(state.sessionKey),
        serverTime,
      );
      state.emit(`设备 ${pairing.displayName} 已配对`);

      const response: PairingResponse = {
        sessionToken: state.sessionToken,
        expiresAt: state.expiresAt,
        clockOffsetMilliseconds:
          serverTime -
          (typeof pairing.clientTime === 'number' ? pairing.clientTime : serverTime),
        pairingSecret: state.pairingSecret,
        pairingSalt: state.pairingSalt,
        // 本次服务可能仍是 code 模式；下发配对码让对端立刻能免输入重连，
        // 不必等服务端重启切到 persistent 模式。
        pairingCode: state.pairingCode,
        deviceIdentifier: capabilities.deviceIdentifier,
        displayName: state.displayName,
      };
      return encryptedSuccess(response, state.sessionKey);
    }

    if (!isSessionValid(state, request)) {
      return failure(
        401,
        Date.now() >= state.expiresAt ? 'session-expired' : 'pairing-required',
        '会话未配对或已过期，请重新配对',
      );
    }

    if (method === 'POST' && path === SYNCHRONIZATION_ENDPOINTS.pull.path) {
      const pull = readEnvelope<PullRequest>(request, state.sessionKey);
      if (pull === null) {
        return failure(400, 'decryption-failed', '无法解密拉取请求');
      }
      const batch = readRecordsSince(
        typeof pull.sinceCursor === 'number' ? pull.sinceCursor : 0,
        Array.isArray(pull.entityNames) ? pull.entityNames : undefined,
      );
      const response: PullResponse = {
        records: batch.records,
        nextCursor: batch.nextCursor,
        serverTime: Date.now(),
        credentials: await readLocalCredentials(),
      };
      state.emit(`响应拉取请求，返回 ${batch.records.length} 条记录`);
      return encryptedSuccess(response, state.sessionKey);
    }

    if (method === 'POST' && path === SYNCHRONIZATION_ENDPOINTS.push.path) {
      const push = readEnvelope<PushRequest>(request, state.sessionKey);
      if (push === null || !Array.isArray(push.records)) {
        return failure(400, 'decryption-failed', '无法解密推送请求');
      }
      if (
        push.records.length > 0 &&
        state.beforeApplyingRemoteRecords !== undefined
      ) {
        try {
          const peerName =
            state.pairedDeviceIdentifier === null
              ? ''
              : getPairedPeer(state.pairedDeviceIdentifier)?.displayName ?? '';
          await state.beforeApplyingRemoteRecords(peerName);
        } catch (error) {
          const message = error instanceof Error ? error.message : '未知原因';
          state.emit(`同步前快照失败，已拒绝本次推送：${message}`);
          return failure(500, 'unknown', `对端同步前快照失败：${message}`);
        }
      }
      const result = applyIncomingRecords(push.records);
      const credentialCount = await writeRemoteCredentials(push.credentials);
      state.emit(
        `接收 ${push.records.length} 条记录，写入 ${result.writtenCount} 条，凭据 ${credentialCount} 条`,
      );
      const response: PushResponse = {
        acceptedIdentifiers: result.acceptedIdentifiers,
        rejectedIdentifiers: result.rejectedIdentifiers,
        nextCursor: getCurrentSynchronizationCursor(),
      };
      return encryptedSuccess(response, state.sessionKey);
    }

    if (
      method === 'POST' &&
      path === SYNCHRONIZATION_ENDPOINTS.inventory.path
    ) {
      const inventory = readEnvelope<Record<string, never>>(
        request,
        state.sessionKey,
      );
      if (inventory === null) {
        return failure(400, 'decryption-failed', '无法解密附件清单请求');
      }
      const response: AttachmentInventoryResponse = {
        attachments: listAttachmentInventory(),
      };
      return encryptedSuccess(response, state.sessionKey);
    }

    if (
      method === 'GET' &&
      isPath(path, SYNCHRONIZATION_ENDPOINTS.attachment.path)
    ) {
      const sha256 = path
        .slice(SYNCHRONIZATION_ENDPOINTS.attachment.path.length)
        .replace(/^\//, '');
      if (!/^[0-9a-f]{64}$/i.test(sha256)) {
        return failure(400, 'unknown', '附件哈希不合法');
      }
      const payload = await readAttachmentPayload(sha256);
      if (payload === null) {
        return failure(404, 'unknown', '本机没有该附件');
      }
      return encryptedSuccess(payload, state.sessionKey);
    }

    if (
      method === 'POST' &&
      path === SYNCHRONIZATION_ENDPOINTS.uploadAttachment.path
    ) {
      const payload = readEnvelope<{
        sha256: string;
        mimeType: string;
        byteLength: number;
        base64Data: string;
      }>(request, state.sessionKey);
      if (payload === null) {
        return failure(400, 'decryption-failed', '无法解密附件载荷');
      }
      const accepted = await writeAttachmentPayload(payload);
      const response: AttachmentPushResponse = {
        sha256: payload.sha256,
        accepted,
      };
      return encryptedSuccess(response, state.sessionKey);
    }

    return failure(404, 'unknown', `不支持的路径 ${path}`);
  };
}

export async function startHostSession(
  options: StartHostSessionOptions,
): Promise<SynchronizationHostSession> {
  const identity = getOrCreateLocalPairingIdentity();
  const pairingMode = resolvePairingMode(listPairedPeers().length);
  const sessionKey =
    pairingMode === 'persistent'
      ? derivePersistentSessionKey(
          identity.pairingSecret,
          identity.pairingSalt,
        )
      : deriveSessionKey(identity.pairingCode, identity.pairingSalt);
  const emit = options.onEvent ?? (() => undefined);
  const state: HostSessionState = {
    sessionKey,
    pairingSalt: identity.pairingSalt,
    pairingCode: identity.pairingCode,
    pairingSecret: identity.pairingSecret,
    pairingMode,
    displayName: options.displayName,
    sessionToken: null,
    expiresAt: 0,
    pairedDeviceIdentifier: null,
    emit,
    beforeApplyingRemoteRecords: options.beforeApplyingRemoteRecords,
  };

  const server: SynchronizationServerHandle =
    await startSynchronizationServer(createSynchronizationRequestHandler(state));
  const deviceIdentifier = getDeviceIdentifier();

  let publication: Awaited<
    ReturnType<typeof publishSynchronizationService>
  > | null = null;
  try {
    publication = await publishSynchronizationService({
      port: server.port,
      deviceIdentifier,
      displayName: options.displayName,
      pairingSalt: identity.pairingSalt,
      pairingMode,
      schemaVersion: SCHEMA_VERSION,
    });
  } catch (error) {
    await server.stop();
    throw new Error(
      `局域网服务广播失败：${error instanceof Error ? error.message : '未知原因'}`,
    );
  }

  if (pairingMode === 'persistent') {
    emit(
      `同步服务已启动（端口 ${server.port}），已配对设备会自动同步，无需再输入配对码`,
    );
  } else {
    emit(
      `同步服务已启动（端口 ${server.port}），首次配对码 ${identity.pairingCode}`,
    );
  }

  return {
    port: server.port,
    pairingCode: identity.pairingCode,
    pairingMode,
    displayName: options.displayName,
    async stop() {
      await publication?.stop();
      await server.stop();
      emit('同步服务已关闭');
    },
  };
}
