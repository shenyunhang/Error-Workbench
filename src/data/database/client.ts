import { open, type DB, type Scalar } from '@op-engineering/op-sqlite';
import {
  COLUMN_MIGRATIONS,
  CREATE_TABLE_STATEMENTS,
  POST_MIGRATION_STATEMENTS,
  TABLE_REBUILD_MIGRATIONS,
} from './schema';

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

  // WAL 让「一边同步写一边翻错题列表」不再互相阻塞；NORMAL 在 WAL 下仍能保证
  // 崩溃后数据库完整，只是断电瞬间可能丢最后一个已提交事务，对单机同步场景
  // 是可接受的取舍。某些厂商定制的 SQLite 不允许切换日志模式，失败就沿用默认。
  for (const pragma of [
    'PRAGMA journal_mode = WAL',
    'PRAGMA synchronous = NORMAL',
    'PRAGMA busy_timeout = 5000',
  ]) {
    try {
      database.executeSync(pragma, []);
    } catch {
      // 只读文件系统或厂商 SQLite 不支持时保持默认配置，不影响启动。
    }
  }

  // 首次打开就建表：界面子组件的 useEffect 会先于 App 的 useEffect 执行，
  // 不能把建表只放在 initializeDatabase() 里，否则冷启动时会读不存在的表。
  // 所有语句都是 IF NOT EXISTS，重复执行是幂等的。
  for (const statement of CREATE_TABLE_STATEMENTS) {
    database.executeSync(statement, []);
  }

  // CREATE TABLE IF NOT EXISTS 不会给已存在的表补列。v0.2.x 升级上来的库
  // 需要用 PRAGMA 判断后 ALTER，再建依赖新列的索引。
  for (const migration of COLUMN_MIGRATIONS) {
    const result = database.executeSync(
      `PRAGMA table_info(${migration.tableName})`,
      [],
    );
    const columns = (result.rows ?? []) as Array<{ name?: unknown }>;
    const alreadyExists = columns.some(
      column => String(column.name) === migration.columnName,
    );
    if (!alreadyExists) {
      database.executeSync(migration.addColumnStatement, []);
    }
  }

  // 删列走重建表：先补列才能保证复制语句读得到 photo_sha256。整组放在事务里，
  // PRAGMA 里查不到旧列就跳过，重复冷启动不会重复重建。
  for (const migration of TABLE_REBUILD_MIGRATIONS) {
    const result = database.executeSync(
      `PRAGMA table_info(${migration.tableName})`,
      [],
    );
    const columns = (result.rows ?? []) as Array<{ name?: unknown }>;
    const needsRebuild = columns.some(
      column => String(column.name) === migration.obsoleteColumnName,
    );
    if (!needsRebuild) {
      continue;
    }
    database.executeSync('BEGIN IMMEDIATE TRANSACTION');
    try {
      for (const statement of migration.statements) {
        database.executeSync(statement, []);
      }
      database.executeSync('COMMIT');
    } catch (error) {
      database.executeSync('ROLLBACK');
      throw error;
    }
  }

  for (const statement of POST_MIGRATION_STATEMENTS) {
    database.executeSync(statement, []);
  }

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
