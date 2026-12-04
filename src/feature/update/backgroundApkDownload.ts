import RNFS from 'react-native-fs';
import { getSetting, setSetting } from '../../data/database/repository';
import {
  enqueueSystemDownload,
  isSystemDownloadManagerAvailable,
  querySystemDownload,
  removeSystemDownload,
  type SystemDownloadStatus,
} from '../../platform/systemDownloadManager';
import {
  downloadUpdateInForeground,
  hasVerifiedInstallableUpdateApk,
  INSTALLABLE_UPDATE_APK_PATH,
  UPDATE_DIRECTORY,
  verifyDownloadedApk,
  type UpdateInstallationResult,
  type UpdateProgress,
} from './androidUpdater';
import {
  BACKGROUND_DOWNLOAD_MAXIMUM_RETRIES,
  BACKGROUND_DOWNLOAD_MAXIMUM_WAIT_MILLISECONDS,
  BACKGROUND_DOWNLOAD_POLL_INTERVAL_MILLISECONDS,
  BACKGROUND_DOWNLOAD_SETTING_KEY,
  buildDestinationSubPath,
  describeBackgroundDownloadFailure,
  isBackgroundDownloadActive,
  parsePendingBackgroundDownload,
  serializePendingBackgroundDownload,
  shouldReusePendingDownload,
  type PendingBackgroundDownload,
} from './backgroundDownloadState';
import type { ReleaseInformation } from './releaseClient';

export interface BackgroundDownloadOptions {
  wifiOnly: boolean;
  onProgress?: (progress: UpdateProgress) => void;
}

export function readPendingBackgroundDownload(): PendingBackgroundDownload | null {
  return parsePendingBackgroundDownload(
    getSetting(BACKGROUND_DOWNLOAD_SETTING_KEY),
  );
}

function writePendingBackgroundDownload(
  pending: PendingBackgroundDownload | null,
): void {
  setSetting(
    BACKGROUND_DOWNLOAD_SETTING_KEY,
    pending === null ? '' : serializePendingBackgroundDownload(pending),
  );
}

function delay(milliseconds: number): Promise<void> {
  return new Promise(resolve => {
    setTimeout(resolve, milliseconds);
  });
}

function reportProgress(
  status: SystemDownloadStatus,
  onProgress?: (progress: UpdateProgress) => void,
): void {
  onProgress?.({
    bytesWritten: status.bytesWritten,
    totalBytes: status.totalBytes,
  });
}

function pathFromDestinationSubPath(destinationSubPath: string): string {
  return `${RNFS.ExternalDirectoryPath}/${destinationSubPath}`;
}

/**
 * DownloadManager.remove() 会删掉它自己写入的文件，而且文件清理由系统服务异步完成。
 * 因此成功后先把 APK 挪到系统下载器不再管理的安装路径，再移除下载记录。
 * 搬迁失败时返回 false，调用方会跳过 remove() 并直接校验原路径下的包，避免把包装没了。
 */
async function relocateApkForInstallation(
  downloadedApkPath: string,
): Promise<boolean> {
  await RNFS.unlink(INSTALLABLE_UPDATE_APK_PATH).catch(() => undefined);
  try {
    await RNFS.moveFile(downloadedApkPath, INSTALLABLE_UPDATE_APK_PATH);
    return true;
  } catch {
    return false;
  }
}

/**
 * 发现新版后把下载交给系统 DownloadManager，只下载、不安装。
 * - 同一版本已有挂起任务时直接附着，不重复入队；
 * - 下载期间可以退出 App，回来后从挂起状态恢复、继续轮询；
 * - 完成后先把包挪出系统下载器管理的路径（remove() 会删文件），
 *   再移除系统下载记录，重新校验 SHA-256，最后返回待用户确认的包；
 * - 已校验的安装包会被复用，权限引导或重试不需要重新下载；
 * - 原生模块缺失或入队失败时退回原来的 RNFS 前台下载；
 * - 任何成功分支都不调用 installApk：安装只发生在用户点「立即安装」之后。
 */
