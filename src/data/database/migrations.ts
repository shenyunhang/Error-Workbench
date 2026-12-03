import { openDatabaseClient } from './client';
import { SCHEMA_VERSION } from './schema';

export interface DatabaseInitializationResult {
  schemaVersion: number;
  appliedNewSchema: boolean;
}

interface SchemaVersionRow extends Record<string, unknown> {
  version: number | null;
}

export function initializeDatabase(): DatabaseInitializationResult {
  // openDatabaseClient() 在首次打开时已经建好全部表，这里只登记 schema 版本。
  const database = openDatabaseClient();

  const rows = database.query<SchemaVersionRow>(
    'SELECT MAX(version) AS version FROM schema_migration',
  );
  const appliedVersion = rows[0]?.version ?? 0;

  if (appliedVersion < SCHEMA_VERSION) {
    database.execute(
      'INSERT OR REPLACE INTO schema_migration (version, applied_at) VALUES (?, ?)',
      [SCHEMA_VERSION, Date.now()],
    );
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    appliedNewSchema: appliedVersion < SCHEMA_VERSION,
  };
}
