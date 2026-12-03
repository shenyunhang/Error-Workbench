import { openDatabaseClient } from './client';
import { TABLE_NAMES } from './schema';

export type LocalOperation = 'insert' | 'update' | 'delete';

export interface LocalChange {
  sequence: number;
  entityName: string;
  entityIdentifier: string;
  operation: string;
  occurredAt: number;
}

interface SequenceRow extends Record<string, unknown> {
  sequence: number;
}

interface ChangeRow extends Record<string, unknown> {
  sequence: number;
  entity_name: string;
  entity_identifier: string;
  operation: string;
  occurred_at: number;
}

/**
 * 同步游标只记录「本机产生的写入」。对端推来的记录若确实胜出，也会登记，
 * 这样三台以上设备串接时变更仍可继续传播；幂等重放不会产生额外日志。
 */
export function logLocalChange(
  entityName: string,
  entityIdentifier: string,
  operation: LocalOperation = 'update',
): void {
  openDatabaseClient().execute(
    `INSERT INTO ${TABLE_NAMES.synchronizationOperationLog}
      (entity_name, entity_identifier, operation, occurred_at) VALUES (?, ?, ?, ?)`,
    [entityName, entityIdentifier, operation, Date.now()],
  );
}

export function getCurrentSynchronizationCursor(): number {
  const rows = openDatabaseClient().query<SequenceRow>(
    `SELECT COALESCE(MAX(sequence), 0) AS sequence
     FROM ${TABLE_NAMES.synchronizationOperationLog}`,
  );
  return rows[0]?.sequence ?? 0;
}

export function readLocalChangesSince(cursor: number): LocalChange[] {
  const rows = openDatabaseClient().query<ChangeRow>(
    `SELECT sequence, entity_name, entity_identifier, operation, occurred_at
     FROM ${TABLE_NAMES.synchronizationOperationLog}
     WHERE sequence > ?
     ORDER BY sequence ASC`,
    [cursor],
  );
  return rows.map(row => ({
    sequence: Number(row.sequence),
    entityName: String(row.entity_name),
    entityIdentifier: String(row.entity_identifier),
    operation: String(row.operation),
    occurredAt: Number(row.occurred_at),
  }));
}
