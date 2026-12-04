import { isLocalOnlySetting } from '../../data/database/localSettings';
import { TABLE_NAMES } from '../../data/database/schema';
import type {
  SynchronizedEntityName,
  SynchronizedRecord,
} from './protocol';

export const APPEND_ONLY_ENTITY_NAMES: readonly SynchronizedEntityName[] = [
  'review_attempt',
  'generated_variation',
  'variation_attempt',
  'ai_conversation_message',
];

/**
 * 字段级 LWW：先比 updatedAt，时钟相同时用设备 id 做确定性打破平局。
 * 返回负数表示 left 更旧，正数表示 left 更新，0 表示同一条变更。
 */
export function compareByLastWriteWins(
  left: SynchronizedRecord,
  right: SynchronizedRecord,
): number {
  if (left.updatedAt !== right.updatedAt) {
    return left.updatedAt < right.updatedAt ? -1 : 1;
  }
  if (left.modifiedByDeviceId !== right.modifiedByDeviceId) {
    return left.modifiedByDeviceId < right.modifiedByDeviceId ? -1 : 1;
  }
  if (left.version !== right.version) {
    return left.version < right.version ? -1 : 1;
  }
  return 0;
}

export function resolveConflict(
  existing: SynchronizedRecord | undefined,
  incoming: SynchronizedRecord,
): SynchronizedRecord {
  if (existing === undefined) {
    return incoming;
  }
  return compareByLastWriteWins(existing, incoming) < 0 ? incoming : existing;
}

/**
 * 对端时钟可能漂移。offset = 对端 serverTime - 本机 clientTime，
 * 正数表示对端时钟偏快；比较时把对端记录的时间轴拉回本机时间轴。
 * 只调整比较用的副本，落库仍保留原始时间戳，避免反复同步造成二次偏移。
 */
export function normalizeIncomingClock(
  record: SynchronizedRecord,
  clockOffsetMilliseconds: number,
): SynchronizedRecord {
  if (clockOffsetMilliseconds === 0) {
    return record;
  }
  return {
    ...record,
    updatedAt: record.updatedAt - clockOffsetMilliseconds,
    deletedAt:
      record.deletedAt === null
        ? null
        : record.deletedAt - clockOffsetMilliseconds,
  };
}

export function resolveConflictWithClockOffset(
  existing: SynchronizedRecord | undefined,
  incoming: SynchronizedRecord,
  clockOffsetMilliseconds = 0,
): SynchronizedRecord {
  if (existing === undefined) {
    return incoming;
  }
  const normalizedIncoming = normalizeIncomingClock(
    incoming,
    clockOffsetMilliseconds,
  );
  return compareByLastWriteWins(existing, normalizedIncoming) < 0
    ? incoming
    : existing;
}

export function isAppendOnly(entityName: SynchronizedEntityName): boolean {
  return APPEND_ONLY_ENTITY_NAMES.includes(entityName);
}

/**
 * 设备标识、配对密钥、同步游标等本机设置不能离开本机：
 * 一旦被对端按 LWW 覆盖，两台设备会共用同一个标识或丢掉彼此的配对记录。
 * 读出（推送、全量拉取、备份、快照）与写入（接收、导入、回滚）两侧都要过滤。
 */
export function isDeviceLocalRecord(record: SynchronizedRecord): boolean {
  return (
    record.entityName === TABLE_NAMES.applicationSetting &&
    isLocalOnlySetting(String(record.fields.key ?? ''))
  );
}

/**
 * 追加型实体不存在覆盖：同 id 只保留首次出现的记录。
 * 其余实体走 LWW，同一批次内也按 LWW 收敛。
 */
export function mergeIncomingRecords(
  existingRecords: readonly SynchronizedRecord[],
  incomingRecords: readonly SynchronizedRecord[],
): SynchronizedRecord[] {
  const mergedByIdentifier = new Map<string, SynchronizedRecord>();

  for (const record of existingRecords) {
    mergedByIdentifier.set(buildIdentifier(record), record);
  }

  for (const record of incomingRecords) {
    const identifier = buildIdentifier(record);
    const existing = mergedByIdentifier.get(identifier);
    if (existing === undefined) {
      mergedByIdentifier.set(identifier, record);
      continue;
    }
    if (isAppendOnly(record.entityName)) {
      continue;
    }
    mergedByIdentifier.set(identifier, resolveConflict(existing, record));
  }

  return Array.from(mergedByIdentifier.values());
}

export function buildIdentifier(record: SynchronizedRecord): string {
  return `${record.entityName}:${record.identifier}`;
}
