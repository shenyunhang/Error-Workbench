/**
 * 自动更新的纯策略层：只做判断，不依赖 React Native、SQLite 或网络，便于单测。
 * 真正的检查 / 下载 / 安装由 automaticUpdate.ts 的编排器注入。
 */
import { UPDATE_CHECK_MINIMUM_INTERVAL_MILLISECONDS } from './releaseClient';

export type NetworkConnectionType =
  | 'wifi'
  | 'cellular'
  | 'other'
  | 'none'
  | 'unknown';

/** 上次检查失败后 1 小时重试，成功则按用户配置的间隔（默认 12 小时）。 */
export const AUTOMATIC_CHECK_RETRY_MILLISECONDS = 60 * 60 * 1000;
/** 冷却间隔的硬下限，避免用户配置过小的值打满 GitHub 未认证 60 次/小时限流。 */
export const MINIMUM_AUTOMATIC_CHECK_INTERVAL_MILLISECONDS =
  30 * 60 * 1000;
export const DEFAULT_AUTOMATIC_CHECK_INTERVAL_MILLISECONDS =
  UPDATE_CHECK_MINIMUM_INTERVAL_MILLISECONDS;
/** 前台轮询间隔；是否真的发请求仍由 shouldRunAutomaticCheck 节流。 */
export const FOREGROUND_POLL_INTERVAL_MILLISECONDS = 5 * 60 * 1000;

export interface AutomaticUpdatePreferences {
  automaticCheckEnabled: boolean;
  automaticDownloadEnabled: boolean;
  downloadOnlyOnWifi: boolean;
  checkIntervalMilliseconds: number;
  /** 0 表示从未检查过。 */
  lastCheckedAt: number;
  lastCheckFailed: boolean;
  /** 0 表示没有跳过的版本。 */
  skippedVersionCode: number;
}

export const DEFAULT_AUTOMATIC_UPDATE_PREFERENCES: AutomaticUpdatePreferences = {
  automaticCheckEnabled: true,
  automaticDownloadEnabled: true,
  downloadOnlyOnWifi: true,
  checkIntervalMilliseconds: DEFAULT_AUTOMATIC_CHECK_INTERVAL_MILLISECONDS,
  lastCheckedAt: 0,
  lastCheckFailed: false,
  skippedVersionCode: 0,
};

export type AutomaticCheckDecision =
  | { run: false; reason: 'disabled' }
  | { run: false; reason: 'throttled'; retryInMilliseconds: number }
  | { run: true; reason: 'first-run' | 'interval-elapsed' | 'forced' };

/**
 * 用户手动点「检查更新」时传 forced=true，绕过开关与节流，但不绕过
 * GitHub API 的 ETag 条件请求（由 releaseClient 负责）。
 */
export function shouldRunAutomaticCheck(
  preferences: AutomaticUpdatePreferences,
  now: number,
  forced = false,
): AutomaticCheckDecision {
  if (forced) {
    return { run: true, reason: 'forced' };
  }
  if (!preferences.automaticCheckEnabled) {
    return { run: false, reason: 'disabled' };
  }
  if (preferences.lastCheckedAt <= 0) {
    return { run: true, reason: 'first-run' };
  }
  const interval = preferences.lastCheckFailed
    ? AUTOMATIC_CHECK_RETRY_MILLISECONDS
    : Math.max(
        preferences.checkIntervalMilliseconds,
        MINIMUM_AUTOMATIC_CHECK_INTERVAL_MILLISECONDS,
      );
  const elapsed = now - preferences.lastCheckedAt;
  if (elapsed < interval) {
    return {
      run: false,
      reason: 'throttled',
      retryInMilliseconds: interval - elapsed,
    };
  }
  return { run: true, reason: 'interval-elapsed' };
}

export type AutomaticDownloadDecision =
  | { download: true; reason: 'ready' }
  | { download: false; reason: 'manual' | 'offline' | 'waiting-for-wifi' };

/**
 * 「自动下载」只负责把更新包下到本机并校验，终点是设置页的待确认卡片；
 * 用户点「立即安装」之后才会唤起系统安装器。网络类型识别失败时按 unknown
 * 放行，避免原生模块缺失导致自动更新永久停摆。
 */
export function shouldDownloadAutomatically(
  preferences: AutomaticUpdatePreferences,
  networkType: NetworkConnectionType,
): AutomaticDownloadDecision {
  if (!preferences.automaticDownloadEnabled) {
    return { download: false, reason: 'manual' };
  }
  if (networkType === 'none') {
    return { download: false, reason: 'offline' };
  }
  if (
    preferences.downloadOnlyOnWifi &&
    networkType !== 'wifi' &&
    networkType !== 'unknown'
  ) {
    return { download: false, reason: 'waiting-for-wifi' };
  }
  return { download: true, reason: 'ready' };
}

export function isReleaseSkipped(
  preferences: AutomaticUpdatePreferences,
  versionCode: number,
): boolean {
  return (
    preferences.skippedVersionCode > 0 &&
    preferences.skippedVersionCode === versionCode
  );
}

export function normalizeNetworkConnectionType(
  value: unknown,
): NetworkConnectionType {
  const allowed: NetworkConnectionType[] = [
    'wifi',
    'cellular',
    'other',
    'none',
    'unknown',
  ];
  return typeof value === 'string' &&
    (allowed as string[]).includes(value)
    ? (value as NetworkConnectionType)
    : 'unknown';
}

export function parseBooleanSetting(
  value: string | null,
  fallback: boolean,
): boolean {
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  return fallback;
}

export function parseNonNegativeIntegerSetting(
  value: string | null,
  fallback: number,
): number {
  if (value === null) {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}
