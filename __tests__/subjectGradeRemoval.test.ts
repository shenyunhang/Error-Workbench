/// <reference types="node" />
/* 学科档案去掉年级：schema 9 删列、重建迁移、同步与备份兼容的回归。 */
jest.mock('react-native-quick-crypto', () => {
  const nodeCrypto = jest.requireActual('crypto');
  return {
    createHash: (algorithm: string) => {
      const hash = nodeCrypto.createHash(algorithm);
      const wrapper = {
        update: (data: string, encoding?: string) => {
          hash.update(data, encoding);
          return wrapper;
        },
        digest: (encoding: string) => hash.digest(encoding),
      };
      return wrapper;
    },
  };
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCHEMA_VERSION } from '../src/data/database/schema';
import { TABLE_REBUILD_MIGRATIONS } from '../src/data/database/schema';
import { getEntityDefinition } from '../src/feature/synchronization/entityDefinitions';
import { normalizeLegacyBackupRecords } from '../src/feature/backup/archiveFormat';
import type { SynchronizedRecord } from '../src/feature/synchronization/protocol';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8').replace(
    /\r\n/g,
    '\n',
  );
}

const LEGACY_SUBJECT: SynchronizedRecord = {
  entityName: 'subject',
  identifier: 'default-subject-chinese',
  fields: {
    id: 'default-subject-chinese',
    name: '语文',
    grade: '三年级',
    sort_order: 1,
    icon_emoji: null,
    icon_color: null,
    photo_sha256: null,
  },
  updatedAt: 1,
  modifiedByDeviceId: 'device-a',
  version: 1,
  deletedAt: null,
};

describe('schema 9 与学科年级列', () => {
  test('版本号升到 9，新库 subject 无 grade、student 保留 grade', () => {
    expect(SCHEMA_VERSION).toBe(9);
    const source = readSource('src/data/database/schema.ts');
    const subjectTable = (source.split('CREATE TABLE IF NOT EXISTS subject')[1] ?? '')
      .split('`,')[0];
    const studentTable = (source.split('CREATE TABLE IF NOT EXISTS student')[1] ?? '')
      .split('`,')[0];
    expect(subjectTable).not.toContain('grade TEXT');
    expect(studentTable).toContain('grade TEXT');
    expect(source).toContain('v9 去掉 subject.grade');
  });

  test('重建迁移用十列复制，事务里建表、复制、删表、改名', () => {
    expect(TABLE_REBUILD_MIGRATIONS).toHaveLength(1);
    const migration = TABLE_REBUILD_MIGRATIONS[0];
    expect(migration.tableName).toBe('subject');
    expect(migration.obsoleteColumnName).toBe('grade');
    const statements = migration.statements.join('\n');
    for (const fragment of [
      'DROP TABLE IF EXISTS subject_schema9',
      'CREATE TABLE subject_schema9',
      'INSERT INTO subject_schema9',
      'SELECT id, name, sort_order, icon_emoji, icon_color, photo_sha256,',
      'updated_at, modified_by_device_id, version, deleted_at',
      'DROP TABLE subject',
      'ALTER TABLE subject_schema9 RENAME TO subject',
    ]) {
      expect(statements).toContain(fragment);
    }
    expect(statements).not.toContain('grade');
  });

  test('客户端在补列之后、索引之前按 PRAGMA 判定重建，失败可回滚', () => {
    const source = readSource('src/data/database/client.ts');
    expect(source).toContain('TABLE_REBUILD_MIGRATIONS');
    expect(source.indexOf('for (const migration of COLUMN_MIGRATIONS)')).toBeLessThan(
      source.indexOf('for (const migration of TABLE_REBUILD_MIGRATIONS)'),
    );
    expect(source.indexOf('for (const migration of TABLE_REBUILD_MIGRATIONS)')).toBeLessThan(
      source.indexOf('for (const statement of POST_MIGRATION_STATEMENTS)'),
    );
    expect(source).toContain('BEGIN IMMEDIATE TRANSACTION');
    expect(source).toContain("database.executeSync('ROLLBACK')");
    expect(source).toContain('const needsRebuild = columns.some(');
  });

  test('同步字段只给 student 留 grade，备份归档移除旧 subject.grade', () => {
    expect(getEntityDefinition('subject').fieldColumns).not.toContain('grade');
    expect(getEntityDefinition('student').fieldColumns).toContain('grade');

    const [normalized] = normalizeLegacyBackupRecords([LEGACY_SUBJECT], 8);
    expect(normalized.fields.grade).toBeUndefined();
    expect(normalized.fields.photo_sha256).toBeNull();
    expect(LEGACY_SUBJECT.fields.grade).toBe('三年级');
    expect(normalizeLegacyBackupRecords([LEGACY_SUBJECT], 9)).toEqual([
      LEGACY_SUBJECT,
    ]);
    const [student] = normalizeLegacyBackupRecords(
      [
        {
          ...LEGACY_SUBJECT,
          entityName: 'student',
          identifier: 'default-student',
          fields: { ...LEGACY_SUBJECT.fields, note: null },
        },
      ],
      8,
    );
    expect(student.fields.grade).toBe('三年级');
  });
});

