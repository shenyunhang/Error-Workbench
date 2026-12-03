import { createHash } from 'react-native-quick-crypto';
import { SCHEMA_VERSION, TABLE_NAMES } from '../../data/database/schema';
import { DEFAULT_STUDENT_ID } from '../dimensions/dimensionConstants';
import type { SynchronizedRecord } from '../synchronization/protocol';

export const BACKUP_FORMAT_NAME = 'error-workbench-backup';
export const BACKUP_FORMAT_VERSION = 1;
export const BACKUP_FILE_EXTENSION = '.ewbbackup';

export interface BackupAttachment {
  sha256: string;
  mimeType: string;
  byteLength: number;
  base64Data: string;
}

export interface BackupArchive {
  format: typeof BACKUP_FORMAT_NAME;
  formatVersion: number;
  schemaVersion: number;
  exportedAt: number;
  deviceIdentifier: string;
  records: SynchronizedRecord[];
  attachments: BackupAttachment[];
  checksum: string;
}

export type ArchiveBody = Omit<BackupArchive, 'checksum'>;

function computeChecksum(body: ArchiveBody): string {
  const hash = createHash('sha256');
  hash.update(JSON.stringify(body), 'utf8');
  return hash.digest('hex');
}

export function buildBackupArchiveBody(
  records: readonly SynchronizedRecord[],
  attachments: readonly BackupAttachment[],
  exportedAt: number,
  deviceIdentifier: string,
): ArchiveBody {
  return {
    format: BACKUP_FORMAT_NAME,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: SCHEMA_VERSION,
    exportedAt,
    deviceIdentifier,
    records: [...records],
    attachments: [...attachments],
  };
}

export function buildBackupArchive(body: ArchiveBody): BackupArchive {
  return { ...body, checksum: computeChecksum(body) };
}

/** 严格校验格式、版本、字段与整包 SHA-256，任何一项不符都拒绝导入。 */
export function parseBackupArchive(raw: string): BackupArchive | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const candidate = parsed as Record<string, unknown>;
  if (
    candidate.format !== BACKUP_FORMAT_NAME ||
    candidate.formatVersion !== BACKUP_FORMAT_VERSION ||
    typeof candidate.schemaVersion !== 'number' ||
    candidate.schemaVersion < 1 ||
    candidate.schemaVersion > SCHEMA_VERSION ||
    typeof candidate.exportedAt !== 'number' ||
    typeof candidate.deviceIdentifier !== 'string' ||
    typeof candidate.checksum !== 'string' ||
    !Array.isArray(candidate.records) ||
    !Array.isArray(candidate.attachments)
  ) {
    return null;
  }
  // checksum 以归档里记录的 schemaVersion 计算，旧版本导出的包在
  // schema 升级后仍能通过校验；新包写入当前 SCHEMA_VERSION。
  const body: ArchiveBody = {
    format: BACKUP_FORMAT_NAME,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: candidate.schemaVersion,
    exportedAt: candidate.exportedAt,
    deviceIdentifier: candidate.deviceIdentifier,
    records: candidate.records as SynchronizedRecord[],
    attachments: candidate.attachments as BackupAttachment[],
  };
  if (computeChecksum(body) !== candidate.checksum) {
    return null;
  }
  return { ...body, checksum: candidate.checksum };
}

/**
 * 旧归档的 problem 记录缺少后加的列，直接交给 applyIncomingRecords() 会因字段
 * 缺失被拒绝。这里在校验和通过之后补齐默认值；返回的记录副本不写回归档，
 * 原始 checksum 仍然有效。
 *
 * schema 1/2 缺 v3 的大题两列；schema 1/2/3 都缺 v4 的学科与学生两列。
 * 旧题目统一归到默认学生、学科留空（未分类），与本机升级时的回填口径一致。
 */
export function normalizeLegacyBackupRecords(
  records: readonly SynchronizedRecord[],
  schemaVersion: number,
): SynchronizedRecord[] {
  if (schemaVersion >= 4) {
    return [...records];
  }
  return records.map(record => {
    if (record.entityName !== TABLE_NAMES.problem) {
      return record;
    }
    const fields = { ...record.fields };
    if (schemaVersion < 3) {
      if (fields.parent_problem_id === undefined) {
        fields.parent_problem_id = null;
      }
      if (fields.is_group === undefined) {
        fields.is_group = 0;
      }
    }
    if (fields.subject_id === undefined) {
      fields.subject_id = null;
    }
    if (fields.student_id === undefined) {
      fields.student_id = DEFAULT_STUDENT_ID;
    }
    return { ...record, fields };
  });
}
