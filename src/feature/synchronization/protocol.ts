import { TABLE_NAMES, type TableName } from '../../data/database/schema';

export const SYNCHRONIZATION_SERVICE_TYPE = '_errorworkbench._tcp';
/**
 * v2：一次配对后持久化长期密钥，前台自动循环同步；
 * 大模型配置与 API Key 默认随数据一起同步，不再由两端开关决定。
 */
export const SYNCHRONIZATION_PROTOCOL_VERSION = 2;

/** code：本机还没有任何已配对设备，需要人工输入六位配对码；persistent：凭长期密钥自动重连。 */
export type PairingMode = 'code' | 'persistent';

export const SYNCHRONIZATION_ENDPOINTS = {
  capabilities: { method: 'GET', path: '/capabilities' },
  pair: { method: 'POST', path: '/pair' },
  pull: { method: 'POST', path: '/pull' },
  push: { method: 'POST', path: '/push' },
  attachment: { method: 'GET', path: '/attachment' },
  uploadAttachment: { method: 'POST', path: '/attachment' },
  inventory: { method: 'POST', path: '/inventory' },
} as const;

export type SynchronizedEntityName = Extract<
  TableName,
  | typeof TABLE_NAMES.student
  | typeof TABLE_NAMES.subject
  | typeof TABLE_NAMES.knowledgePoint
  | typeof TABLE_NAMES.problem
  | typeof TABLE_NAMES.problemAttachment
  | typeof TABLE_NAMES.artificialIntelligenceResult
  | typeof TABLE_NAMES.reviewSchedule
  | typeof TABLE_NAMES.reviewAttempt
  | typeof TABLE_NAMES.generatedVariation
  | typeof TABLE_NAMES.variationAttempt
  | typeof TABLE_NAMES.artificialIntelligenceConversation
  | typeof TABLE_NAMES.artificialIntelligenceConversationMessage
  | typeof TABLE_NAMES.artificialIntelligenceProviderConfiguration
  | typeof TABLE_NAMES.applicationSetting
>;

export type SynchronizedFieldValue = string | number | boolean | null;

export interface SynchronizedRecord {
  entityName: SynchronizedEntityName;
  identifier: string;
  fields: Record<string, SynchronizedFieldValue>;
  updatedAt: number;
  modifiedByDeviceId: string;
  version: number;
  deletedAt: number | null;
}

export const SESSION_TOKEN_HEADER = 'x-session-token';
export const ENCRYPTED_PAYLOAD_FIELD = 'envelope';
export const MAXIMUM_ATTACHMENTS_PER_SYNCHRONIZATION = 200;

/** NSD / Bonjour TXT 记录内容，全部为字符串。 */
export interface ServiceAnnouncement {
  protocolVersion: string;
  schemaVersion: string;
  pairingSalt: string;
  pairingMode: PairingMode;
  deviceIdentifier: string;
  displayName: string;
}

export interface DeviceCapabilities {
  protocolVersion: number;
  schemaVersion: number;
  deviceIdentifier: string;
  displayName: string;
  pairingMode: PairingMode;
  attachmentCount: number;
  serverTime: number;
  pairingSalt: string;
}

export interface ProviderCredentialPayload {
  providerIdentifier: string;
  apiKey: string;
}

export interface PairingRequest {
  deviceIdentifier: string;
  displayName: string;
  /** 客户端自己的长期密钥、会话盐与首次配对码，服务端保存后可在角色互换时反向连接。 */
  clientPairingSecret: string;
  clientPairingSalt: string;
  clientPairingCode: string;
  /** code 模式必填：用户面对面交换的六位数字。 */
  pairingCode?: string;
  /** persistent 模式必填：先前配对时服务端下发的长期密钥。 */
  pairingSecret?: string;
  clientTime: number;
}

export interface PairingResponse {
  sessionToken: string;
  expiresAt: number;
  clockOffsetMilliseconds: number;
  /** 服务端的长期密钥，客户端保存后即可在下次启动的 persistent 会话里免码重连。 */
  pairingSecret: string;
  pairingSalt: string;
  /** 服务端当前会话仍在 code 模式时，客户端凭这个码就能在同一会话内免输入重连。 */
  pairingCode: string;
  deviceIdentifier: string;
  displayName: string;
}

export interface PullRequest {
  sinceCursor: number;
  entityNames?: SynchronizedEntityName[];
}

export interface PullResponse {
  records: SynchronizedRecord[];
  nextCursor: number;
  serverTime: number;
  /** 始终随数据在加密信封内返回：大模型配置与 API Key 一起同步。 */
  credentials: ProviderCredentialPayload[];
}

export interface PushRequest {
  records: SynchronizedRecord[];
  credentials: ProviderCredentialPayload[];
}

export interface PushResponse {
  acceptedIdentifiers: string[];
  rejectedIdentifiers: string[];
  nextCursor: number;
}

export interface AttachmentPullRequest {
  sha256: string;
}

export interface AttachmentPushResponse {
  sha256: string;
  accepted: boolean;
}

export interface AttachmentInventoryResponse {
  attachments: AttachmentDescriptor[];
}

export interface AttachmentDescriptor {
  sha256: string;
  mimeType: string;
  byteLength: number;
  /** 可选：原图像素尺寸；旧版本忽略，不参与两端 schema 版本协商。 */
  width?: number | null;
  height?: number | null;
}

/** 除 GET /capabilities 外，请求体与响应体都套一层加密信封。 */
export interface EncryptedEnvelopeMessage {
  envelope: unknown;
}

export interface SynchronizationErrorResponse {
  error: SynchronizationFailureReason;
  message: string;
}

export type SynchronizationFailureReason =
  | 'schema-version-mismatch'
  | 'pairing-required'
  | 'session-expired'
  | 'decryption-failed'
  | 'local-network-unavailable'
  | 'unknown';

export interface SynchronizationFailure {
  reason: SynchronizationFailureReason;
  message: string;
}

export function isPath(path: string, endpointPath: string): boolean {
  return path === endpointPath || path.startsWith(`${endpointPath}/`);
}
