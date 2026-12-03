import {
  compareByLastWriteWins,
  isAppendOnly,
  mergeIncomingRecords,
  resolveConflict,
} from '../src/feature/synchronization/merge';
import type { SynchronizedRecord } from '../src/feature/synchronization/protocol';

function buildRecord(
  overrides: Partial<SynchronizedRecord> = {},
): SynchronizedRecord {
  return {
    entityName: 'problem',
    identifier: 'problem-1',
    fields: { stem_text: '原题' },
    updatedAt: 1000,
    modifiedByDeviceId: 'device-alpha',
    version: 1,
    deletedAt: null,
    ...overrides,
  };
}

describe('字段级 LWW', () => {
  test('较新的写入胜出', () => {
    const existing = buildRecord({ updatedAt: 1000 });
    const incoming = buildRecord({ updatedAt: 2000, fields: { stem_text: '改后' } });

    expect(compareByLastWriteWins(existing, incoming)).toBeLessThan(0);
    expect(resolveConflict(existing, incoming).fields.stem_text).toBe('改后');
    expect(resolveConflict(incoming, existing).fields.stem_text).toBe('改后');
  });

  test('时钟相同时用设备标识打破平局', () => {
    const existing = buildRecord({ modifiedByDeviceId: 'device-alpha' });
    const incoming = buildRecord({ modifiedByDeviceId: 'device-beta' });

    expect(compareByLastWriteWins(existing, incoming)).toBeLessThan(0);
    expect(compareByLastWriteWins(incoming, existing)).toBeGreaterThan(0);
    expect(resolveConflict(existing, incoming).modifiedByDeviceId).toBe('device-beta');
  });

  test('本地记录不存在时直接接纳远端记录', () => {
    const incoming = buildRecord();
    expect(resolveConflict(undefined, incoming)).toBe(incoming);
  });

  test('追加型实体同标识只保留首次记录', () => {
    expect(isAppendOnly('review_attempt')).toBe(true);
    expect(isAppendOnly('problem')).toBe(false);

    const existing = buildRecord({ entityName: 'review_attempt' });
    const incoming = buildRecord({
      entityName: 'review_attempt',
      updatedAt: 9000,
      fields: { is_correct: 1 },
    });

    const merged = mergeIncomingRecords([existing], [incoming]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toBe(existing);
  });

  test('同一批次按实体与标识收敛并按 LWW 取值', () => {
    const older = buildRecord({ identifier: 'problem-9', updatedAt: 1000 });
    const newer = buildRecord({
      identifier: 'problem-9',
      updatedAt: 3000,
      fields: { stem_text: '最终版本' },
    });
    const other = buildRecord({ identifier: 'problem-10' });

    const merged = mergeIncomingRecords([older], [newer, other]);
    expect(merged).toHaveLength(2);
    expect(merged.find(record => record.identifier === 'problem-9')?.fields.stem_text).toBe('最终版本');
    expect(merged.find(record => record.identifier === 'problem-10')).toBeDefined();
  });
});
