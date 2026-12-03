/**
 * 自动更新配置的持久化。所有键都以 `local_` 开头，repository 的
 * isLocalOnlySetting 会把它们排除在局域网同步之外：自动更新策略、
 * 上次检查时间和「跳过此版本」都是本机状态，不应覆盖另一台设备的选择。
 */
import { getSetting, setSetting } from '../../data/database/repository';
import {
  DEFAULT_AUTOMATIC_UPDATE_PREFERENCES,
  MINIMUM_AUTOMATIC_CHECK_INTERVAL_MILLISECONDS,
  parseBooleanSetting,
  parseNonNegativeIntegerSetting,
  type AutomaticUpdatePreferences,
} from './autoUpdatePolicy';

const SETTING_KEYS = {
  automaticCheckEnabled: 'local_automatic_check_enabled',
  automaticDownloadEnabled: 'local_automatic_download_enabled',
  downloadOnlyOnWifi: 'local_automatic_download_wifi_only',
  checkIntervalMilliseconds: 'local_automatic_check_interval_ms',
  lastCheckedAt: 'local_automatic_last_checked_at',
  lastCheckFailed: 'local_automatic_last_check_failed',
  skippedVersionCode: 'local_automatic_skipped_version_code',
} as const;

type UserFacingPreferences = Pick<
  AutomaticUpdatePreferences,
  | 'automaticCheckEnabled'
  | 'automaticDownloadEnabled'
  | 'downloadOnlyOnWifi'
  | 'checkIntervalMilliseconds'
>;

export function readAutomaticUpdatePreferences(): AutomaticUpdatePreferences {
  const defaults = DEFAULT_AUTOMATIC_UPDATE_PREFERENCES;
  const configuredInterval = parseNonNegativeIntegerSetting(
    getSetting(SETTING_KEYS.checkIntervalMilliseconds),
    defaults.checkIntervalMilliseconds,
  );
  return {
    automaticCheckEnabled: parseBooleanSetting(
      getSetting(SETTING_KEYS.automaticCheckEnabled),
      defaults.automaticCheckEnabled,
    ),
    automaticDownloadEnabled: parseBooleanSetting(
      getSetting(SETTING_KEYS.automaticDownloadEnabled),
      defaults.automaticDownloadEnabled,
    ),
    downloadOnlyOnWifi: parseBooleanSetting(
      getSetting(SETTING_KEYS.downloadOnlyOnWifi),
      defaults.downloadOnlyOnWifi,
    ),
    checkIntervalMilliseconds: Math.max(
      configuredInterval,
      MINIMUM_AUTOMATIC_CHECK_INTERVAL_MILLISECONDS,
    ),
    lastCheckedAt: parseNonNegativeIntegerSetting(
      getSetting(SETTING_KEYS.lastCheckedAt),
      defaults.lastCheckedAt,
    ),
    lastCheckFailed: parseBooleanSetting(
      getSetting(SETTING_KEYS.lastCheckFailed),
      defaults.lastCheckFailed,
    ),
    skippedVersionCode: parseNonNegativeIntegerSetting(
      getSetting(SETTING_KEYS.skippedVersionCode),
      defaults.skippedVersionCode,
    ),
  };
}

/** 只写传入的字段，其余字段原样保留并返回完整配置。 */
export function saveAutomaticUpdatePreferences(
  patch: Partial<UserFacingPreferences>,
): AutomaticUpdatePreferences {
  const current = readAutomaticUpdatePreferences();
  const next: AutomaticUpdatePreferences = { ...current, ...patch };
  setSetting(
    SETTING_KEYS.automaticCheckEnabled,
    String(next.automaticCheckEnabled),
  );
  setSetting(
    SETTING_KEYS.automaticDownloadEnabled,
    String(next.automaticDownloadEnabled),
  );
  setSetting(
    SETTING_KEYS.downloadOnlyOnWifi,
    String(next.downloadOnlyOnWifi),
  );
  setSetting(
    SETTING_KEYS.checkIntervalMilliseconds,
    String(next.checkIntervalMilliseconds),
  );
  return next;
}

/**
 * 编排器每次检查后只回写时间戳与失败标记。不回写开关字段：
 * 下载可能持续数分钟，期间用户在设置页改了开关，整份写回会覆盖掉新值。
 */
export function writeAutomaticUpdateCheckState(checkState: Pick<
  AutomaticUpdatePreferences,
  'lastCheckedAt' | 'lastCheckFailed'
>): void {
  setSetting(SETTING_KEYS.lastCheckedAt, String(checkState.lastCheckedAt));
  setSetting(
    SETTING_KEYS.lastCheckFailed,
    String(checkState.lastCheckFailed),
  );
}

export function skipAutomaticReleaseVersion(versionCode: number): void {
  setSetting(SETTING_KEYS.skippedVersionCode, String(versionCode));
}

export function clearSkippedAutomaticReleaseVersion(): void {
  setSetting(SETTING_KEYS.skippedVersionCode, '0');
}

export function describeLastAutomaticCheck(
  preferences: AutomaticUpdatePreferences,
): string {
  if (preferences.lastCheckedAt <= 0) {
    return '从未';
  }
  return new Date(preferences.lastCheckedAt).toLocaleString();
}
