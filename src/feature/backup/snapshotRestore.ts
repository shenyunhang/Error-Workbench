import {
  buildIdentifier,
  isAppendOnly,
  isDeviceLocalRecord,
} from '../synchronization/merge';
import type { SynchronizedRecord } from '../synchronization/protocol';

/**
 * 同步前快照的回滚计划。
 *
 * 普通导入走 LWW 合并，快照里的旧值会输给本机较新的记录，所以不能直接复用导入来回滚。
 * 回滚的做法是把快照内容「重新写一遍」：每条需要变化的记录都打上新的时间戳与版本号，
 * 让它在 LWW 下胜出，并登记进本机变更日志，下次同步时对端也会跟着回滚，
 * 不会被对端的新值又同步回来。
 *
 * - 快照里有、本机内容不同或删除状态不同：恢复为快照内容。
 * - 本机有、快照里没有（快照之后才新增）：写墓碑。
 * - 追加型实体（作答记录、AI 消息等）只补回快照里有而本机缺的，不删除快照后新增的历史。
 */
export interface SnapshotRestorePlan {
  records: SynchronizedRecord[];
  restoredCount: number;
  tombstonedCount: number;
}

function sameFields(left: SynchronizedRecord, right: SynchronizedRecord): boolean {
  return JSON.stringify(left.fields) === JSON.stringify(right.fields);
}

export function planSnapshotRestore(
  currentRecords: readonly SynchronizedRecord[],
  snapshotRecords: readonly SynchronizedRecord[],
  now: number,
  deviceIdentifier: string,
): SnapshotRestorePlan {
  const currentByIdentifier = new Map<string, SynchronizedRecord>();
  for (const record of currentRecords) {
    if (!isDeviceLocalRecord(record)) {
      currentByIdentifier.set(buildIdentifier(record), record);
    }
  }
  const snapshotIdentifiers = new Set<string>();
  const records: SynchronizedRecord[] = [];
  let restoredCount = 0;
  let tombstonedCount = 0;

  /** 新时间戳必须严格晚于本机现值，否则 LWW 平局时可能输给原记录。 */
  const stampAfter = (current: SynchronizedRecord | undefined): number =>
    current === undefined ? now : Math.max(now, current.updatedAt + 1);

  for (const snapshot of snapshotRecords) {
    // 设备标识、配对密钥、同步游标保持现状，回滚只针对学习数据。
    if (isDeviceLocalRecord(snapshot)) {
      continue;
    }
    const key = buildIdentifier(snapshot);
    snapshotIdentifiers.add(key);
    const current = currentByIdentifier.get(key);

    if (isAppendOnly(snapshot.entityName)) {
      if (current === undefined) {
        records.push(snapshot);
        restoredCount += 1;
      }
      continue;
    }

    const snapshotDeleted = snapshot.deletedAt !== null;
    if (
      current !== undefined &&
      sameFields(current, snapshot) &&
      (current.deletedAt !== null) === snapshotDeleted
    ) {
      continue;
    }
    const stamp = stampAfter(current);
    records.push({
      ...snapshot,
      updatedAt: stamp,
      modifiedByDeviceId: deviceIdentifier,
      version: Math.max(current?.version ?? 0, snapshot.version) + 1,
      deletedAt: snapshotDeleted ? stamp : null,
    });
    restoredCount += 1;
  }

  for (const [key, current] of currentByIdentifier) {
    if (
      snapshotIdentifiers.has(key) ||
      isAppendOnly(current.entityName) ||
      current.deletedAt !== null
    ) {
      continue;
    }
    const stamp = stampAfter(current);
    records.push({
      ...current,
      updatedAt: stamp,
      modifiedByDeviceId: deviceIdentifier,
      version: current.version + 1,
      deletedAt: stamp,
    });
    tombstonedCount += 1;
  }

  return { records, restoredCount, tombstonedCount };
}

export const SNAPSHOT_FILE_PREFIX = 'snapshot-';
export const SNAPSHOT_FILE_EXTENSION = '.ewbsnapshot';
const MAXIMUM_LABEL_LENGTH = 24;

/**
 * 文件名 = 前缀 + 13 位毫秒时间戳 + 可选来源标签。
 * 时间戳定宽，按文件名排序就是按时间排序；标签只用于列表展示，非法字符替换成下划线。
 */
export function buildSnapshotFileName(takenAt: number, label: string): string {
  const stamp = String(Math.max(0, Math.floor(takenAt))).padStart(13, '0');
  const safeLabel = label
    .trim()
    .replace(/[\\/:*?"<>|\s.]+/g, '_')
    .slice(0, MAXIMUM_LABEL_LENGTH);
  return `${SNAPSHOT_FILE_PREFIX}${stamp}${safeLabel.length > 0 ? `-${safeLabel}` : ''}${SNAPSHOT_FILE_EXTENSION}`;
}

export function parseSnapshotFileName(
  fileName: string,
): { takenAt: number; label: string } | null {
  const pattern = new RegExp(
    `^${SNAPSHOT_FILE_PREFIX}(\\d{13})(?:-(.*))?\\${SNAPSHOT_FILE_EXTENSION}$`,
  );
  const match = pattern.exec(fileName);
  if (match === null) {
    return null;
  }
  return { takenAt: Number(match[1]), label: match[2] ?? '' };
}

/** 快照保留策略：按时间倒序，只留最近 maximumCount 份，返回应删除的文件。 */
export function selectExpiredSnapshots(
  fileNames: readonly string[],
  maximumCount: number,
): string[] {
  return [...fileNames].sort().reverse().slice(Math.max(0, maximumCount));
}

export interface SnapshotDecisionInput {
  lastSnapshotAt: number | null;
  lastSnapshotCursor: number | null;
  currentCursor: number;
  now: number;
  minimumIntervalMilliseconds: number;
}

/**
 * 两个条件都满足才写新快照：
 * - 变更日志游标与上份快照不同（数据没变就和上份一样，不必再写）；
 * - 距上份快照超过最小间隔（自动同步有 1 分钟兜底轮询，避免连续写盘挤掉更早的回滚点）。
 */
export function shouldTakeSnapshot(input: SnapshotDecisionInput): boolean {
  if (input.lastSnapshotAt === null || input.lastSnapshotCursor === null) {
    return true;
  }
  if (input.currentCursor === input.lastSnapshotCursor) {
    return false;
  }
  // 系统时间被往回调过时按「已过间隔」处理，否则会长时间不再写快照。
  if (input.now < input.lastSnapshotAt) {
    return true;
  }
  return input.now - input.lastSnapshotAt >= input.minimumIntervalMilliseconds;
}
