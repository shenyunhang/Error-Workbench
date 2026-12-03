import { getSetting, setSetting } from '../../data/database/repository';
import { getInstalledVersionCode } from '../../platform/androidInstaller';
import { downloadAndInstall, type UpdateInstallationResult, type UpdateProgress } from './androidUpdater';
import {
  checkLatestRelease,
  type ReleaseCheckResult,
  type ReleaseInformation,
} from './releaseClient';
import { readReleaseCheckConfiguration } from '../settings/providerSettings';

/** 首次启动时把真实 versionCode 从原生模块读回本地，避免永远按 1 比较。 */
export async function refreshInstalledVersionCode(): Promise<number> {
  try {
    const versionCode = await getInstalledVersionCode();
    if (versionCode > 0) {
      setSetting('current_version_code', String(versionCode));
      return versionCode;
    }
  } catch {
    // 非 Android 或模块未注册时沿用已保存值。
  }
  return Number(getSetting('current_version_code') ?? '1');
}

export async function checkForApplicationUpdate(): Promise<ReleaseCheckResult> {
  const configuration = await readReleaseCheckConfiguration();
  const result = await checkLatestRelease(configuration);
  if (result.status !== 'check-failed' && result.etag !== null) {
    setSetting('release_etag', result.etag);
  }
  return result;
}

export async function installApplicationUpdate(
  release: ReleaseInformation,
  onProgress?: (progress: UpdateProgress) => void,
): Promise<UpdateInstallationResult> {
  return downloadAndInstall(release, onProgress);
}

export function describeReleaseCheckResult(
  result: ReleaseCheckResult | null,
): string {
  if (result === null) {
    return '未检查';
  }
  if (result.status === 'up-to-date') {
    return '当前已是最新版';
  }
  if (result.status === 'update-available') {
    return `发现 ${result.release.versionName}（${result.release.tagName}）`;
  }
  return result.message;
}
