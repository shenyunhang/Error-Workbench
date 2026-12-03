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
  downloadAndInstall,
  UPDATE_DIRECTORY,
  verifyDownloadedApkAndInstall,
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

/**
 * 发现新版后把下载交给系统 DownloadManager。
 * - 同一版本已有挂起任务时直接附着，不重复入队；
 * - 下载期间可以退出 App，回来后从挂起状态恢复、继续轮询；
 * - 完成后重新校验 SHA-256 再唤起系统安装器；
 * - 原生模块缺失或入队失败时退回原来的 RNFS 前台下载。
 */
export async function downloadAndInstallInBackground(
  release: ReleaseInformation,
  options: BackgroundDownloadOptions,
): Promise<UpdateInstallationResult> {
  if (!isSystemDownloadManagerAvailable()) {
    return downloadAndInstall(release, options.onProgress);
  }

  const destinationSubPath = buildDestinationSubPath(release.apkDownloadUrl);
  const apkPath = `${UPDATE_DIRECTORY}/${destinationSubPath.split('/').pop()}`;
  let pending = readPendingBackgroundDownload();

  const ensureDownloadId = async (): Promise<number | null> => {
    if (pending !== null && shouldReusePendingDownload(pending, release)) {
      return pending.downloadId;
    }
    if (pending !== null) {
      // 版本换了：旧任务与旧包都不再需要。
      await removeSystemDownload(pending.downloadId);
      writePendingBackgroundDownload(null);
      pending = null;
      await RNFS.unlink(apkPath).catch(() => undefined);
    }
    try {
      await RNFS.mkdir(UPDATE_DIRECTORY);
      const downloadId = await enqueueSystemDownload({
        url: release.apkDownloadUrl,
        destinationSubPath,
        wifiOnly: options.wifiOnly,
        title: `错题工作台 ${release.versionName} 更新包`,
        description: '下载完成后回到 App 会自动校验并安装',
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
    return downloadAndInstall(release, options.onProgress);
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
      await removeSystemDownload(downloadId);
      writePendingBackgroundDownload(null);
      return verifyDownloadedApkAndInstall(apkPath, release.sha256);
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
    if (retries >= BACKGROUND_DOWNLOAD_MAXIMUM_RETRIES) {
      return { status: 'download-failed', message };
    }
    retries += 1;
    downloadId = await ensureDownloadId();
    if (downloadId === null) {
      return downloadAndInstall(release, options.onProgress);
    }
  }

  // 仍在后台下载（例如等待 WiFi）。挂起状态保留，回前台或下次轮询会重新附着。
  return { status: 'background-pending' };
}
