import { SCHEMA_VERSION } from '../../data/database/schema';
import {
  getDeviceIdentifier,
  getSetting,
  listProviderConfigurations,
  setSetting,
  upsertPairedDevice,
} from '../../data/database/repository';
import { readApiKey, storeApiKey } from '../../data/secure_storage';
import {
  findMissingAttachments,
  listAttachmentInventory,
  readAttachmentPayload,
  writeAttachmentPayload,
  type AttachmentDescriptor,
} from './attachmentTransfer';
import { listSynchronizedCredentialIdentifiers } from './credentialIdentifiers';
import type { DiscoveredSynchronizationService } from './discovery';
import {
  buildManualBaseUrl,
  buildManualService,
  type ManualHostAddress,
} from './manualHost';
import {
  getOrCreateLocalPairingIdentity,
  getPairedPeer,
  savePairedPeer,
} from './pairingIdentity';
import { applyIncomingRecords, readAllRecords } from './recordStore';
import {
  isPairingCodeComplete,
  isPairingSecretValid,
} from './realtimeSynchronization';
import {
  buildKeyFingerprint,
  decryptEnvelope,
  derivePersistentSessionKey,
  deriveSessionKey,
  encryptEnvelope,
} from './sessionCrypto';
import {
  MAXIMUM_ATTACHMENTS_PER_SYNCHRONIZATION,
  SESSION_TOKEN_HEADER,
  SYNCHRONIZATION_ENDPOINTS,
  SYNCHRONIZATION_PROTOCOL_VERSION,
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
} from './protocol';

const SYNCHRONIZATION_ROUND_COUNT = 2;
const CURSOR_SETTING_PREFIX = 'local_synchronization_cursor_';
const REQUEST_TIMEOUT_MILLISECONDS = 120_000;

export interface SynchronizeWithHostOptions {
  service: DiscoveredSynchronizationService;
  /** code 模式（首次配对）必填；persistent 模式忽略。 */
  pairingCode?: string;
  displayName: string;
  maximumAttachments?: number;
  onEvent?: (message: string) => void;
  fetchImplementation?: typeof fetch;
  signal?: AbortSignal;
  /**
   * 第一次要写入对端非空数据之前调用一次（用于同步前快照）；没有对端变更时不调用。
   * 抛错会中止本次同步，宁可不同步也不在没有回滚点的情况下改库。
   */
  beforeApplyingRemoteRecords?: (peerDisplayName: string) => Promise<void>;
}

export interface SynchronizationSummary {
  peerDeviceIdentifier: string;
  peerDisplayName: string;
  peerPairingMode: PairingMode;
  pulledRecordCount: number;
  pushedRecordCount: number;
  writtenRecordCount: number;
  downloadedAttachmentCount: number;
  uploadedAttachmentCount: number;
  skippedAttachmentCount: number;
  credentialCount: number;
  clockOffsetMilliseconds: number;
  cursor: number;
}

async function requestJson(
  url: string,
  init: RequestInit,
  fetchImplementation: typeof fetch,
  signal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MILLISECONDS,
  );
  const abortFromCaller = () => controller.abort();
  signal?.addEventListener('abort', abortFromCaller);
  if (signal?.aborted === true) {
    controller.abort();
  }
  try {
    const response = await fetchImplementation(url, {
      ...init,
      signal: controller.signal,
    });
    return response;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abortFromCaller);
  }
}

async function throwIfFailure(response: Response): Promise<void> {
  if (response.ok) {
    return;
  }
  let message = `同步服务返回 HTTP ${response.status}`;
  try {
    const body = (await response.json()) as SynchronizationErrorResponse;
    if (typeof body.message === 'string') {
      message = body.message;
    }
  } catch {
    // 错误响应不是 JSON，保留 HTTP 状态码信息。
  }
  throw new Error(message);
}

function buildEncryptedBody(payload: unknown, sessionKey: string): string {
  const message: EncryptedEnvelopeMessage = {
    envelope: encryptEnvelope(payload, sessionKey),
  };
  return JSON.stringify(message);
}

async function readEncryptedResponse<T>(
  response: Response,
  sessionKey: string,
): Promise<T> {
  const body = (await response.json()) as EncryptedEnvelopeMessage;
  const decrypted = decryptEnvelope<T>(body.envelope, sessionKey);
  if (decrypted === null) {
    throw new Error('同步服务响应无法解密，两端配对凭据可能不一致');
  }
  return decrypted;
}

