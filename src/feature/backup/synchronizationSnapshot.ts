import RNFS from 'react-native-fs';
import { getCurrentSynchronizationCursor } from '../../data/database/changeLog';
import {
  getDeviceIdentifier,
  getSetting,
  setSetting,
} from '../../data/database/repository';
import {
  overwriteRecordsInTransaction,
  readAllRecords,
} from '../synchronization/recordStore';
import {
  buildBackupArchive,
  buildBackupArchiveBody,
  normalizeLegacyBackupRecords,
  parseBackupArchive,
} from './archiveFormat';
import {
  SNAPSHOT_FILE_EXTENSION,
  buildSnapshotFileName,
  parseSnapshotFileName,
  planSnapshotRestore,
  selectExpiredSnapshots,
  shouldTakeSnapshot,
} from './snapshotRestore';

/**
 * 同步前快照：对端数据写入本机之前，先把当前可同步记录存一份，出问题时可以回滚。
 *
 * - 放在应用私有目录，不出现在备份导入列表里，卸载时随应用清除。
 * - 只存记录不存附件：附件按 SHA-256 内容寻址、从不删除，回滚后引用仍然有效；
 *   这样每份快照只有几百 KB 到几 MB，而不是整份图片库。
 * - 归档格式与手动备份相同，带整包校验和，损坏的快照不会被用来回滚。
 */
export const SNAPSHOT_DIRECTORY = `${RNFS.DocumentDirectoryPath}/synchronization-snapshots`;
export const MAXIMUM_SNAPSHOT_COUNT = 5;
export const MINIMUM_SNAPSHOT_INTERVAL_MILLISECONDS = 5 * 60 * 1000;

const LAST_SNAPSHOT_AT_SETTING_KEY = 'local_last_snapshot_at';
const LAST_SNAPSHOT_CURSOR_SETTING_KEY = 'local_last_snapshot_cursor';

export interface SynchronizationSnapshotEntry {
  filePath: string;
  fileName: string;
  takenAt: number;
  label: string;
  byteLength: number;
}

export interface SnapshotRestoreResult {
  restoredCount: number;
  tombstonedCount: number;
}

function readNumberSetting(key: string): number | null {
  const raw = getSetting(key);
  if (raw === null) {
    return null;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

async function writeSnapshotFile(label: string): Promise<string> {
  await RNFS.mkdir(SNAPSHOT_DIRECTORY);
  const takenAt = Date.now();
  const cursor = getCurrentSynchronizationCursor();
  const archive = buildBackupArchive(
    buildBackupArchiveBody(readAllRecords(), [], takenAt, getDeviceIdentifier()),
  );
  const filePath = `${SNAPSHOT_DIRECTORY}/${buildSnapshotFileName(takenAt, label)}`;
  await RNFS.writeFile(filePath, JSON.stringify(archive), 'utf8');
  setSetting(LAST_SNAPSHOT_AT_SETTING_KEY, String(takenAt));
  setSetting(LAST_SNAPSHOT_CURSOR_SETTING_KEY, String(cursor));
  await pruneSnapshots();
  return filePath;
}

async function pruneSnapshots(): Promise<void> {
  const entries = await listSynchronizationSnapshots();
  const expired = selectExpiredSnapshots(
    entries.map(entry => entry.fileName),
    MAXIMUM_SNAPSHOT_COUNT,
  );
  for (const fileName of expired) {
    await RNFS.unlink(`${SNAPSHOT_DIRECTORY}/${fileName}`).catch(() => undefined);
  }
}

/**
 * 同步写库前调用。数据自上份快照后没变、或距上份不足最小间隔时跳过并返回 null。
 * 写盘失败会抛错，调用方据此中止本次同步。
 */
export async function takeSynchronizationSnapshot(
  peerLabel: string,
): Promise<string | null> {
  const shouldTake = shouldTakeSnapshot({
    lastSnapshotAt: readNumberSetting(LAST_SNAPSHOT_AT_SETTING_KEY),
    lastSnapshotCursor: readNumberSetting(LAST_SNAPSHOT_CURSOR_SETTING_KEY),
    currentCursor: getCurrentSynchronizationCursor(),
    now: Date.now(),
    minimumIntervalMilliseconds: MINIMUM_SNAPSHOT_INTERVAL_MILLISECONDS,
  });
  if (!shouldTake) {
    return null;
  }
  return writeSnapshotFile(peerLabel);
}

export async function listSynchronizationSnapshots(): Promise<
  SynchronizationSnapshotEntry[]
> {
  if (!(await RNFS.exists(SNAPSHOT_DIRECTORY))) {
    return [];
  }
  const entries = await RNFS.readDir(SNAPSHOT_DIRECTORY);
  const snapshots: SynchronizationSnapshotEntry[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(SNAPSHOT_FILE_EXTENSION)) {
      continue;
    }
    const parsed = parseSnapshotFileName(entry.name);
    if (parsed === null) {
      continue;
    }
    snapshots.push({
      filePath: entry.path,
      fileName: entry.name,
      takenAt: parsed.takenAt,
      label: parsed.label,
      byteLength: Number(entry.size),
    });
  }
  return snapshots.sort((left, right) => right.takenAt - left.takenAt);
}

/**
 * 回滚到指定快照。先读取并校验快照，再给当前状态补拍一份（不受间隔限制），
 * 这样回滚本身也能撤销；最后整批事务重写，并登记变更日志让已配对设备跟着回滚。
 */
export async function restoreSynchronizationSnapshot(
  filePath: string,
): Promise<SnapshotRestoreResult> {
  if (!filePath.startsWith(`${SNAPSHOT_DIRECTORY}/`)) {
    throw new Error('只能从同步快照目录回滚');
  }
  const archive = parseBackupArchive(await RNFS.readFile(filePath, 'utf8'));
  if (archive === null) {
    throw new Error('快照校验失败：文件损坏或版本不兼容');
  }
  const snapshotRecords = normalizeLegacyBackupRecords(
    archive.records,
    archive.schemaVersion,
  );
  if (getCurrentSynchronizationCursor() !== readNumberSetting(LAST_SNAPSHOT_CURSOR_SETTING_KEY)) {
    await writeSnapshotFile('回滚前');
  }
  const plan = planSnapshotRestore(
    readAllRecords(),
    snapshotRecords,
    Date.now(),
    getDeviceIdentifier(),
  );
  overwriteRecordsInTransaction(plan.records);
  // 回滚写入了新变更，下次同步前应当重新拍快照。
  setSetting(LAST_SNAPSHOT_CURSOR_SETTING_KEY, '-1');
  return {
    restoredCount: plan.restoredCount,
    tombstonedCount: plan.tombstonedCount,
  };
}

export async function deleteSynchronizationSnapshot(filePath: string): Promise<void> {
  if (!filePath.startsWith(`${SNAPSHOT_DIRECTORY}/`)) {
    throw new Error('只能删除同步快照目录里的文件');
  }
  await RNFS.unlink(filePath);
}
