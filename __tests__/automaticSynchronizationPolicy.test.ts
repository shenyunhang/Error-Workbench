import {
  AUTOMATIC_SYNCHRONIZATION_POLL_INTERVAL_MILLISECONDS,
  DAILY_AUTOMATIC_SYNCHRONIZATION_INTERVAL_MILLISECONDS,
  LOCAL_AUTOMATIC_SYNCHRONIZATION_CURSOR_SETTING_KEY,
  LOCAL_AUTOMATIC_SYNCHRONIZATION_LAST_SYNCED_AT_SETTING_KEY,
  LOCAL_AUTOMATIC_SYNCHRONIZATION_NETWORK_SETTING_KEY,
  describeAutomaticSynchronizationBlock,
  describeAutomaticSynchronizationTrigger,
  describeLanNetworkKey,
  isDailySynchronizationDue,
  resolveLanNetworkKey,
  shouldRunAutomaticSynchronization,
} from '../src/feature/synchronization/automaticSynchronizationPolicy';

const DAY = DAILY_AUTOMATIC_SYNCHRONIZATION_INTERVAL_MILLISECONDS;
const NOW = 1_800_000_000_000;

const READY = {
  trigger: 'startup' as const,
  isActive: true,
  isSynchronizing: false,
  hasPairedPeers: true,
  hasDiscoveredPeer: true,
  networkKeyMatches: true,
  isInitiator: true,
  lastSyncedAt: NOW - 60_000,
  now: NOW,
  currentCursor: 12,
  cursorAtLastSynchronization: 12,
};

describe('自动同步节奏与网段标识', () => {
  test('兜底轮询 1 分钟、每日间隔 24 小时', () => {
    expect(AUTOMATIC_SYNCHRONIZATION_POLL_INTERVAL_MILLISECONDS).toBe(60_000);
    expect(DAY).toBe(24 * 60 * 60 * 1000);
  });

  test('本机状态键都是 local_ 前缀，不参与局域网同步', () => {
    expect(LOCAL_AUTOMATIC_SYNCHRONIZATION_NETWORK_SETTING_KEY).toMatch(
      /^local_/,
    );
    expect(LOCAL_AUTOMATIC_SYNCHRONIZATION_LAST_SYNCED_AT_SETTING_KEY).toMatch(
      /^local_/,
    );
    expect(LOCAL_AUTOMATIC_SYNCHRONIZATION_CURSOR_SETTING_KEY).toMatch(
      /^local_/,
    );
  });

  test('IPv4 前三段作为 /24 网段', () => {
    expect(describeLanNetworkKey('192.168.1.31')).toBe('192.168.1');
    expect(describeLanNetworkKey(' 10.0.0.7 ')).toBe('10.0.0');
    expect(describeLanNetworkKey('127.0.0.1')).toBeNull();
    expect(describeLanNetworkKey('0.0.0.0')).toBeNull();
    expect(describeLanNetworkKey('192.168.1')).toBeNull();
    expect(describeLanNetworkKey('192.168.1.31.7')).toBeNull();
    expect(describeLanNetworkKey('192.168.256.1')).toBeNull();
    expect(describeLanNetworkKey('192.168.a.1')).toBeNull();
  });

  test('取第一个可用的局域网地址，跳过非法项', () => {
    expect(
      resolveLanNetworkKey([
        { interfaceName: 'wlan0', address: '192.168.1.31' },
        { interfaceName: 'eth0', address: '10.0.0.7' },
      ]),
    ).toBe('192.168.1');
    expect(
      resolveLanNetworkKey([
        { interfaceName: 'lo', address: '127.0.0.1' },
        { interfaceName: 'rmnet0', address: '10.0.0.7' },
      ]),
    ).toBe('10.0.0');
    expect(resolveLanNetworkKey([])).toBeNull();
  });

  test('满 24 小时才算每日到点', () => {
    expect(isDailySynchronizationDue(null, NOW)).toBe(true);
    expect(isDailySynchronizationDue(NOW - DAY, NOW)).toBe(true);
    expect(isDailySynchronizationDue(NOW - DAY + 1, NOW)).toBe(false);
    expect(isDailySynchronizationDue(NOW + DAY, NOW)).toBe(false);
  });

  test('触发与被挡原因都有中文文案', () => {
    expect(describeAutomaticSynchronizationTrigger('startup')).toBe(
      '打开 App 自动同步',
    );
    expect(describeAutomaticSynchronizationTrigger('data-changed')).toBe(
      '题库变化自动同步',
    );
    expect(describeAutomaticSynchronizationTrigger('daily')).toBe(
      '每日自动同步',
    );
    expect(describeAutomaticSynchronizationTrigger('poll')).toBe('定时兜底同步');
    expect(describeAutomaticSynchronizationBlock('network-mismatch')).toContain(
      '当前 WiFi 与配对时不同',
    );
    expect(describeAutomaticSynchronizationBlock(null)).toBe('');
  });
});

