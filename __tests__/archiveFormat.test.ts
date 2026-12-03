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

import {
  BACKUP_FORMAT_NAME,
  BACKUP_FORMAT_VERSION,
  buildBackupArchive,
  buildBackupArchiveBody,
  normalizeLegacyBackupRecords,
  parseBackupArchive,
} from '../src/feature/backup/archiveFormat';
import { SCHEMA_VERSION } from '../src/data/database/schema';
import { DEFAULT_STUDENT_ID } from '../src/feature/dimensions/dimensionConstants';
import type { SynchronizedRecord } from '../src/feature/synchronization/protocol';

const RECORD: SynchronizedRecord = {
  entityName: 'problem',
  identifier: 'problem-001',
  fields: { id: 'problem-001', stem_text: '求极限' },
  updatedAt: 1730000000000,
  modifiedByDeviceId: 'device-a',
  version: 1,
  deletedAt: null,
};

const ATTACHMENT = {
  sha256: 'a'.repeat(64),
  mimeType: 'image/jpeg',
  byteLength: 12,
  base64Data: 'AAECAwQFBgcICQo=',
};

function buildValidArchive(): ReturnType<typeof buildBackupArchive> {
  return buildBackupArchive(
    buildBackupArchiveBody([RECORD], [ATTACHMENT], 1730000000000, 'device-a'),
  );
}

describe('备份归档格式', () => {
  test('导出归档可被原样解析', () => {
    const archive = buildValidArchive();
    expect(archive.format).toBe(BACKUP_FORMAT_NAME);
    expect(archive.formatVersion).toBe(BACKUP_FORMAT_VERSION);
    expect(archive.schemaVersion).toBe(SCHEMA_VERSION);
    expect(archive.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(parseBackupArchive(JSON.stringify(archive))).toEqual(archive);
  });

  test('记录或附件被改动后校验和不匹配', () => {
    const archive = buildValidArchive();
    const tampered = {
      ...archive,
      records: [
        {
          ...RECORD,
          fields: { ...RECORD.fields, stem_text: '被篡改的题干' },
        },
      ],
    };
    expect(parseBackupArchive(JSON.stringify(tampered))).toBeNull();
  });

  test('格式名、版本、schema 版本不符时拒绝导入', () => {
    const archive = buildValidArchive();
    expect(
      parseBackupArchive(JSON.stringify({ ...archive, format: 'something-else' })),
    ).toBeNull();
    expect(
      parseBackupArchive(JSON.stringify({ ...archive, formatVersion: 99 })),
    ).toBeNull();
    expect(
      parseBackupArchive(
        JSON.stringify({ ...archive, schemaVersion: SCHEMA_VERSION + 1 }),
      ),
    ).toBeNull();
  });

  test('schema 升级后仍可导入旧版本归档，checksum 按归档内记录的版本校验', () => {
    const body = {
      ...buildBackupArchiveBody(
        [RECORD],
        [ATTACHMENT],
        1730000000000,
        'device-a',
      ),
      schemaVersion: 1,
    };
    const oldArchive = buildBackupArchive(body);
    expect(oldArchive.schemaVersion).toBe(1);
    expect(parseBackupArchive(JSON.stringify(oldArchive))).toEqual(oldArchive);
  });

  test('schemaVersion 为 0 或非数字时拒绝导入', () => {
    const archive = buildValidArchive();
    const body = {
      ...buildBackupArchiveBody(
        [RECORD],
        [ATTACHMENT],
        1730000000000,
        'device-a',
      ),
      schemaVersion: 0,
    };
    const withChecksum = buildBackupArchive(body);
    expect(parseBackupArchive(JSON.stringify(withChecksum))).toBeNull();
    expect(
      parseBackupArchive(
        JSON.stringify({ ...archive, schemaVersion: 'two' }),
      ),
    ).toBeNull();
  });

  test('字段类型或数组缺失时拒绝导入', () => {
    const archive = buildValidArchive();
    expect(
      parseBackupArchive(JSON.stringify({ ...archive, exportedAt: 'yesterday' })),
    ).toBeNull();
    expect(
      parseBackupArchive(JSON.stringify({ ...archive, records: undefined })),
    ).toBeNull();
  });

  test('非 JSON 与非对象输入都返回 null', () => {
    expect(parseBackupArchive('{ not json')).toBeNull();
    expect(parseBackupArchive('null')).toBeNull();
    expect(parseBackupArchive('[]')).toBeNull();
    expect(parseBackupArchive('42')).toBeNull();
  });
});

describe('旧 schema 归档的字段补齐', () => {
  test('schema 2 的 problem 记录补上 v3 两级结构与 v4 划分四列，且不修改原记录', () => {
    const [normalized] = normalizeLegacyBackupRecords([RECORD], 2);
    expect(normalized.fields.parent_problem_id).toBeNull();
    expect(normalized.fields.is_group).toBe(0);
    expect(normalized.fields.subject_id).toBeNull();
    expect(normalized.fields.student_id).toBe(DEFAULT_STUDENT_ID);
    expect(RECORD.fields.parent_problem_id).toBeUndefined();
    expect(RECORD.fields.is_group).toBeUndefined();
  });

  test('schema 3 只补 v4 两列，其它实体不受影响', () => {
    const [normalized] = normalizeLegacyBackupRecords([RECORD], 3);
    expect(normalized.fields.parent_problem_id).toBeUndefined();
    expect(normalized.fields.is_group).toBeUndefined();
    expect(normalized.fields.subject_id).toBeNull();
    expect(normalized.fields.student_id).toBe(DEFAULT_STUDENT_ID);
    const other: SynchronizedRecord = {
      ...RECORD,
      entityName: 'review_attempt',
      identifier: 'attempt-001',
    };
    expect(normalizeLegacyBackupRecords([other], 2)).toEqual([other]);
    expect(
      (other.fields as Record<string, unknown>).is_group,
    ).toBeUndefined();
  });

  test('schema 4 及以上的归档原样返回', () => {
    expect(normalizeLegacyBackupRecords([RECORD], 4)).toEqual([RECORD]);
  });

  test('已经带新字段的旧归档不覆盖已有值', () => {
    const withColumns: SynchronizedRecord = {
      ...RECORD,
      fields: {
        ...RECORD.fields,
        parent_problem_id: 'group-001',
        is_group: 0,
        subject_id: 'subject-custom',
        student_id: 'student-custom',
      },
    };
    expect(normalizeLegacyBackupRecords([withColumns], 2)).toEqual([
      withColumns,
    ]);
  });
});
