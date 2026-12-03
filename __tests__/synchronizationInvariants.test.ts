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
});