describe('自动同步触发判定', () => {
  test('打开 App 与兜底轮询在条件齐备时放行', () => {
    expect(shouldRunAutomaticSynchronization(READY).shouldRun).toBe(true);
    expect(
      shouldRunAutomaticSynchronization({ ...READY, trigger: 'poll' }).shouldRun,
    ).toBe(true);
  });

  test('前台、忙碌、配对、发现、发起方与网段逐项拦截', () => {
    const cases: Array<[Partial<typeof READY>, string]> = [
      [{ isActive: false }, 'inactive'],
      [{ isSynchronizing: true }, 'busy'],
      [{ hasPairedPeers: false }, 'not-paired'],
      [{ hasDiscoveredPeer: false }, 'peer-not-discovered'],
      [{ isInitiator: false }, 'not-initiator'],
      [{ networkKeyMatches: false }, 'network-mismatch'],
    ];
    for (const [override, reason] of cases) {
      const decision = shouldRunAutomaticSynchronization({
        ...READY,
        ...override,
      });
      expect(decision.shouldRun).toBe(false);
      expect(decision.reason).toBe(reason);
    }
  });

  test('题库变化只在同步游标前进后触发，避免同步写入自激', () => {
    expect(
      shouldRunAutomaticSynchronization({
        ...READY,
        trigger: 'data-changed',
        currentCursor: 12,
      }).reason,
    ).toBe('no-local-changes');
    expect(
      shouldRunAutomaticSynchronization({
        ...READY,
        trigger: 'data-changed',
        currentCursor: 13,
      }).shouldRun,
    ).toBe(true);
  });

  test('每日触发按上次成功同步时间判定并带出 isDailyDue', () => {
    const recent = shouldRunAutomaticSynchronization({
      ...READY,
      trigger: 'daily',
    });
    expect(recent.shouldRun).toBe(false);
    expect(recent.reason).toBe('daily-not-due');
    expect(recent.isDailyDue).toBe(false);

    const overdue = shouldRunAutomaticSynchronization({
      ...READY,
      trigger: 'daily',
      lastSyncedAt: NOW - DAY,
    });
    expect(overdue.shouldRun).toBe(true);
    expect(overdue.isDailyDue).toBe(true);

    // 其它触发在满一天时也会带出 isDailyDue，供日志说明。
    expect(
      shouldRunAutomaticSynchronization({
        ...READY,
        trigger: 'startup',
        lastSyncedAt: null,
      }).isDailyDue,
    ).toBe(true);
  });

  test('网段不匹配时连每日到点也不放行', () => {
    const decision = shouldRunAutomaticSynchronization({
      ...READY,
      trigger: 'daily',
      lastSyncedAt: null,
      networkKeyMatches: false,
    });
    expect(decision.shouldRun).toBe(false);
    expect(decision.reason).toBe('network-mismatch');
    expect(decision.isDailyDue).toBe(true);
  });
});

describe('静态接线', () => {
  const read = (path: string): string =>
    (require('fs').readFileSync(path, 'utf8') as string).replace(/\r\n/g, '\n');

  test('hook 接入四类触发、网段比对与游标记录', () => {
    const source = read('src/app/useRealtimeSynchronization.ts');
    expect(source).toContain('triggerAutomaticSynchronization');
    expect(source).toContain("'startup'");
    expect(source).toContain("'data-changed'");
    expect(source).toContain("'daily'");
    expect(source).toContain("'poll'");
    expect(source).toContain('resolveLanNetworkKey');
    expect(source).toContain('readAutomaticSynchronizationNetworkKey');
    expect(source).toContain('recordAutomaticSynchronizationSuccess');
    expect(source).toContain('clearAutomaticSynchronizationNetworkKey');
    expect(source).toContain('getCurrentSynchronizationCursor');
    expect(source).toContain('dataVersion: number');
    expect(source).toContain('onServicesChanged: discovered => {');
    expect(source).toContain('triggerAutomaticSynchronization(\'startup\')');
  });

  test('App 传入数据版本，同步页展示对应 WiFi', () => {
    expect(read('src/app/App.tsx')).toContain('dataVersion: refreshVersion');
    const screen = read('src/app/screens/SynchronizationScreen.tsx');
    expect(screen).toContain('对应 WiFi');
    expect(screen).toContain('automaticSynchronizationNetworkKey');
    expect(screen).toContain('打开 App / 题库变化 / 每日 · 1 分钟兜底');
    expect(screen).not.toContain('每 10 秒检查一次');
  });

  test('静态预览与文档同步新口径', () => {
    const preview = read('docs/ui-preview.html');
    expect(preview).toContain('对应 WiFi');
    expect(preview).toContain('1 分钟兜底检查');
    expect(preview).not.toContain('每 10 秒检查一次');
    expect(read('README.md')).toContain('automaticSynchronizationPolicy.ts');
    expect(read('README.md')).toContain('local_automatic_synchronization_network');
    expect(read('docs/architecture-design.md')).toContain(
      '**对应 WiFi 与本机状态**',
    );
    expect(read('docs/architecture-design.md')).not.toContain(
      'REALTIME_SYNCHRONIZATION_INTERVAL_MILLISECONDS = 10_000',
    );
  });
});