async function fetchCapabilities(
  baseUrl: string,
  fetchImplementation: typeof fetch,
  signal?: AbortSignal,
): Promise<DeviceCapabilities> {
  const response = await requestJson(
    `${baseUrl}${SYNCHRONIZATION_ENDPOINTS.capabilities.path}`,
    { method: 'GET' },
    fetchImplementation,
    signal,
  );
  await throwIfFailure(response);
  const capabilities = (await response.json()) as DeviceCapabilities;
  if (capabilities.protocolVersion !== SYNCHRONIZATION_PROTOCOL_VERSION) {
    throw new Error(
      `两端同步协议版本不一致（本机 ${SYNCHRONIZATION_PROTOCOL_VERSION}，对端 ${capabilities.protocolVersion}），请升级到同一版本`,
    );
  }
  if (capabilities.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(
      `两端数据库版本不一致（本机 ${SCHEMA_VERSION}，对端 ${capabilities.schemaVersion}），请先升级 App`,
    );
  }
  return capabilities;
}

/**
 * 手动输入 IP:端口时先探测一次对端，校验协议与数据库版本，
 * 并把对端能力补成与 mDNS 扫描结果同形的服务对象。
 */
export async function probeManualHost(
  address: ManualHostAddress,
  fetchImplementation: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<DiscoveredSynchronizationService> {
  const capabilities = await fetchCapabilities(
    buildManualBaseUrl(address),
    fetchImplementation,
    signal,
  );
  if (capabilities.deviceIdentifier === getDeviceIdentifier()) {
    throw new Error('这是本机自己的地址，请输入另一台设备同步页显示的地址');
  }
  return buildManualService(address, capabilities);
}

async function postEncrypted<TResponse>(
  baseUrl: string,
  endpointPath: string,
  payload: unknown,
  sessionKey: string,
  sessionToken: string | null,
  fetchImplementation: typeof fetch,
  signal?: AbortSignal,
): Promise<TResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
  };
  if (sessionToken !== null) {
    headers[SESSION_TOKEN_HEADER] = sessionToken;
  }
  const response = await requestJson(
    `${baseUrl}${endpointPath}`,
    {
      method: 'POST',
      headers,
      body: buildEncryptedBody(payload, sessionKey),
    },
    fetchImplementation,
    signal,
  );
  await throwIfFailure(response);
  return readEncryptedResponse<TResponse>(response, sessionKey);
}

async function getEncrypted<TResponse>(
  baseUrl: string,
  endpointPath: string,
  sessionKey: string,
  sessionToken: string,
  fetchImplementation: typeof fetch,
  signal?: AbortSignal,
): Promise<TResponse> {
  const response = await requestJson(
    `${baseUrl}${endpointPath}`,
    {
      method: 'GET',
      headers: { [SESSION_TOKEN_HEADER]: sessionToken },
    },
    fetchImplementation,
    signal,
  );
  await throwIfFailure(response);
  return readEncryptedResponse<TResponse>(response, sessionKey);
}

async function collectLocalCredentials(): Promise<
  ProviderCredentialPayload[]
