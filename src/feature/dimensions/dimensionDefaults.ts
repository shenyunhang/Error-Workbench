import { logLocalChange } from '../../data/database/changeLog';
import { openDatabaseClient } from '../../data/database/client';
import { TABLE_NAMES } from '../../data/database/schema';
import {
  DEFAULT_STUDENT_AVATAR_COLOR,
  DEFAULT_STUDENT_AVATAR_EMOJI,
  DEFAULT_STUDENT_ID,
  DEFAULT_STUDENT_NAME,
  DEFAULT_SUBJECT_SEEDS,
} from './dimensionConstants';

interface ExistenceRow extends Record<string, unknown> {
  present: number;
}

interface IdentifierRow extends Record<string, unknown> {
  id: string;
}

export interface DefaultDimensionInitializationResult {
  seededStudentCount: number;
  seededSubjectCount: number;
  reassignedProblemCount: number;
}

function recordExists(
  table: string,
  identifier: string,
): boolean {
  return (
    openDatabaseClient().query<ExistenceRow>(
      `SELECT 1 AS present FROM ${table} WHERE id = ?`,
      [identifier],
    ).length > 0
  );
}

/**
 * 幂等地补齐默认学生与内置学科。固定标识 + INSERT 前查存在性，保证
 * 多次冷启动、以及两台设备各自初始化后同步时都不会产生重复档案。
 *
 * assignLegacyProblems 只在「从 schema 3 及更早版本升级」时为 true：把旧题目
 * 一次性归到默认学生，让升级后默认视图仍能看到原有错题；同时更新同步元数据
 * 并登记变更日志，保证这次归属能传播到另一台设备。
 *
 * schema 5 的外观列不在这里回填：升级后已有的 student / subject 行保持 NULL，
 * 由 dimensionAppearance.ts 按名称映射兜底；只有新装时写入的种子档案带固定
 * emoji 与颜色。这样不会在升级瞬间改写用户的档案，也不产生一次假同步变更。
 */
export function ensureDefaultDimensions(options: {
  deviceIdentifier: string;
  assignLegacyProblems: boolean;
  now?: number;
}): DefaultDimensionInitializationResult {
  const database = openDatabaseClient();
  const now = options.now ?? Date.now();
  let seededStudentCount = 0;
  let seededSubjectCount = 0;
  let reassignedProblemCount = 0;

  if (!recordExists(TABLE_NAMES.student, DEFAULT_STUDENT_ID)) {
    database.execute(
      `INSERT INTO ${TABLE_NAMES.student}
        (id, name, grade, note, avatar_emoji, avatar_color, photo_sha256,
         updated_at, modified_by_device_id, version, deleted_at)
       VALUES (?, ?, NULL, NULL, ?, ?, NULL, ?, ?, 1, NULL)`,
      [
        DEFAULT_STUDENT_ID,
        DEFAULT_STUDENT_NAME,
        DEFAULT_STUDENT_AVATAR_EMOJI,
        DEFAULT_STUDENT_AVATAR_COLOR,
        now,
        options.deviceIdentifier,
      ],
    );
    logLocalChange(TABLE_NAMES.student, DEFAULT_STUDENT_ID, 'insert');
    seededStudentCount = 1;
  } else {
    // 旧版本仍可软删除默认学生，同步过来的墓碑会让 captureAssignment 失去兜底目标。
    // 只在默认学生上复活，内置学科允许按用户意愿删除。
    const deletedRows = database.query<ExistenceRow>(
      `SELECT 1 AS present FROM ${TABLE_NAMES.student}
        WHERE id = ? AND deleted_at IS NOT NULL`,
      [DEFAULT_STUDENT_ID],
    );
    if (deletedRows.length > 0) {
      database.execute(
        `UPDATE ${TABLE_NAMES.student}
          SET deleted_at = NULL, updated_at = ?, modified_by_device_id = ?,
              version = version + 1
         WHERE id = ?`,
        [now, options.deviceIdentifier, DEFAULT_STUDENT_ID],
      );
      logLocalChange(TABLE_NAMES.student, DEFAULT_STUDENT_ID);
    }
  }

  for (const seed of DEFAULT_SUBJECT_SEEDS) {
    if (recordExists(TABLE_NAMES.subject, seed.id)) {
      continue;
    }
    database.execute(
      `INSERT INTO ${TABLE_NAMES.subject}
        (id, name, grade, sort_order, icon_emoji, icon_color,
         updated_at, modified_by_device_id, version, deleted_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 1, NULL)`,
      [
        seed.id,
        seed.name,
        seed.sortOrder,
        seed.iconEmoji,
        seed.iconColor,
        now,
        options.deviceIdentifier,
      ],
    );
    logLocalChange(TABLE_NAMES.subject, seed.id, 'insert');
    seededSubjectCount += 1;
  }

  if (options.assignLegacyProblems) {
    const legacyRows = database.query<IdentifierRow>(
      `SELECT id FROM ${TABLE_NAMES.problem} WHERE student_id IS NULL`,
    );
    if (legacyRows.length > 0) {
      database.execute(
        `UPDATE ${TABLE_NAMES.problem}
          SET student_id = ?, updated_at = ?, modified_by_device_id = ?,
              version = version + 1
         WHERE student_id IS NULL`,
        [DEFAULT_STUDENT_ID, now, options.deviceIdentifier],
      );
      for (const row of legacyRows) {
        logLocalChange(TABLE_NAMES.problem, row.id);
      }
      reassignedProblemCount = legacyRows.length;
    }
  }

  return {
    seededStudentCount,
    seededSubjectCount,
    reassignedProblemCount,
  };
}
