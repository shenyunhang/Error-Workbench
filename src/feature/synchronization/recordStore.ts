import {
  openDatabaseClient,
  type SqlParameter,
} from '../../data/database/client';
import {
  getCurrentSynchronizationCursor,
  logLocalChange,
  readLocalChangesSince,
} from '../../data/database/changeLog';
import { isAppendOnly, resolveConflictWithClockOffset } from './merge';
import {
  SYNCHRONIZATION_METADATA_COLUMNS,
  SYNCHRONIZED_ENTITY_DEFINITIONS,
  buildRecordIdentifier,
  getEntityDefinition,
  isSynchronizedEntityName,
  splitRecordIdentifier,
  type SynchronizedEntityDefinition,
} from './entityDefinitions';
import type {
  SynchronizedEntityName,
  SynchronizedFieldValue,
  SynchronizedRecord,
} from './protocol';

type DatabaseRow = Record<string, unknown>;

function normalizeFieldValue(value: unknown): SynchronizedFieldValue {
  if (value === null || value === undefined) {
    return null;
  }
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  return String(value);
}

function rowToRecord(
  definition: SynchronizedEntityDefinition,
  row: DatabaseRow,
): SynchronizedRecord {
  const fields: Record<string, SynchronizedFieldValue> = {};
  for (const column of definition.fieldColumns) {
    fields[column] = normalizeFieldValue(row[column]);
  }
  return {
    entityName: definition.entityName,
    identifier: buildRecordIdentifier(definition, fields),
    fields,
    updatedAt: Number(row.updated_at),
    modifiedByDeviceId: String(row.modified_by_device_id),
    version: Number(row.version),
    deletedAt: row.deleted_at === null ? null : Number(row.deleted_at),
  };
}

function buildIdentifierWhereClause(
  definition: SynchronizedEntityDefinition,
): string {
  return definition.identifierColumns
    .map(column => `${column} = ?`)
    .join(' AND ');
}

export function readRecordByIdentifier(
  entityName: SynchronizedEntityName,
  identifier: string,
): SynchronizedRecord | null {
  const definition = getEntityDefinition(entityName);
  const identifierValues = splitRecordIdentifier(definition, identifier);
  const rows = openDatabaseClient().query<DatabaseRow>(
    `SELECT * FROM ${entityName} WHERE ${buildIdentifierWhereClause(definition)}`,
    identifierValues,
  );
  return rows[0] === undefined ? null : rowToRecord(definition, rows[0]);
}

export function readAllRecords(
  entityNames?: readonly SynchronizedEntityName[],
): SynchronizedRecord[] {
  const definitions = SYNCHRONIZED_ENTITY_DEFINITIONS.filter(
    definition =>
      entityNames === undefined ||
      entityNames.includes(definition.entityName),
  );
  const records: SynchronizedRecord[] = [];
  for (const definition of definitions) {
    const rows = openDatabaseClient().query<DatabaseRow>(
      `SELECT * FROM ${definition.entityName}`,
    );
    for (const row of rows) {
      records.push(rowToRecord(definition, row));
    }
  }
  return records;
}

export interface IncrementalRecordBatch {
  records: SynchronizedRecord[];
  nextCursor: number;
}

/**
 * cursor 为 0 表示首次同步或需要全量校准，直接返回所有表的当前状态；
 * 大于 0 时依据本机写入日志取增量，同一记录多次变更只回传最终状态。
 */
