/**
 * 「已下载完成、等待用户确认安装」这一状态的持久化。
 *
 * 之前它只存在 React 的 useState 里，App 一退出就消失：包明明躺在磁盘上，
 * 用户却要等下一次 12 小时节流窗口过去、重新检查一遍才会再被提醒。
 * 落到 app_setting 之后，每次冷启动都能直接把确认卡恢复出来。
 *
 * 键名以 `local_` 开头，repository 的 isLocalOnlySetting 会把它排除在局域网
 * 同步之外：另一台设备上并没有这个 APK 文件，同步过去只会提示一个装不了的包。
 */
import { getSetting, setSetting } from '../../data/database/repository';
import type { DownloadedUpdate } from './androidUpdater';
import { normalizeReleaseInformation } from './backgroundDownloadState';

export const PENDING_UPDATE_CONFIRMATION_SETTING_KEY =
  'local_pending_update_confirmation';

export function serializePendingUpdateConfirmation(
  confirmation: DownloadedUpdate,
): string {
  return JSON.stringify(confirmation);
}

/** 坏 JSON、缺字段的旧状态一律当作没有待确认的更新包。 */
export function parsePendingUpdateConfirmation(
  value: string | null | undefined,
): DownloadedUpdate | null {
  if (value === null || value === undefined || value.trim().length === 0) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object') {
    return null;
  }
  const candidate = parsed as Record<string, unknown>;
  const release = normalizeReleaseInformation(candidate.release);
  if (
    typeof candidate.apkPath !== 'string' ||
    candidate.apkPath.length === 0 ||
    candidate.apkPath.includes('..') ||
    release === null
  ) {
    return null;
  }
  return { apkPath: candidate.apkPath, release };
}

export function readPendingUpdateConfirmation(): DownloadedUpdate | null {
  return parsePendingUpdateConfirmation(
    getSetting(PENDING_UPDATE_CONFIRMATION_SETTING_KEY),
  );
}

export function writePendingUpdateConfirmation(
  confirmation: DownloadedUpdate | null,
): void {
  setSetting(
    PENDING_UPDATE_CONFIRMATION_SETTING_KEY,
    confirmation === null
      ? ''
      : serializePendingUpdateConfirmation(confirmation),
  );
}
