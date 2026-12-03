import { open, type DB, type Scalar } from '@op-engineering/op-sqlite';

export type SqlParameter = string | number | boolean | null;

export interface DatabaseStatement {
  statement: string;
  parameters?: readonly SqlParameter[];
}

export interface DatabaseClient {
  execute(statement: string, parameters?: readonly SqlParameter[]): void;
  query<Row extends Record<string, unknown>>(
    statement: string,
    parameters?: readonly SqlParameter[],
  ): Row[];
  runInTransaction(statements: readonly DatabaseStatement[]): void;
  close(): void;
}

let activeClient: DatabaseClient | null = null;

export const DATABASE_FILE_NAME = 'error-workbench.sqlite';

/**
 * 数据层只暴露这一组方法，替换 SQLite 绑定（op-sqlite / expo-sqlite）时只改本文件。
 */
export function openDatabaseClient(
  databaseName: string = DATABASE_FILE_NAME,
): DatabaseClient {
  if (activeClient !== null) {
    return activeClient;
  }

  const database: DB = open({ name: databaseName });

  const client: DatabaseClient = {
    execute(statement, parameters = []) {
      database.executeSync(statement, parameters as Scalar[]);
    },
    query<Row extends Record<string, unknown>>(
      statement: string,
      parameters: readonly SqlParameter[] = [],
    ): Row[] {
      const result = database.executeSync(statement, parameters as Scalar[]);
      return result.rows as unknown as Row[];
    },
    runInTransaction(statements) {
      database.executeSync('BEGIN IMMEDIATE TRANSACTION');
      try {
        for (const entry of statements) {
          database.executeSync(
            entry.statement,
            (entry.parameters ?? []) as Scalar[],
          );
        }
        database.executeSync('COMMIT');
      } catch (error) {
        database.executeSync('ROLLBACK');
        throw error;
      }
    },
    close() {
      database.close();
      activeClient = null;
    },
  };

  activeClient = client;
  return client;
}