export function readRecordsSince(
  sinceCursor: number,
  entityNames?: readonly SynchronizedEntityName[],
): IncrementalRecordBatch {
  if (sinceCursor <= 0) {
    return {
      records: readAllRecords(entityNames),
      nextCursor: getCurrentSynchronizationCursor(),
    };
  }
  const changes = readLocalChangesSince(sinceCursor);
  const seen = new Set<string>();
  const records: SynchronizedRecord[] = [];

  for (const change of changes) {
    if (!isSynchronizedEntityName(change.entityName)) {
      continue;
    }
    if (
      entityNames !== undefined &&
      !entityNames.includes(change.entityName)
    ) {
      continue;
    }
    const key = `${change.entityName}:${change.entityIdentifier}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const record = readRecordByIdentifier(
      change.entityName,
      change.entityIdentifier,
    );
    if (record !== null) {
      records.push(record);
    }
  }

  return { records, nextCursor: getCurrentSynchronizationCursor() };
}

function buildUpsertStatement(
  definition: SynchronizedEntityDefinition,
): string {
  const columns = [
    ...definition.fieldColumns,
    ...SYNCHRONIZATION_METADATA_COLUMNS,
  ];
  const placeholders = columns.map(() => '?').join(', ');
  const updates = columns
    .filter(column => !definition.identifierColumns.includes(column))
    .map(column => `${column} = excluded.${column}`)
    .join(', ');
  const conflictTarget = definition.identifierColumns.join(', ');
  return `INSERT INTO ${definition.entityName} (${columns.join(', ')})
          VALUES (${placeholders})
          ON CONFLICT(${conflictTarget}) DO UPDATE SET ${updates}`;
}

function writeRecord(record: SynchronizedRecord): void {
  const definition = getEntityDefinition(record.entityName);
  const values: SqlParameter[] = [];
  for (const column of definition.fieldColumns) {
    const value = record.fields[column];
    if (value === undefined) {
      throw new Error(`${record.entityName} 缺少字段 ${column}`);
    }
    values.push(value);
  }
  values.push(
    record.updatedAt,
    record.modifiedByDeviceId,
    record.version,
    record.deletedAt,
  );
  openDatabaseClient().execute(buildUpsertStatement(definition), values);
}

function recordsHaveSameFields(
  left: SynchronizedRecord,
  right: SynchronizedRecord,
): boolean {
  return JSON.stringify(left.fields) === JSON.stringify(right.fields);
}

export interface ApplyIncomingRecordsOptions {
  /** 对端 serverTime - 本机 clientTime，用于 LWW 比较时校正时钟漂移。 */
  clockOffsetMilliseconds?: number;
  /** 是否把胜出的远端写入登记到本机日志，让变更可以继续向第三台设备传播。 */
  propagateIncomingChanges?: boolean;
}

export interface ApplyIncomingRecordsResult {
  acceptedIdentifiers: string[];
  rejectedIdentifiers: string[];
  writtenCount: number;
}

/**
 * 字段级 LWW 落库：逐条与本机当前值比较，只有远端胜出且内容确实变化时才写。
 * append-only 实体在本机已有同 id 时直接拒绝，不做覆盖。
 */
export function applyIncomingRecords(
  incomingRecords: readonly SynchronizedRecord[],
  options: ApplyIncomingRecordsOptions = {},
): ApplyIncomingRecordsResult {
  const acceptedIdentifiers: string[] = [];
  const rejectedIdentifiers: string[] = [];
  let writtenCount = 0;

  for (const incoming of incomingRecords) {
    if (!isSynchronizedEntityName(incoming.entityName)) {
      rejectedIdentifiers.push(incoming.identifier);
      continue;
    }

    let existing: SynchronizedRecord | null;
    try {
      existing = readRecordByIdentifier(
        incoming.entityName,
        incoming.identifier,
      );
    } catch {
      rejectedIdentifiers.push(incoming.identifier);
      continue;
    }

    if (existing !== null && isAppendOnly(incoming.entityName)) {
      acceptedIdentifiers.push(incoming.identifier);
      continue;
    }

    const winner = resolveConflictWithClockOffset(
      existing ?? undefined,
      incoming,
      options.clockOffsetMilliseconds ?? 0,
    );
    if (winner !== incoming) {
      acceptedIdentifiers.push(incoming.identifier);
      continue;
    }
    if (existing !== null && recordsHaveSameFields(existing, incoming)) {
      acceptedIdentifiers.push(incoming.identifier);
      continue;
    }

    try {
      writeRecord(incoming);
      if (options.propagateIncomingChanges !== false) {
        logLocalChange(
          incoming.entityName,
          incoming.identifier,
          incoming.deletedAt === null ? 'update' : 'delete',
        );
      }
      writtenCount += 1;
      acceptedIdentifiers.push(incoming.identifier);
    } catch {
      rejectedIdentifiers.push(incoming.identifier);
    }
  }

  return { acceptedIdentifiers, rejectedIdentifiers, writtenCount };
}

export function markRecordAsChanged(
  entityName: SynchronizedEntityName,
  fields: Record<string, SynchronizedFieldValue>,
  operation: 'insert' | 'update' | 'delete' = 'update',
): void {
  const definition = getEntityDefinition(entityName);
  logLocalChange(entityName, buildRecordIdentifier(definition, fields), operation);
}

export { getCurrentSynchronizationCursor };