> {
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

async function storeRemoteCredentials(
  credentials: readonly ProviderCredentialPayload[] | undefined,
): Promise<number> {
  if (!Array.isArray(credentials)) {
    return 0;
  }
  let written = 0;
  for (const credential of credentials) {
    if (
      typeof credential?.providerIdentifier === 'string' &&
      typeof credential.apiKey === 'string' &&
      credential.providerIdentifier.length > 0 &&
      credential.apiKey.length > 0
    ) {
      await storeApiKey(credential.providerIdentifier, credential.apiKey);
      written += 1;
    }
  }
  return written;
}

/**
 * 客户端主导的双向同步：
 * 1. 协商版本；code 模式用一次性六位配对码、persistent 模式用长期配对密钥派生会话密钥；
 * 2. 配对成功后交换并持久化彼此的长期密钥，之后免码自动重连；
 * 3. 两轮「按游标拉取 → LWW 合并 → 全量推送」，让两端收敛到同一记录集合；
 * 4. 比对附件清单，按 SHA-256 补齐缺失文件；
 * 5. 大模型配置与 API Key 始终随数据在加密信封内同步，落钥匙串，不写 SQLite。
 */
export async function synchronizeWithHost(
  options: SynchronizeWithHostOptions,
): Promise<SynchronizationSummary> {
  const emit = options.onEvent ?? (() => undefined);
  const fetchImplementation = options.fetchImplementation ?? fetch;
  const maximumAttachments =
    options.maximumAttachments ?? MAXIMUM_ATTACHMENTS_PER_SYNCHRONIZATION;
  const { baseUrl, announcement } = options.service;

  emit('正在读取对端能力…');
  const capabilities = await fetchCapabilities(
    baseUrl,
    fetchImplementation,
    options.signal,
  );
  const pairingSalt = capabilities.pairingSalt || announcement.pairingSalt;
  const pairingMode: PairingMode =
    capabilities.pairingMode ?? announcement.pairingMode ?? 'code';
  const identity = getOrCreateLocalPairingIdentity();
  const peer = getPairedPeer(capabilities.deviceIdentifier);

  let sessionKey: string;
  let pairingCode: string | undefined;
  let pairingSecret: string | undefined;
  if (pairingMode === 'persistent') {
    if (peer === null) {
      throw new Error('该设备尚未完成配对，请先在同步页输入一次配对码');
    }
    sessionKey = derivePersistentSessionKey(peer.pairingSecret, pairingSalt);
    pairingSecret = peer.pairingSecret;
  } else {
    // 自动重连时服务端可能还没重启、仍广播 code 模式；用首次配对时保存的码。
    const normalizedCode = (
      options.pairingCode ??
      peer?.pairingCode ??
      ''
    ).replace(/\D/g, '');
    if (!isPairingCodeComplete(normalizedCode)) {
      throw new Error('请输入对端显示的六位配对码');
    }
    sessionKey = deriveSessionKey(normalizedCode, pairingSalt);
    pairingCode = normalizedCode;
  }

  emit('正在配对…');
  const pairingRequest: PairingRequest = {
    deviceIdentifier: getDeviceIdentifier(),
    displayName: options.displayName,
    clientPairingSecret: identity.pairingSecret,
    clientPairingSalt: identity.pairingSalt,
    clientPairingCode: identity.pairingCode,
    pairingCode,
    pairingSecret,
    clientTime: Date.now(),
  };
  const pairing = await postEncrypted<PairingResponse>(
    baseUrl,
    SYNCHRONIZATION_ENDPOINTS.pair.path,
    pairingRequest,
    sessionKey,
    null,
    fetchImplementation,
    options.signal,
  );
  if (isPairingSecretValid(pairing.pairingSecret)) {
    savePairedPeer({
      deviceIdentifier: pairing.deviceIdentifier,
      displayName: pairing.displayName,
      pairingSecret: pairing.pairingSecret,
      pairingSalt: pairing.pairingSalt,
      pairingCode:
        typeof pairing.pairingCode === 'string' ? pairing.pairingCode : '',
      pairedAt: Date.now(),
    });
    emit('已保存长期配对凭据，之后无需再次输入配对码');
  }

  const sessionToken = pairing.sessionToken;
  const clockOffsetMilliseconds = pairing.clockOffsetMilliseconds;
  const cursorSettingKey = `${CURSOR_SETTING_PREFIX}${capabilities.deviceIdentifier}`;

  let pulledRecordCount = 0;
  let pushedRecordCount = 0;
  let writtenRecordCount = 0;
  let credentialCount = 0;
  let cursor = Number(getSetting(cursorSettingKey) ?? '0');

  let snapshotTaken = false;

  for (let round = 1; round <= SYNCHRONIZATION_ROUND_COUNT; round += 1) {
    emit(`第 ${round} 轮：拉取对端变更…`);
    const pullRequest: PullRequest = {
      sinceCursor: round === 1 ? cursor : 0,
    };
    const pull = await postEncrypted<PullResponse>(
      baseUrl,
      SYNCHRONIZATION_ENDPOINTS.pull.path,
      pullRequest,
      sessionKey,
      sessionToken,
      fetchImplementation,
      options.signal,
    );
    pulledRecordCount += pull.records.length;

    if (
      !snapshotTaken &&
      pull.records.length > 0 &&
      options.beforeApplyingRemoteRecords !== undefined
    ) {
      await options.beforeApplyingRemoteRecords(capabilities.displayName);
      snapshotTaken = true;
    }
    const mergeResult = applyIncomingRecords(pull.records, {
      clockOffsetMilliseconds,
    });
    writtenRecordCount += mergeResult.writtenCount;
    credentialCount += await storeRemoteCredentials(pull.credentials);
    cursor = pull.nextCursor;

    emit(`第 ${round} 轮：推送本机记录…`);
    const pushRequest: PushRequest = {
      records: readAllRecords(),
      credentials: await collectLocalCredentials(),
    };
    const push = await postEncrypted<PushResponse>(
      baseUrl,
      SYNCHRONIZATION_ENDPOINTS.push.path,
      pushRequest,
      sessionKey,
      sessionToken,
      fetchImplementation,
      options.signal,
    );
    pushedRecordCount += pushRequest.records.length;
    if (push.rejectedIdentifiers.length > 0) {
      emit(`对端拒绝 ${push.rejectedIdentifiers.length} 条记录`);
    }
  }

  setSetting(cursorSettingKey, String(cursor));
  setSetting('last_synchronization_at', String(Date.now()));
  upsertPairedDevice(
    capabilities.deviceIdentifier,
    capabilities.displayName,
    buildKeyFingerprint(sessionKey),
    Date.now(),
  );

  emit('正在比对附件清单…');
  const inventory = await postEncrypted<AttachmentInventoryResponse>(
    baseUrl,
    SYNCHRONIZATION_ENDPOINTS.inventory.path,
    {},
    sessionKey,
    sessionToken,
    fetchImplementation,
    options.signal,
  );
  const localInventory: AttachmentDescriptor[] = listAttachmentInventory();
  const toDownload = findMissingAttachments(
    localInventory,
    inventory.attachments,
  );
  const toUpload = findMissingAttachments(
    inventory.attachments,
    localInventory,
  );

  let downloadedAttachmentCount = 0;
  let uploadedAttachmentCount = 0;
  let skippedAttachmentCount = 0;

  for (const descriptor of toDownload.slice(0, maximumAttachments)) {
    emit(`下载附件 ${descriptor.sha256.slice(0, 8)}…`);
    const payload = await getEncrypted<{
      sha256: string;
      mimeType: string;
      byteLength: number;
      base64Data: string;
    }>(
      baseUrl,
      `${SYNCHRONIZATION_ENDPOINTS.attachment.path}/${descriptor.sha256}`,
      sessionKey,
      sessionToken,
      fetchImplementation,
      options.signal,
    );
    if (await writeAttachmentPayload(payload)) {
      downloadedAttachmentCount += 1;
    }
  }

  for (const descriptor of toUpload.slice(0, maximumAttachments)) {
    emit(`上传附件 ${descriptor.sha256.slice(0, 8)}…`);
    const payload = await readAttachmentPayload(descriptor.sha256);
    if (payload === null) {
      continue;
    }
    const result = await postEncrypted<AttachmentPushResponse>(
      baseUrl,
      SYNCHRONIZATION_ENDPOINTS.uploadAttachment.path,
      payload,
      sessionKey,
      sessionToken,
      fetchImplementation,
      options.signal,
    );
    if (result.accepted) {
      uploadedAttachmentCount += 1;
    }
  }

  skippedAttachmentCount =
    Math.max(0, toDownload.length - maximumAttachments) +
    Math.max(0, toUpload.length - maximumAttachments);

  emit(
    `同步完成：写入 ${writtenRecordCount} 条记录，下载 ${downloadedAttachmentCount} 个附件，上传 ${uploadedAttachmentCount} 个附件`,
  );

  return {
    peerDeviceIdentifier: capabilities.deviceIdentifier,
    peerDisplayName: capabilities.displayName,
    peerPairingMode: pairingMode,
    pulledRecordCount,
    pushedRecordCount,
    writtenRecordCount,
    downloadedAttachmentCount,
    uploadedAttachmentCount,
    skippedAttachmentCount,
    credentialCount,
    clockOffsetMilliseconds,
    cursor,
  };
}