describe('静态接线', () => {
  test('仓储的学科 CRUD 不碰 grade，学生 CRUD 保留年级与备注', () => {
    const source = readSource('src/feature/dimensions/dimensionRepository.ts');
    const subjectCrud = [
      source.split('export function createSubjectProfile')[1],
      source.split('export function updateSubjectProfile')[1],
    ];
    for (const fragment of subjectCrud) {
      expect(fragment ?? '').not.toContain('grade');
    }
    expect(source).toContain('grade?: string | null;');
    expect(source).toContain('SET name = ?, grade = ?, note = ?');
    expect(source).toContain(
      "SELECT id, name, sort_order, icon_emoji, icon_color, photo_sha256, updated_at",
    );
  });

  test('默认学科种子、编辑页与列表页都按档案种类区分年级', () => {
    const defaults = readSource('src/feature/dimensions/dimensionDefaults.ts');
    expect(defaults).toContain('(id, name, sort_order, icon_emoji, icon_color,');
    expect(defaults).not.toContain('(id, name, grade, sort_order');

    const editor = readSource(
      'src/app/screens/DimensionProfileEditorScreen.tsx',
    );
    expect(editor).toContain('{dimensionKind === \'student\' ? (');
    expect(editor).toContain('label="年级（可选）"');
    expect(editor).toContain('label="备注（可选）"');
    const editorStudentBranch = (editor.split('{dimensionKind === \'student\' ? (')[1] ?? '')
      .split(') : null}')[0];
    expect(editorStudentBranch).toContain('label="年级（可选）"');
    expect(editor).not.toContain('createSubjectProfile({\n          name: form.name,\n          grade:');

    const list = readSource('src/app/screens/DimensionManagementScreen.tsx');
    expect(list).toContain('{dimensionKind === \'student\' ? (');
    expect(list).toContain('label="年级 / 备注"');
  });

  test('表单层只在学生档案上读年级', () => {
    const source = readSource('src/app/screens/dimensionProfileForm.tsx');
    expect(source).toContain('grade?: string | null;');
    expect(source).toContain(
      "grade: dimensionKind === 'student' ? (profile.grade ?? '') : '',",
    );
  });

  test('README 与架构文档写明 schema 9 与学科无年级', () => {
    const readme = readSource('README.md');
    const architecture = readSource('docs/architecture-design.md');
    for (const source of [readme, architecture]) {
      expect(source).toContain('schema 9');
      expect(source).toContain('subject.grade');
      expect(source).not.toContain('默认学生只可改名、不可删除');
    }
    expect(architecture).toContain('TABLE_REBUILD_MIGRATIONS');
    expect(readme).not.toContain('（id、name、grade、sort_order');
  });

  test('静态预览的学科说明与结构同步，学生编辑页仍保留年级', () => {
    const preview = readSource('docs/ui-preview.html');
    expect(preview).toContain('学科不设年级');
    const editorSection = (preview.split('09 / 档案编辑页')[1] ?? '').split('10 /')[0];
    expect(editorSection).toContain('年级（可选）');
    expect(preview.match(/<div\b/g)).toHaveLength(
      preview.match(/<\/div>/g)?.length ?? -1,
    );
    expect(preview.match(/<div class="circular-back">‹<\/div>/g)).toHaveLength(9);
    expect(preview.match(/class="phone-label"/g)).toHaveLength(15);
  });
});
