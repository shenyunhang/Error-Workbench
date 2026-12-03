import RNFS from 'react-native-fs';
import { getCurrentSynchronizationCursor } from '../../data/database/changeLog';
import {
  getDeviceIdentifier,
  getSetting,
  setSetting,
} from '../../data/database/repository';
import {
  listAttachmentInventory,
  readAttachmentPayload,
  writeAttachmentPayload,
} from '../synchronization/attachmentTransfer';
import {
  applyIncomingRecords,
  readAllRecords,
} from '../synchronization/recordStore';
import {
  BACKUP_FILE_EXTENSION,
  buildBackupArchive,
  buildBackupArchiveBody,
  normalizeLegacyBackupRecords,
  parseBackupArchive,
  type BackupAttachment,
} from './archiveFormat';

export {
  BACKUP_FORMAT_NAME,
  BACKUP_FORMAT_VERSION,
  BACKUP_FILE_EXTENSION,
  buildBackupArchive,
  buildBackupArchiveBody,
  parseBackupArchive,
  type ArchiveBody,
  type BackupArchive,
  type BackupAttachment,
} from './archiveFormat';

export const BACKUP_DIRECTORY = `${RNFS.ExternalDirectoryPath}/backup`;

export interface BackupExportResult {
  filePath: string;
  byteLength: number;
  recordCount: number;
  attachmentCount: number;
}

export interface BackupImportResult {
  recordCount: number;
  writtenRecordCount: number;
  attachmentCount: number;
  writtenAttachmentCount: number;
  rejectedRecordCount: number;
}

function buildBackupFileName(exportedAt: number): string {
  const stamp = new Date(exportedAt)
    .toISOString()
    .replace(/[:.]/g, '-')
    .replace('T', '-')
    .replace('Z', '');
  return `error-workbench-${stamp}${BACKUP_FILE_EXTENSION}`;
}

/**
 * 单文件 JSON 归档：可同步记录 + 附件二进制（base64）。
 * 没有引入 zip 原生库，避免增加 Android 构建依赖；归档体积比 zip 大约多 1/3，
 * 对图片已压缩的首期数据量可接受。
 */
export async function exportBackupArchive(): Promise<BackupExportResult> {
  await RNFS.mkdir(BACKUP_DIRECTORY);
  const records = readAllRecords();
  const attachments: BackupAttachment[] = [];
  for (const descriptor of listAttachmentInventory()) {
    const payload = await readAttachmentPayload(descriptor.sha256);
    if (payload !== null) {
      attachments.push(payload);
    }
  }

  const archive = buildBackupArchive(
    buildBackupArchiveBody(
      records,
      attachments,
      Date.now(),
      getDeviceIdentifier(),
    ),
  );
  const serialized = JSON.stringify(archive);
  const filePath = `${BACKUP_DIRECTORY}/${buildBackupFileName(archive.exportedAt)}`;
  await RNFS.writeFile(filePath, serialized, 'utf8');
  setSetting('last_backup_exported_at', String(archive.exportedAt));

  return {
    filePath,
    byteLength: serialized.length,
    recordCount: records.length,
    attachmentCount: attachments.length,
  };
}

export async function listBackupFiles(): Promise<string[]> {
  const exists = await RNFS.exists(BACKUP_DIRECTORY);
  if (!exists) {
    return [];
  }
  const entries = await RNFS.readDir(BACKUP_DIRECTORY);
  return entries
    .filter(entry => entry.name.endsWith(BACKUP_FILE_EXTENSION))
    .map(entry => entry.path)
    .sort()
    .reverse();
}

/** 导入采用 LWW 合并而非整库覆盖，避免旧备份覆盖本机较新的记录。 */
export async function importBackupArchive(
  filePath: string,
): Promise<BackupImportResult> {
  const raw = await RNFS.readFile(filePath, 'utf8');
  const archive = parseBackupArchive(raw);
  if (archive === null) {
    throw new Error('备份文件校验失败：格式、版本或校验和不匹配');
  }

  const mergeResult = applyIncomingRecords(
    normalizeLegacyBackupRecords(archive.records, archive.schemaVersion),
    { clockOffsetMilliseconds: 0 },
  );
  let writtenAttachmentCount = 0;
  for (const attachment of archive.attachments) {
    if (await writeAttachmentPayload(attachment)) {
      writtenAttachmentCount += 1;
    }
  }
  setSetting('last_backup_imported_at', String(Date.now()));

  return {
    recordCount: archive.records.length,
    writtenRecordCount: mergeResult.writtenCount,
    attachmentCount: archive.attachments.length,
    writtenAttachmentCount,
    rejectedRecordCount: mergeResult.rejectedIdentifiers.length,
  };
}

export function getBackupStatus(): {
  cursor: number;
  lastExportedAt: number | null;
  lastImportedAt: number | null;
} {
  const exported = getSetting('last_backup_exported_at');
  const imported = getSetting('last_backup_imported_at');
  return {
    cursor: getCurrentSynchronizationCursor(),
    lastExportedAt: exported === null ? null : Number(exported),
    lastImportedAt: imported === null ? null : Number(imported),
  };
}
