import { getSetting, setSetting } from '../../data/database/repository';

/**
 * 云端整页识别的等待上限。推理型视觉模型在慢网络下可能需要更久，
 * 因此放在设置页让用户自己权衡，而不是写死一个所有人都嫌长的值。
 * local_ 前缀表示只保存在本机，不参与局域网同步。
 */
export const CAPTURE_TIMEOUT_SETTING_KEY = 'local_capture_timeout_seconds';
export const DEFAULT_CAPTURE_TIMEOUT_SECONDS = 60;
export const CAPTURE_TIMEOUT_SECONDS_OPTIONS: readonly number[] = [
  30, 60, 120, 180,
];

export function readCaptureTimeoutSeconds(): number {
  const raw = getSetting(CAPTURE_TIMEOUT_SETTING_KEY);
  if (raw === null) {
    return DEFAULT_CAPTURE_TIMEOUT_SECONDS;
  }
  const parsed = Number.parseInt(raw, 10);
  return CAPTURE_TIMEOUT_SECONDS_OPTIONS.includes(parsed)
    ? parsed
    : DEFAULT_CAPTURE_TIMEOUT_SECONDS;
}

export function saveCaptureTimeoutSeconds(seconds: number): void {
  const value = CAPTURE_TIMEOUT_SECONDS_OPTIONS.includes(seconds)
    ? seconds
    : DEFAULT_CAPTURE_TIMEOUT_SECONDS;
  setSetting(CAPTURE_TIMEOUT_SETTING_KEY, String(value));
}

export function readCaptureTimeoutMilliseconds(): number {
  return readCaptureTimeoutSeconds() * 1000;
}
