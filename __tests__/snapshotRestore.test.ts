import {
  buildSnapshotFileName,
  parseSnapshotFileName,
  planSnapshotRestore,
  selectExpiredSnapshots,
  shouldTakeSnapshot,
} from '../src/feature/backup/snapshotRestore';
import { resolveConflict } from '../src/feature/synchronization/merge';
import type { SynchronizedRecord } from '../src/feature/synchronization/protocol';

function makeRecord(
  overrides: Partial<SynchronizedRecord> = {},
): SynchronizedRecord {
  return {
    entityName: 'problem',
    identifier: 'problem-1',
    fields: { id: 'problem-1', stem_text: '原题' },
    updatedAt: 1000,
    modifiedByDeviceId: 'device-peer',
    version: 1,
    deletedAt: null,
    ...overrides,
  };
}

const NOW = 5000;
const LOCAL = 'device-local';

describe('planSnapshotRestore', () => {
  it('内容相同的记录不重写', () => {
    const record = makeRecord();
    const plan = planSnapshotRestore([record], [record], NOW, LOCAL);
    expect(plan.records).toEqual([]);
    expect(plan.restoredCount).toBe(0);
    expect(plan.tombstonedCount).toBe(0);
  });

  it('被同步改掉的记录恢复为快照内容，并带上新时间戳与版本号', () => {
    const snapshot = makeRecord();
    const current = makeRecord({
      fields: { id: 'problem-1', stem_text: '被对端覆盖' },
      updatedAt: 4000,
      version: 3,
    });
    const plan = planSnapshotRestore([current], [snapshot], NOW, LOCAL);
    expect(plan.restoredCount).toBe(1);
    expect(plan.records).toEqual([
      {
        ...snapshot,
        updatedAt: NOW,
        modifiedByDeviceId: LOCAL,
        version: 4,
        deletedAt: null,
      },
    ]);
  });

  it('本机时间早于现值时，新时间戳仍严格晚于现值', () => {
    const current = makeRecord({
      fields: { id: 'problem-1', stem_text: '新值' },
      updatedAt: 9000,
    });
    const plan = planSnapshotRestore([current], [makeRecord()], NOW, LOCAL);
    expect(plan.records[0].updatedAt).toBe(9001);
  });

  it('回滚结果在 LWW 合并中胜过本机现值', () => {
    const current = makeRecord({
      fields: { id: 'problem-1', stem_text: '被对端覆盖' },
      updatedAt: NOW,
      modifiedByDeviceId: 'device-zzz',
    });
    const plan = planSnapshotRestore([current], [makeRecord()], NOW, LOCAL);
    const merged = resolveConflict(current, plan.records[0]);
    expect(merged.fields.stem_text).toBe('原题');
  });

  it('被同步删除的记录恢复为未删除', () => {
    const current = makeRecord({ deletedAt: 3000, updatedAt: 3000 });
    const plan = planSnapshotRestore([current], [makeRecord()], NOW, LOCAL);
    expect(plan.restoredCount).toBe(1);
    expect(plan.records[0].deletedAt).toBeNull();
  });

  it('快照里已删除、本机又出现的记录重新删除', () => {
    const snapshot = makeRecord({ deletedAt: 900 });
    const plan = planSnapshotRestore([makeRecord()], [snapshot], NOW, LOCAL);
    expect(plan.records[0].deletedAt).toBe(NOW);
  });

  it('快照之后新增的记录写墓碑；已删除的不再重复写', () => {
    const added = makeRecord({ identifier: 'problem-2', fields: { id: 'problem-2' } });
    const alreadyDeleted = makeRecord({
      identifier: 'problem-3',
      fields: { id: 'problem-3' },
      deletedAt: 2000,
    });
    const plan = planSnapshotRestore([added, alreadyDeleted], [], NOW, LOCAL);
    expect(plan.tombstonedCount).toBe(1);
    expect(plan.records).toEqual([
      {
        ...added,
        updatedAt: NOW,
        modifiedByDeviceId: LOCAL,
        version: 2,
        deletedAt: NOW,
      },
    ]);
  });

  it('追加型实体只补缺失的，不删除快照之后新增的历史', () => {
    const kept = makeRecord({
      entityName: 'review_attempt',
      identifier: 'attempt-1',
      fields: { id: 'attempt-1' },
    });
    const missing = makeRecord({
      entityName: 'review_attempt',
      identifier: 'attempt-2',
      fields: { id: 'attempt-2' },
    });
    const newer = makeRecord({
      entityName: 'review_attempt',
      identifier: 'attempt-3',
      fields: { id: 'attempt-3' },
    });
    const plan = planSnapshotRestore([kept, newer], [kept, missing], NOW, LOCAL);
    expect(plan.records).toEqual([missing]);
    expect(plan.restoredCount).toBe(1);
    expect(plan.tombstonedCount).toBe(0);
  });

  it('本机专属设置两侧都跳过', () => {
    const localSetting = (value: string) =>
      makeRecord({
        entityName: 'app_setting',
        identifier: 'local_device_identifier',
        fields: { key: 'local_device_identifier', value },
      });
    const plan = planSnapshotRestore(
      [localSetting('current')],
      [localSetting('old')],
      NOW,
      LOCAL,
    );
    expect(plan.records).toEqual([]);
  });

  it('普通设置照常回滚', () => {
    const setting = (value: string) =>
      makeRecord({
        entityName: 'app_setting',
        identifier: 'theme',
        fields: { key: 'theme', value },
      });
    const plan = planSnapshotRestore([setting('dark')], [setting('light')], NOW, LOCAL);
    expect(plan.records).toHaveLength(1);
    expect(plan.records[0].fields.value).toBe('light');
  });
});

