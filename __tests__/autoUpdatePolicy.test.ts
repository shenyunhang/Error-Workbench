import {
  AUTOMATIC_CHECK_RETRY_MILLISECONDS,
  DAILY_AUTOMATIC_CHECK_INTERVAL_MILLISECONDS,
  DEFAULT_AUTOMATIC_UPDATE_PREFERENCES,
  FOREGROUND_POLL_INTERVAL_MILLISECONDS,
  MINIMUM_AUTOMATIC_CHECK_INTERVAL_MILLISECONDS,
  isReleaseSkipped,
  normalizeNetworkConnectionType,
  parseBooleanSetting,
  parseNonNegativeIntegerSetting,
  shouldDownloadAutomatically,
  shouldRunAutomaticCheck,
  type AutomaticUpdatePreferences,
} from '../src/feature/update/autoUpdatePolicy';

const NOW = 1_800_000_000_000;

function preferences(
  patch: Partial<AutomaticUpdatePreferences> = {},
): AutomaticUpdatePreferences {
  return { ...DEFAULT_AUTOMATIC_UPDATE_PREFERENCES, ...patch };
}

describe('自动检查节流', () => {
  it('从未检查过时立即执行', () => {
    expect(shouldRunAutomaticCheck(preferences(), NOW)).toEqual({
      run: true,
      reason: 'first-run',
    });
  });

  it('关闭自动检查后不执行，但手动强制检查仍然执行', () => {
    const disabled = preferences({ automaticCheckEnabled: false });
    expect(shouldRunAutomaticCheck(disabled, NOW)).toEqual({
      run: false,
      reason: 'disabled',
    });
    expect(shouldRunAutomaticCheck(disabled, NOW, true)).toEqual({
      run: true,
      reason: 'forced',
    });
  });

  it('间隔未到时被节流并返回剩余时间', () => {
    const interval = DEFAULT_AUTOMATIC_UPDATE_PREFERENCES.checkIntervalMilliseconds;
    const state = preferences({ lastCheckedAt: NOW - interval + 5_000 });
    expect(shouldRunAutomaticCheck(state, NOW)).toEqual({
      run: false,
      reason: 'throttled',
      retryInMilliseconds: 5_000,
    });
  });

  it('间隔到达后执行', () => {
    const interval = DEFAULT_AUTOMATIC_UPDATE_PREFERENCES.checkIntervalMilliseconds;
    const state = preferences({ lastCheckedAt: NOW - interval });
    expect(shouldRunAutomaticCheck(state, NOW)).toEqual({
      run: true,
      reason: 'interval-elapsed',
    });
  });

  it('默认每天检查一次，前台每小时唤醒一次', () => {
    expect(DAILY_AUTOMATIC_CHECK_INTERVAL_MILLISECONDS).toBe(24 * 60 * 60 * 1000);
    expect(DEFAULT_AUTOMATIC_UPDATE_PREFERENCES.checkIntervalMilliseconds).toBe(
      DAILY_AUTOMATIC_CHECK_INTERVAL_MILLISECONDS,
    );
    expect(FOREGROUND_POLL_INTERVAL_MILLISECONDS).toBe(60 * 60 * 1000);
  });

  it('冷启动绕开成功后的每日间隔，但尊重自动检查开关', () => {
    const state = preferences({ lastCheckedAt: NOW - 5_000 });
    expect(shouldRunAutomaticCheck(state, NOW, false, true)).toEqual({
      run: true,
      reason: 'startup',
    });
    const disabled = preferences({
      lastCheckedAt: NOW - 5_000,
      automaticCheckEnabled: false,
    });
    expect(shouldRunAutomaticCheck(disabled, NOW, false, true)).toEqual({
      run: false,
      reason: 'disabled',
    });
  });

  it('冷启动不绕开失败后的 1 小时重试窗口', () => {
    const state = preferences({
      lastCheckedAt: NOW - 60_000,
      lastCheckFailed: true,
    });
    expect(shouldRunAutomaticCheck(state, NOW, false, true)).toEqual({
      run: false,
      reason: 'throttled',
      retryInMilliseconds: AUTOMATIC_CHECK_RETRY_MILLISECONDS - 60_000,
    });
  });

  it('上次失败时按 1 小时重试，而不是每日间隔', () => {
    const state = preferences({
      lastCheckedAt: NOW - AUTOMATIC_CHECK_RETRY_MILLISECONDS,
      lastCheckFailed: true,
    });
    expect(shouldRunAutomaticCheck(state, NOW)).toEqual({
      run: true,
      reason: 'interval-elapsed',
    });
  });

  it('用户把间隔配得过小也不能低于硬下限', () => {
    const state = preferences({
      lastCheckedAt: NOW - 60_000,
      checkIntervalMilliseconds: 1_000,
    });
    expect(shouldRunAutomaticCheck(state, NOW)).toEqual({
      run: false,
      reason: 'throttled',
      retryInMilliseconds:
        MINIMUM_AUTOMATIC_CHECK_INTERVAL_MILLISECONDS - 60_000,
    });
  });
});

