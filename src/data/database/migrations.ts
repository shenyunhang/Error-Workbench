import { openDatabaseClient } from './client';
import { CREATE_TABLE_STATEMENTS, SCHEMA_VERSION } from './schema';

export interface DatabaseInitializationResult {
  schemaVersion: number;
  appliedNewSchema: boolean;
}

interface SchemaVersionRow extends Record<string, unknown> {
  version: number | null;
}

export function initializeDatabase(): DatabaseInitializationResult {
  const database = openDatabaseClient();

  for (const statement of CREATE_TABLE_STATEMENTS) {
    database.execute(statement);
  }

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
