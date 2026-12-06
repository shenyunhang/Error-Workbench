import { getSetting, setSetting } from '../../data/database/repository';
import { getInstalledVersionCode } from '../../platform/androidInstaller';
import { getSupportedDeviceAbis } from '../../platform/systemDownloadManager';
import {
  pruneStaleUpdateApks,
  verifyDownloadedApkAndInstall,
  type DownloadedUpdate,
  type UpdateInstallationResult,
  type UpdateProgress,
} from './androidUpdater';
import {
  discardPendingBackgroundDownload,
  downloadUpdateInBackground,
  readPendingBackgroundDownload,
} from './backgroundApkDownload';
import { readAutomaticUpdatePreferences } from './automaticUpdateStorage';
import { readPendingUpdateConfirmation } from './pendingUpdateConfirmation';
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

/**
 * 同一版本会发布多个架构的安装包，检查更新时把本机 ABI 一起带上，
 * 让 releaseClient 挑出能装的那个；取不到 ABI 时回落到元数据的顶层包。
 */
export async function checkForApplicationUpdate(): Promise<ReleaseCheckResult> {
  const configuration = await readReleaseCheckConfiguration();
  const supportedAbis = await getSupportedDeviceAbis();
  const result = await checkLatestRelease({ ...configuration, supportedAbis });
  if (result.status !== 'check-failed' && result.etag !== null) {
    setSetting('release_etag', result.etag);
  }
  return result;
}

/**
 * 自动与手动下载都走系统下载器：交给 DownloadManager 后可以退出 App，
 * 回来时从挂起状态恢复、校验并停在「待确认」，不会自动唤起安装器。
 * 原生模块缺失时内部回退 RNFS 前台下载。
 */
export async function downloadApplicationUpdate(
  release: ReleaseInformation,
  onProgress?: (progress: UpdateProgress) => void,
): Promise<UpdateInstallationResult> {
  const wifiOnly = readAutomaticUpdatePreferences().downloadOnlyOnWifi;
  return downloadUpdateInBackground(release, { wifiOnly, onProgress });
}

/**
 * 用户点「立即安装」之后的唯一安装入口：重新校验 SHA-256、检查安装权限、
 * 唤起系统安装器。下载完成或回前台恢复都不会调用它。
 */
export async function installDownloadedApplicationUpdate(
  downloadedUpdate: DownloadedUpdate,
): Promise<UpdateInstallationResult> {
  return verifyDownloadedApkAndInstall(
    downloadedUpdate.apkPath,
    downloadedUpdate.release.sha256,
  );
}

function lastPathSegment(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/**
 * 本机存着的这个待更新版本还值不值得继续处理。
 *
 * 挂起的下载和待确认的安装包都记在本机，App 升级或用户跳过版本之后它们不会
 * 自动消失：旧记录指向的版本可能已经不比当前版本新了，接着下完或照常提醒，
 * 最后只会得到一张装不上的降级确认卡。
 */
export function isStoredUpdateObsolete(params: {
  releaseVersionCode: number;
  installedVersionCode: number;
  skippedVersionCode: number;
}): boolean {
  return (
    params.releaseVersionCode <= params.installedVersionCode ||
    params.releaseVersionCode <= params.skippedVersionCode
  );
}

/** 用本机当前的已装版本与跳过记录做一次判断。 */
export function isStoredUpdateObsoleteNow(releaseVersionCode: number): boolean {
  return isStoredUpdateObsolete({
    releaseVersionCode,
    installedVersionCode: Number(getSetting('current_version_code') ?? '1'),
    skippedVersionCode: readAutomaticUpdatePreferences().skippedVersionCode,
  });
}

/**
 * 冷启动时作废已经没有意义的挂起下载，返回是否作废过。
 * 排在目录清理之前：那个文件这时才算没用，清理才好把它一并带走。
 */
export async function discardObsoletePendingDownload(): Promise<boolean> {
  const pending = readPendingBackgroundDownload();
  if (pending === null) {
    return false;
  }
  if (!isStoredUpdateObsoleteNow(pending.release.versionCode)) {
    return false;
  }
  await discardPendingBackgroundDownload(pending);
  return true;
}

/**
 * 冷启动时清掉 update/ 目录里用不上的安装包，返回释放的字节数。
 *
 * 保留的只有两类：等用户确认安装的那个包，以及在途下载正在写的那个文件。
 * 其余都是历史遗留——装完的旧版本包、换版本后作废的下载、v0.8.8 及更早
 * 自写分片续传留下的 .chunk.apk 与 .part.apk——留着只会一直占外部存储，
 * 真机上实测堆到过 494 MiB。
 */
export async function pruneStaleUpdateDownloads(): Promise<number> {
  const fileNamesToKeep: string[] = [];

  const confirmation = readPendingUpdateConfirmation();
  if (confirmation !== null) {
    fileNamesToKeep.push(lastPathSegment(confirmation.apkPath));
  }

  const pendingDownload = readPendingBackgroundDownload();
  if (pendingDownload !== null) {
    fileNamesToKeep.push(lastPathSegment(pendingDownload.destinationSubPath));
  }

  return pruneStaleUpdateApks(fileNamesToKeep);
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