describe('自动下载决策', () => {
  it('默认配置下 WiFi 允许自动下载', () => {
    expect(shouldDownloadAutomatically(preferences(), 'wifi')).toEqual({
      download: true,
      reason: 'ready',
    });
  });

  it('仅 WiFi 时蜂窝网络等待，离线明确拒绝', () => {
    expect(shouldDownloadAutomatically(preferences(), 'cellular')).toEqual({
      download: false,
      reason: 'waiting-for-wifi',
    });
    expect(shouldDownloadAutomatically(preferences(), 'none')).toEqual({
      download: false,
      reason: 'offline',
    });
  });

  it('关闭仅 WiFi 限制后蜂窝网络也下载', () => {
    const state = preferences({ downloadOnlyOnWifi: false });
    expect(shouldDownloadAutomatically(state, 'cellular')).toEqual({
      download: true,
      reason: 'ready',
    });
  });

  it('网络类型识别失败时放行，避免原生模块缺失导致停摆', () => {
    expect(shouldDownloadAutomatically(preferences(), 'unknown')).toEqual({
      download: true,
      reason: 'ready',
    });
  });

  it('关闭自动下载后一律等待用户操作', () => {
    const state = preferences({ automaticDownloadEnabled: false });
    expect(shouldDownloadAutomatically(state, 'wifi')).toEqual({
      download: false,
      reason: 'manual',
    });
  });
});

describe('跳过版本与设置解析', () => {
  it('只跳过指定的 versionCode，更高版本仍提醒', () => {
    const state = preferences({ skippedVersionCode: 6 });
    expect(isReleaseSkipped(state, 6)).toBe(true);
    expect(isReleaseSkipped(state, 7)).toBe(false);
    expect(isReleaseSkipped(preferences(), 6)).toBe(false);
  });

  it('网络类型只接受已知枚举值', () => {
    expect(normalizeNetworkConnectionType('wifi')).toBe('wifi');
    expect(normalizeNetworkConnectionType('VPN')).toBe('unknown');
    expect(normalizeNetworkConnectionType(null)).toBe('unknown');
    expect(normalizeNetworkConnectionType(42)).toBe('unknown');
  });

  it('损坏的设置值回落到默认值', () => {
    expect(parseBooleanSetting('maybe', true)).toBe(true);
    expect(parseBooleanSetting('false', true)).toBe(false);
    expect(parseNonNegativeIntegerSetting('abc', 12)).toBe(12);
    expect(parseNonNegativeIntegerSetting('-3', 12)).toBe(12);
    expect(parseNonNegativeIntegerSetting('42.8', 12)).toBe(42);
    expect(parseNonNegativeIntegerSetting(null, 12)).toBe(12);
  });
});
