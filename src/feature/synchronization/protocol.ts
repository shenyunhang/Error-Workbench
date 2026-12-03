import { TABLE_NAMES, type TableName } from '../../data/database/schema';

export const SYNCHRONIZATION_SERVICE_TYPE = '_errorworkbench._tcp';
export const SYNCHRONIZATION_PROTOCOL_VERSION = 1;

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
  deviceIdentifier: string;
  displayName: string;
}

export interface DeviceCapabilities {
  protocolVersion: number;
  schemaVersion: number;
  deviceIdentifier: string;
  displayName: string;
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
  pairingCode: string;
  clientTime: number;
}

export interface PairingResponse {
  sessionToken: string;
  expiresAt: number;
  clockOffsetMilliseconds: number;
}

export interface PullRequest {
  sinceCursor: number;
  entityNames?: SynchronizedEntityName[];
  includeCredentials?: boolean;
}

export interface PullResponse {
  records: SynchronizedRecord[];
  nextCursor: number;
  serverTime: number;
  /** 仅在客户端显式勾选「同步凭据」时返回，且只在加密信封内传输。 */
  credentials?: ProviderCredentialPayload[];
}

export interface PushRequest {
  records: SynchronizedRecord[];
  includeCredentials: boolean;
  credentials?: ProviderCredentialPayload[];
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
