import {
  MAXIMUM_DUE_SNAPSHOT_SIZE,
  buildDueSnapshot,
  formatReminderTime,
  parseReminderTime,
} from '../src/platform/reviewReminder';

describe('每日复习提醒', () => {
  test('时间补零格式化', () => {
    expect(formatReminderTime(7, 5)).toBe('07:05');
    expect(formatReminderTime(19, 30)).toBe('19:30');
  });

  test('解析半角与全角冒号，拒绝越界值', () => {
    expect(parseReminderTime('19:30')).toEqual({ hour: 19, minute: 30 });
    expect(parseReminderTime(' 7：05 ')).toEqual({ hour: 7, minute: 5 });
    expect(parseReminderTime('24:00')).toBeNull();
    expect(parseReminderTime('12:60')).toBeNull();
    expect(parseReminderTime('1930')).toBeNull();
  });

  test('快照升序、过滤无效值，同一时刻到期的多道题各算一条', () => {
    expect(buildDueSnapshot([300, 100, 100, Number.NaN, -1, 0, 200.7])).toEqual(
      [100, 100, 200, 300],
    );
  });

  test('超过上限时保留最早到期的部分', () => {
    const timestamps = Array.from(
      { length: MAXIMUM_DUE_SNAPSHOT_SIZE + 10 },
      (_, index) => (MAXIMUM_DUE_SNAPSHOT_SIZE + 10 - index) * 1000,
    );
    const snapshot = buildDueSnapshot(timestamps);
    expect(snapshot).toHaveLength(MAXIMUM_DUE_SNAPSHOT_SIZE);
    expect(snapshot[0]).toBe(1000);
    expect(snapshot[snapshot.length - 1]).toBe(
      MAXIMUM_DUE_SNAPSHOT_SIZE * 1000,
    );
  });
});
