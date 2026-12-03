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
import { publishSynchronizationService } from './discovery';
import {
  buildJsonResponse,
  parseJsonRequest,
  startSynchronizationServer,
  type SynchronizationServerHandle,
} from './localServer';
import { applyIncomingRecords, readRecordsSince } from './recordStore';
import {
  SESSION_LIFETIME_MILLISECONDS,
  buildKeyFingerprint,
  decryptEnvelope,
  deriveSessionKeyMaterial,
  encryptEnvelope,
  generatePairingCode,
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
  /** 服务端是否允许把本机模型凭据发给对端，或接受对端凭据写入本机钥匙串。 */
  allowCredentialSynchronization?: boolean;
  onEvent?: (message: string) => void;
}

export interface SynchronizationHostSession {
  port: number;
  pairingCode: string;
  displayName: string;
  stop(): Promise<void>;
}

interface HostSessionState {
  sessionKey: string;
  pairingSalt: string;
  pairingCode: string;
  displayName: string;
  sessionToken: string | null;
  expiresAt: number;
  pairedDeviceIdentifier: string | null;
  allowCredentialSynchronization: boolean;
  emit: (message: string) => void;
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
  const configurations = listProviderConfigurations();
  const credentials: ProviderCredentialPayload[] = [];
  for (const configuration of configurations) {
    const apiKey = await readApiKey(configuration.identifier);
    if (apiKey !== null) {
      credentials.push({
        providerIdentifier: configuration.identifier,
        apiKey,
      });
    }
  }
  return credentials;
}

async function writeRemoteCredentials(
  credentials: readonly ProviderCredentialPayload[],
): Promise<number> {
  let written = 0;
  for (const credential of credentials) {
    if (
      typeof credential.providerIdentifier !== 'string' ||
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
        return failure(401, 'decryption-failed', '配对码不正确或会话盐已变化');
      }
      if (
        typeof pairing.deviceIdentifier !== 'string' ||
        typeof pairing.displayName !== 'string' ||
        pairing.pairingCode !== state.pairingCode
      ) {
        return failure(401, 'pairing-required', '配对请求不合法');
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
      };
      if (
        state.allowCredentialSynchronization &&
        pull.includeCredentials === true
      ) {
        response.credentials = await readLocalCredentials();
      }
      state.emit(`响应拉取请求，返回 ${batch.records.length} 条记录`);
      return encryptedSuccess(response, state.sessionKey);
    }

    if (method === 'POST' && path === SYNCHRONIZATION_ENDPOINTS.push.path) {
      const push = readEnvelope<PushRequest>(request, state.sessionKey);
      if (push === null || !Array.isArray(push.records)) {
        return failure(400, 'decryption-failed', '无法解密推送请求');
      }
      const result = applyIncomingRecords(push.records);
      let credentialCount = 0;
      if (
        state.allowCredentialSynchronization &&
        push.includeCredentials === true &&
        Array.isArray(push.credentials)
      ) {
        credentialCount = await writeRemoteCredentials(push.credentials);
      }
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
  const pairingCode = generatePairingCode();
  const { salt, sessionKey } = deriveSessionKeyMaterial(pairingCode);
  const emit = options.onEvent ?? (() => undefined);
  const state: HostSessionState = {
    sessionKey,
    pairingSalt: salt,
    pairingCode,
    displayName: options.displayName,
    sessionToken: null,
    expiresAt: 0,
    pairedDeviceIdentifier: null,
    allowCredentialSynchronization:
      options.allowCredentialSynchronization ?? false,
    emit,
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
      pairingSalt: salt,
      schemaVersion: SCHEMA_VERSION,
    });
  } catch (error) {
    await server.stop();
    throw new Error(
      `局域网服务广播失败：${error instanceof Error ? error.message : '未知原因'}`,
    );
  }

  emit(`同步服务已启动，端口 ${server.port}，配对码 ${pairingCode}`);

  return {
    port: server.port,
    pairingCode,
    displayName: options.displayName,
    async stop() {
      await publication?.stop();
      await server.stop();
      emit('同步服务已关闭');
    },
  };
}
