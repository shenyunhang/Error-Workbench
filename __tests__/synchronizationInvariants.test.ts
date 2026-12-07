import {
  compareByLastWriteWins,
  isAppendOnly,
  normalizeIncomingClock,
  resolveConflictWithClockOffset,
} from '../src/feature/synchronization/merge';
import {
  SYNCHRONIZED_ENTITY_DEFINITIONS,
  buildRecordIdentifier,
  getEntityDefinition,
  isSynchronizedEntityName,
  splitRecordIdentifier,
} from '../src/feature/synchronization/entityDefinitions';
import type { SynchronizedRecord } from '../src/feature/synchronization/protocol';
import {
  COLUMN_MIGRATIONS,
  CREATE_TABLE_STATEMENTS,
  POST_MIGRATION_STATEMENTS,
  SCHEMA_VERSION,
} from '../src/data/database/schema';

function makeRecord(
  overrides: Partial<SynchronizedRecord> = {},
): SynchronizedRecord {
  return {
    entityName: 'problem',
    identifier: 'problem-1',
    fields: { id: 'problem-1', stem_text: '原题' },
    updatedAt: 1000,
    modifiedByDeviceId: 'device-a',
    version: 1,
    deletedAt: null,
    ...overrides,
  };
}

describe('时钟漂移下的 LWW 比较', () => {
  test('对端时钟偏快时，比较前把对端时间轴拉回本机时间轴', () => {
    const local = makeRecord({ updatedAt: 1000 });
    const remote = makeRecord({
      updatedAt: 1600,
      modifiedByDeviceId: 'device-b',
    });
    // 不校正时远端看起来更新，校正 700ms 后实际更旧。
    expect(compareByLastWriteWins(local, remote)).toBeLessThan(0);
    expect(
      resolveConflictWithClockOffset(local, remote, 700),
    ).toBe(local);
  });

  test('校正后仍然更新的远端记录胜出，且落库使用原始时间戳', () => {
    const local = makeRecord({ updatedAt: 1000 });
    const remote = makeRecord({
      updatedAt: 1900,
      modifiedByDeviceId: 'device-b',
    });
    const winner = resolveConflictWithClockOffset(local, remote, 700);
    expect(winner).toBe(remote);
    expect(winner.updatedAt).toBe(1900);
  });

  test('normalizeIncomingClock 同时平移墓碑时间，零偏移返回原对象', () => {
    const record = makeRecord({ updatedAt: 2000, deletedAt: 2100 });
    const normalized = normalizeIncomingClock(record, 500);
    expect(normalized.updatedAt).toBe(1500);
    expect(normalized.deletedAt).toBe(1600);
    expect(record.updatedAt).toBe(2000);
    expect(normalizeIncomingClock(record, 0)).toBe(record);
    expect(normalizeIncomingClock(makeRecord(), 500).deletedAt).toBeNull();
  });

  test('append-only 实体清单固定', () => {
    expect(isAppendOnly('review_attempt')).toBe(true);
    expect(isAppendOnly('generated_variation')).toBe(true);
    expect(isAppendOnly('problem')).toBe(false);
  });
});

describe('同步实体定义', () => {
  test('每个实体都有唯一且非空的主键列与字段列', () => {
    const names = SYNCHRONIZED_ENTITY_DEFINITIONS.map(
      definition => definition.entityName,
    );
    expect(new Set(names).size).toBe(names.length);
    for (const definition of SYNCHRONIZED_ENTITY_DEFINITIONS) {
      expect(definition.identifierColumns.length).toBeGreaterThan(0);
      for (const column of definition.identifierColumns) {
        expect(definition.fieldColumns).toContain(column);
      }
      expect(isSynchronizedEntityName(definition.entityName)).toBe(true);
    }
  });

  test('复合主键标识可以无损往返', () => {
    const definition = getEntityDefinition('problem_attachment');
    const identifier = buildRecordIdentifier(definition, {
      problem_id: 'problem-1',
      sha256: 'a'.repeat(64),
    });
    expect(splitRecordIdentifier(definition, identifier)).toEqual([
      'problem-1',
      'a'.repeat(64),
    ]);
    expect(() => splitRecordIdentifier(definition, 'only-one-part')).toThrow();
  });

  test('未知实体名被拒绝', () => {
    expect(isSynchronizedEntityName('attachment')).toBe(false);
    expect(() => getEntityDefinition('attachment' as never)).toThrow();
  });

  test('problem 同步字段包含 v3 的两级结构列与 v4 的划分列', () => {
    const definition = getEntityDefinition('problem');
    expect(definition.fieldColumns).toContain('parent_problem_id');
    expect(definition.fieldColumns).toContain('is_group');
    expect(definition.fieldColumns).toContain('subject_id');
    expect(definition.fieldColumns).toContain('student_id');
  });

  test('student 档案是可编辑实体，参与同步但不属于 append-only', () => {
    expect(isSynchronizedEntityName('student')).toBe(true);
    expect(getEntityDefinition('student').fieldColumns).toEqual([
      'id',
      'name',
      'grade',
      'note',
      'avatar_emoji',
      'avatar_color',
      'photo_sha256',
    ]);
    expect(isAppendOnly('student')).toBe(false);
  });

  test('schema 5 的档案外观列全部纳入同步字段', () => {
    const student = getEntityDefinition('student');
    const subject = getEntityDefinition('subject');
    for (const column of ['avatar_emoji', 'avatar_color', 'photo_sha256']) {
      expect(student.fieldColumns).toContain(column);
    }
    for (const column of ['icon_emoji', 'icon_color', 'photo_sha256']) {
      expect(subject.fieldColumns).toContain(column);
    }
    expect(subject.fieldColumns).toEqual([
      'id',
      'name',
      'grade',
      'sort_order',
      'icon_emoji',
      'icon_color',
      'photo_sha256',
    ]);
  });
});

