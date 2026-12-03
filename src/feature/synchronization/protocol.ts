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
} as const;

export type SynchronizedEntityName = Extract<
  TableName,
  | typeof TABLE_NAMES.subject
  | typeof TABLE_NAMES.knowledgePoint
  | typeof TABLE_NAMES.problem
  | typeof TABLE_NAMES.problemAttachment
  | typeof TABLE_NAMES.artificialIntelligenceResult
  | typeof TABLE_NAMES.reviewSchedule
  | typeof TABLE_NAMES.reviewAttempt
  | typeof TABLE_NAMES.generatedVariation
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

export interface DeviceCapabilities {
  protocolVersion: number;
  schemaVersion: number;
  deviceIdentifier: string;
  displayName: string;
  attachmentCount: number;
  serverTime: number;
}

export interface PairingRequest {
  deviceIdentifier: string;
  displayName: string;
  pairingCode: string;
}

export interface PairingResponse {
  sessionToken: string;
  expiresAt: number;
  clockOffsetMilliseconds: number;
}

export interface PullRequest {
  sinceCursor: number;
  entityNames?: SynchronizedEntityName[];
}

export interface PullResponse {
  records: SynchronizedRecord[];
  nextCursor: number;
  serverTime: number;
}

export interface PushRequest {
  records: SynchronizedRecord[];
  includeCredentials: boolean;
}

export interface PushResponse {
  acceptedIdentifiers: string[];
  rejectedIdentifiers: string[];
  nextCursor: number;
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
