import { createHash } from 'react-native-quick-crypto';
import { SCHEMA_VERSION, TABLE_NAMES } from '../../data/database/schema';
import { DEFAULT_STUDENT_ID } from '../dimensions/dimensionConstants';
import type {
  SynchronizedFieldValue,
  SynchronizedRecord,
} from '../synchronization/protocol';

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

const STUDENT_APPEARANCE_COLUMNS: readonly string[] = [
  'avatar_emoji',
  'avatar_color',
  'photo_sha256',
];
const SUBJECT_APPEARANCE_COLUMNS: readonly string[] = [
  'icon_emoji',
  'icon_color',
  'photo_sha256',
];

/**
 * 旧归档缺少后加的列，直接交给 applyIncomingRecords() 会因 writeRecord() 报
 * 「缺少字段」被拒绝。这里在校验和通过之后补齐默认值；返回的记录副本不写回
 * 归档，原始 checksum 仍然有效。未涉及的实体保持原对象不变。
 *
 * schema 1/2 缺 v3 的大题两列；schema 1/2/3 都缺 v4 的学科与学生两列，旧题目
 * 统一归到默认学生、学科留空（未分类），与本机升级时的回填口径一致。
 * schema 1/2/3/4 都缺 v5 的档案外观列，补齐为 null 后由展示层按名称映射兜底；
 * schema 1–5 都缺 v6 的结构化错因、三档自评与附件角色列，补齐为 null，分别
 * 解释为「未归类」「二档作答」「原图」；v7 归档缺 problem.question_type，按
 * 「未标注题型」解释；v5/6/7 归档缺 subject.photo_sha256，按「回到 emoji 图标」
 * 解释。已经有值的字段不覆盖。
 *
 * schema 9 删掉了 subject.grade：schema ≤ 8 归档里的该字段要从副本中移除，
 * 否则 recordsHaveSameFields() 会把它当成差异，合并时多做一次无意义写入。
 */
export function normalizeLegacyBackupRecords(
  records: readonly SynchronizedRecord[],
  schemaVersion: number,
): SynchronizedRecord[] {
  if (schemaVersion >= SCHEMA_VERSION) {
    return [...records];
  }
  return records.map(record => {
    const defaults: Array<[string, SynchronizedFieldValue]> = [];
    if (record.entityName === TABLE_NAMES.problem) {
      if (schemaVersion < 3) {
        defaults.push(['parent_problem_id', null], ['is_group', 0]);
      }
      if (schemaVersion < 4) {
        defaults.push(
          ['subject_id', null],
          ['student_id', DEFAULT_STUDENT_ID],
        );
      }
      if (schemaVersion < 6) {
        defaults.push(['error_cause_category', null]);
      }
      if (schemaVersion < 7) {
        defaults.push(['question_type', null]);
      }
    } else if (
      schemaVersion < 5 &&
      record.entityName === TABLE_NAMES.student
    ) {
      for (const column of STUDENT_APPEARANCE_COLUMNS) {
        defaults.push([column, null]);
      }
    } else if (
      schemaVersion < 5 &&
      record.entityName === TABLE_NAMES.subject
    ) {
      for (const column of SUBJECT_APPEARANCE_COLUMNS) {
        defaults.push([column, null]);
      }
    } else if (
      schemaVersion < 8 &&
      record.entityName === TABLE_NAMES.subject
    ) {
      // schema 8 才给 subject 加 photo_sha256；schema 5/6/7 的归档补 null，
      // 由外观层回退到 emoji / 按名称映射，已有值一律不覆盖。
      defaults.push(['photo_sha256', null]);
    } else if (
      schemaVersion < 6 &&
      record.entityName === TABLE_NAMES.reviewAttempt
    ) {
      defaults.push(['recall_grade', null]);
    } else if (
      schemaVersion < 6 &&
      record.entityName === TABLE_NAMES.problemAttachment
    ) {
      defaults.push(['role', null]);
    }

    const missing = defaults.filter(
      ([column]) => record.fields[column] === undefined,
    );
    const hasObsoleteSubjectGrade =
      schemaVersion < 9 &&
      record.entityName === TABLE_NAMES.subject &&
      record.fields.grade !== undefined;
    if (missing.length === 0 && !hasObsoleteSubjectGrade) {
      return record;
    }
    const fields = { ...record.fields };
    for (const [column, value] of missing) {
      fields[column] = value;
    }
    if (hasObsoleteSubjectGrade) {
      delete fields.grade;
    }
    return { ...record, fields };
  });
}