describe('schema 8 列迁移', () => {
  test('版本号为 8，v3/v4/v5/v6/v7/v8 新列都有对应的 ALTER 语句', () => {
    expect(SCHEMA_VERSION).toBe(8);
    expect(COLUMN_MIGRATIONS.map(migration => migration.columnName)).toEqual([
      'parent_problem_id',
      'is_group',
      'subject_id',
      'student_id',
      'avatar_emoji',
      'avatar_color',
      'photo_sha256',
      'icon_emoji',
      'icon_color',
      'error_cause_category',
      'recall_grade',
      'role',
      'question_type',
      'photo_sha256',
    ]);
    for (const migration of COLUMN_MIGRATIONS) {
      const expectedType =
        migration.columnName === 'is_group'
          ? ' INTEGER NOT NULL DEFAULT 0'
          : migration.columnName === 'recall_grade'
            ? ' INTEGER'
            : ' TEXT';
      expect(migration.addColumnStatement).toBe(
        `ALTER TABLE ${migration.tableName} ADD COLUMN ${migration.columnName}` +
          expectedType,
      );
    }
  });

  test('schema 7 新列可为空，旧库升级后不需要回填同步日志', () => {
    const schemaSql = CREATE_TABLE_STATEMENTS.join('\n');
    expect(schemaSql).toContain('error_cause_category TEXT,');
    expect(schemaSql).toContain('question_type TEXT,');
    expect(schemaSql).toContain('recall_grade INTEGER,');
    expect(
      COLUMN_MIGRATIONS.filter(migration =>
        ['error_cause_category', 'recall_grade', 'role', 'question_type'].includes(
          migration.columnName,
        ),
      ).map(migration => migration.tableName),
    ).toEqual(['problem', 'review_attempt', 'problem_attachment', 'problem']);
  });

  test('schema 5 的档案外观列在新建表与旧库迁移里都存在', () => {
    const schemaSql = CREATE_TABLE_STATEMENTS.join('\n');
    for (const column of [
      'avatar_emoji',
      'avatar_color',
      'photo_sha256',
      'icon_emoji',
      'icon_color',
    ]) {
      expect(schemaSql).toContain(column);
      expect(
        COLUMN_MIGRATIONS.some(migration => migration.columnName === column),
      ).toBe(true);
    }
  });

  test('依赖新列的索引只能在迁移之后创建', () => {
    for (const indexName of [
      'index_problem_parent',
      'index_problem_subject',
      'index_problem_student',
    ]) {
      expect(POST_MIGRATION_STATEMENTS.join('\n')).toContain(indexName);
      expect(CREATE_TABLE_STATEMENTS.join('\n')).not.toContain(indexName);
    }
    expect(CREATE_TABLE_STATEMENTS.join('\n')).toContain('parent_problem_id');
    expect(CREATE_TABLE_STATEMENTS.join('\n')).toContain('subject_id');
    expect(CREATE_TABLE_STATEMENTS.join('\n')).toContain('student_id');
  });

  test('student 建表语句带齐同步元数据四列', () => {
    const studentTable = CREATE_TABLE_STATEMENTS.find(statement =>
      statement.includes('CREATE TABLE IF NOT EXISTS student'),
    );
    expect(studentTable).toBeDefined();
    for (const column of [
      'updated_at',
      'modified_by_device_id',
      'version',
      'deleted_at',
    ]) {
      expect(studentTable).toContain(column);
    }
  });
});