describe('snapshot file names', () => {
  it('时间戳与标签可往返解析', () => {
    const name = buildSnapshotFileName(1700000000000, '小明的平板');
    expect(parseSnapshotFileName(name)).toEqual({
      takenAt: 1700000000000,
      label: '小明的平板',
    });
  });

  it('标签中的路径分隔符、空白和点替换为下划线', () => {
    const name = buildSnapshotFileName(1, '../a b/c');
    expect(name).not.toContain('/');
    expect(name).toBe('snapshot-0000000000001-_a_b_c.ewbsnapshot');
  });

  it('空标签不带连字符', () => {
    const name = buildSnapshotFileName(1, '  ');
    expect(name).toBe('snapshot-0000000000001.ewbsnapshot');
    expect(parseSnapshotFileName(name)).toEqual({ takenAt: 1, label: '' });
  });

  it('其他文件名解析为 null', () => {
    expect(parseSnapshotFileName('backup.ewbbackup')).toBeNull();
    expect(parseSnapshotFileName('snapshot-123.ewbsnapshot')).toBeNull();
  });

  it('保留最近 N 份，返回更早的文件', () => {
    const names = [3, 1, 4, 2].map(stamp => buildSnapshotFileName(stamp, ''));
    expect(selectExpiredSnapshots(names, 2)).toEqual([
      buildSnapshotFileName(2, ''),
      buildSnapshotFileName(1, ''),
    ]);
    expect(selectExpiredSnapshots(names, 10)).toEqual([]);
  });
});

describe('shouldTakeSnapshot', () => {
  const base = {
    lastSnapshotAt: 1000,
    lastSnapshotCursor: 10,
    currentCursor: 11,
    now: 1000 + 300000,
    minimumIntervalMilliseconds: 300000,
  };

  it('从未拍过时必拍', () => {
    expect(shouldTakeSnapshot({ ...base, lastSnapshotAt: null })).toBe(true);
    expect(shouldTakeSnapshot({ ...base, lastSnapshotCursor: null })).toBe(true);
  });

  it('数据没变时跳过', () => {
    expect(shouldTakeSnapshot({ ...base, currentCursor: 10 })).toBe(false);
  });

  it('未到最小间隔时跳过，到了就拍', () => {
    expect(shouldTakeSnapshot({ ...base, now: base.now - 1 })).toBe(false);
    expect(shouldTakeSnapshot(base)).toBe(true);
  });

  it('系统时间被往回调时照拍', () => {
    expect(shouldTakeSnapshot({ ...base, now: 500 })).toBe(true);
  });
});
