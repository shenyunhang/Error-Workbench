import { ensureDefaultDimensions } from '../../feature/dimensions/dimensionDefaults';
import { openDatabaseClient } from './client';
import {
  backfillErrorCauseCategories,
  cleanLegacyStemTexts,
  getDeviceIdentifier,
} from './repository';
import { SCHEMA_VERSION } from './schema';

export interface DatabaseInitializationResult {
  schemaVersion: number;
  appliedNewSchema: boolean;
  reassignedLegacyProblemCount: number;
  backfilledErrorCauseCount: number;
  cleanedLegacyStemTextCount: number;
}

interface SchemaVersionRow extends Record<string, unknown> {
  version: number | null;
}

/**
 * 引入学生维度的 schema 版本；从更低版本升级时把旧题目归到默认学生。
 * schema 5 只给 student / subject 加外观列，不涉及题目归属，因此阈值保持 4：
 * 从 schema 4 升到 5 时 appliedNewSchema 为 true，但 assignLegacyProblems 为 false。
 */
const DIMENSION_SCHEMA_VERSION = 4;

/** 引入结构化错因的 schema 版本；从更低版本升级时按已有错因文本回填一次。 */
const ERROR_CAUSE_SCHEMA_VERSION = 6;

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

  // 子组件的 useEffect 可能早于本函数执行，Provider 里也会再调一次；
  // ensureDefaultDimensions 是幂等的，只有升级场景才批准回填旧题目。
  const initialization = ensureDefaultDimensions({
    deviceIdentifier: getDeviceIdentifier(),
    assignLegacyProblems:
      appliedVersion > 0 && appliedVersion < DIMENSION_SCHEMA_VERSION,
  });

  const backfilledErrorCauseCount =
    appliedVersion > 0 && appliedVersion < ERROR_CAUSE_SCHEMA_VERSION
      ? backfillErrorCauseCategories()
      : 0;

  // 每次冷启动都跑一遍；WHERE 只捞仍带全角冒号或非空公式列的题目，清洗后不再命中，
  // 所以是幂等的，不需要额外的本机标记。更新会登记同步日志，让配对设备按 LWW 收敛。
  const cleanedLegacyStemTextCount = cleanLegacyStemTexts();

  return {
    schemaVersion: SCHEMA_VERSION,
    appliedNewSchema: appliedVersion < SCHEMA_VERSION,
    reassignedLegacyProblemCount: initialization.reassignedProblemCount,
    backfilledErrorCauseCount,
    cleanedLegacyStemTextCount,
  };
}
