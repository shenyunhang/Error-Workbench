/**
 * 自动同步的触发策略（纯逻辑，不碰数据库、原生模块与 React）。
 *
 * 配对完成后有四类触发：打开 App、本机题库有变化、每天一次兜底、前台定时轮询。
 * 共同前提是「在配对时那个 WiFi 的局域网网段里」：用本机 IPv4 的 /24 网段
 * 做网络标识，不需要位置权限，也不需要新增原生模块。
 */
import type { LocalNetworkAddress } from './manualHost';

/** 前台兜底轮询：从原来的 10 秒降频到 1 分钟，用于捕捉对端上线等无本机写入的场景。 */
export const AUTOMATIC_SYNCHRONIZATION_POLL_INTERVAL_MILLISECONDS = 60_000;
export const DAILY_AUTOMATIC_SYNCHRONIZATION_INTERVAL_MILLISECONDS =
  24 * 60 * 60 * 1000;

export const LOCAL_AUTOMATIC_SYNCHRONIZATION_NETWORK_SETTING_KEY =
  'local_automatic_synchronization_network';
export const LOCAL_AUTOMATIC_SYNCHRONIZATION_LAST_SYNCED_AT_SETTING_KEY =
  'local_automatic_synchronization_last_synced_at';
export const LOCAL_AUTOMATIC_SYNCHRONIZATION_CURSOR_SETTING_KEY =
  'local_automatic_synchronization_cursor';

export type AutomaticSynchronizationTrigger =
  | 'startup'
  | 'data-changed'
  | 'daily'
  | 'poll';

export type AutomaticSynchronizationBlockReason =
  | 'inactive'
  | 'busy'
  | 'not-paired'
  | 'peer-not-discovered'
  | 'not-initiator'
  | 'network-mismatch'
  | 'no-local-changes'
  | 'daily-not-due'
  | null;

export interface AutomaticSynchronizationDecision {
  shouldRun: boolean;
  reason: AutomaticSynchronizationBlockReason;
  /** 距上次成功同步已满一天，供事件日志区分「兜底」与「每日到点」。 */
  isDailyDue: boolean;
}

/** IPv4 前三段即 /24 网段；回环、缺段、越界与非法地址都返回 null。 */
export function describeLanNetworkKey(address: string): string | null {
  const segments = address.trim().split('.');
  if (segments.length !== 4) {
    return null;
  }
  if (
    !segments.every(segment => {
      if (!/^\d{1,3}$/.test(segment)) {
        return false;
      }
      return Number(segment) <= 255;
    })
  ) {
    return null;
  }
  if (segments[0] === '0' || segments[0] === '127') {
    return null;
  }
  return segments.slice(0, 3).join('.');
}

/** listLanAddresses() 已按 WiFi 网卡优先排序，取第一个可用地址代表当前局域网。 */
export function resolveLanNetworkKey(
  addresses: readonly LocalNetworkAddress[],
): string | null {
  for (const entry of addresses) {
    const key = describeLanNetworkKey(entry.address);
    if (key !== null) {
      return key;
    }
  }
  return null;
}

export function isDailySynchronizationDue(
  lastSyncedAt: number | null,
  now: number,
): boolean {
  return (
    lastSyncedAt === null ||
    now - lastSyncedAt >= DAILY_AUTOMATIC_SYNCHRONIZATION_INTERVAL_MILLISECONDS
  );
}

export function describeAutomaticSynchronizationTrigger(
  trigger: AutomaticSynchronizationTrigger,
): string {
  switch (trigger) {
    case 'startup':
      return '打开 App 自动同步';
    case 'data-changed':
      return '题库变化自动同步';
    case 'daily':
      return '每日自动同步';
    case 'poll':
      return '定时兜底同步';
  }
}

export function describeAutomaticSynchronizationBlock(
  reason: AutomaticSynchronizationBlockReason,
): string {
  switch (reason) {
    case 'network-mismatch':
      return '当前 WiFi 与配对时不同，自动同步已暂停';
    case 'peer-not-discovered':
      return '尚未发现已配对设备';
    case 'not-paired':
      return '尚未完成配对';
    case 'not-initiator':
      return '由对端发起本轮同步';
    case 'no-local-changes':
      return '题库没有本机新写入';
    case 'daily-not-due':
      return '距上次同步未满一天';
    case 'inactive':
      return 'App 不在前台';
    case 'busy':
      return '已有同步正在进行';
    case null:
      return '';
  }
}

export function shouldRunAutomaticSynchronization(options: {
  trigger: AutomaticSynchronizationTrigger;
  isActive: boolean;
  isSynchronizing: boolean;
  hasPairedPeers: boolean;
  hasDiscoveredPeer: boolean;
  networkKeyMatches: boolean;
  isInitiator: boolean;
  lastSyncedAt: number | null;
  now: number;
  currentCursor: number;
  cursorAtLastSynchronization: number;
}): AutomaticSynchronizationDecision {
  const isDailyDue = isDailySynchronizationDue(
    options.lastSyncedAt,
    options.now,
  );
  const blocked = (reason: AutomaticSynchronizationBlockReason) => ({
    shouldRun: false,
    reason,
    isDailyDue,
  });

  if (!options.isActive) {
    return blocked('inactive');
  }
  if (options.isSynchronizing) {
    return blocked('busy');
  }
  if (!options.hasPairedPeers) {
    return blocked('not-paired');
  }
  if (!options.hasDiscoveredPeer) {
    return blocked('peer-not-discovered');
  }
  if (!options.isInitiator) {
    return blocked('not-initiator');
  }
  if (!options.networkKeyMatches) {
    return blocked('network-mismatch');
  }
  if (
    options.trigger === 'data-changed' &&
    options.currentCursor <= options.cursorAtLastSynchronization
  ) {
    return blocked('no-local-changes');
  }
  if (options.trigger === 'daily' && !isDailyDue) {
    return blocked('daily-not-due');
  }
  return { shouldRun: true, reason: null, isDailyDue };
}