export async function downloadUpdateInBackground(
  release: ReleaseInformation,
  options: BackgroundDownloadOptions,
): Promise<UpdateInstallationResult> {
  // 上一次已下完并校验通过（例如用户去开启「安装未知应用」后回来），直接复用，
  // 但依旧要重新走一遍确认，不能因为包在磁盘上就自动装。
  if (await hasVerifiedInstallableUpdateApk(release.sha256)) {
    const stale = readPendingBackgroundDownload();
    if (stale !== null) {
      await removeSystemDownload(stale.downloadId);
      writePendingBackgroundDownload(null);
    }
    return {
      status: 'ready-to-install',
      downloadedUpdate: {
        apkPath: INSTALLABLE_UPDATE_APK_PATH,
        release,
      },
    };
  }

  if (!isSystemDownloadManagerAvailable()) {
    return downloadUpdateInForeground(release, options.onProgress);
  }

  const destinationSubPath = buildDestinationSubPath(release.apkDownloadUrl);
  const apkPath = pathFromDestinationSubPath(destinationSubPath);
  let pending = readPendingBackgroundDownload();

  const ensureDownloadId = async (): Promise<number | null> => {
    if (pending !== null && shouldReusePendingDownload(pending, release)) {
      return pending.downloadId;
    }
    if (pending !== null) {
      // 版本换了：旧任务与旧的那个版本包都不再需要。
      await removeSystemDownload(pending.downloadId);
      writePendingBackgroundDownload(null);
      await RNFS.unlink(pathFromDestinationSubPath(pending.destinationSubPath))
        .catch(() => undefined);
      pending = null;
    }
    try {
      // 目标文件若还在，系统下载器可能拒绝覆盖；入队前一律清掉。
      await RNFS.unlink(apkPath).catch(() => undefined);
      await RNFS.mkdir(UPDATE_DIRECTORY);
      const downloadId = await enqueueSystemDownload({
        url: release.apkDownloadUrl,
        destinationSubPath,
        wifiOnly: options.wifiOnly,
        title: `错题工作台 ${release.versionName} 更新包`,
        description: '下载完成后回到 App 会提示确认安装',
      });
      const next: PendingBackgroundDownload = {
        downloadId,
        release,
        destinationSubPath,
        wifiOnly: options.wifiOnly,
        enqueuedAt: Date.now(),
      };
      writePendingBackgroundDownload(next);
      pending = next;
      return downloadId;
    } catch {
      return null;
    }
  };

  let downloadId = await ensureDownloadId();
  if (downloadId === null) {
    return downloadUpdateInForeground(release, options.onProgress);
  }

  const deadline = Date.now() + BACKGROUND_DOWNLOAD_MAXIMUM_WAIT_MILLISECONDS;
  let retries = 0;
  while (Date.now() < deadline) {
    let status: SystemDownloadStatus;
    try {
      status = await querySystemDownload(downloadId);
    } catch (error) {
      return {
        status: 'download-failed',
        message:
          error instanceof Error ? error.message : '查询系统下载状态失败',
      };
    }

    if (status.state === 'successful') {
      // remove() 会连同已下载文件一起删除，且清理可能异步发生。先把包挪到
      // 系统下载器不再管理的安装路径，再移除系统下载记录，最后校验后停在待确认。
      const relocated = await relocateApkForInstallation(apkPath);
      const installablePath = relocated ? INSTALLABLE_UPDATE_APK_PATH : apkPath;
      if (relocated) {
        await removeSystemDownload(downloadId);
      }
      writePendingBackgroundDownload(null);
      const verification = await verifyDownloadedApk(
        installablePath,
        release.sha256,
      );
      if (verification !== null) {
        return verification;
      }
      return {
        status: 'ready-to-install',
        downloadedUpdate: { apkPath: installablePath, release },
      };
    }

    if (isBackgroundDownloadActive(status.state)) {
      reportProgress(status, options.onProgress);
      await delay(BACKGROUND_DOWNLOAD_POLL_INTERVAL_MILLISECONDS);
      continue;
    }

    const message = describeBackgroundDownloadFailure(
      status.state,
      status.reason,
    );
    await removeSystemDownload(downloadId);
    writePendingBackgroundDownload(null);
    pending = null;
    await RNFS.unlink(apkPath).catch(() => undefined);
    if (retries >= BACKGROUND_DOWNLOAD_MAXIMUM_RETRIES) {
      return { status: 'download-failed', message };
    }
    retries += 1;
    downloadId = await ensureDownloadId();
    if (downloadId === null) {
      return downloadUpdateInForeground(release, options.onProgress);
    }
  }

  // 仍在后台下载（例如等待 WiFi）。挂起状态保留，回前台或下次轮询会重新附着。
  return { status: 'background-pending' };
}
