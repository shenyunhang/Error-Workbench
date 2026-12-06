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
  BACKGROUND_DOWNLOAD_MAXIMUM_WAIT_MILLISECONDS,
  BACKGROUND_DOWNLOAD_POLL_INTERVAL_MILLISECONDS,
  BACKGROUND_DOWNLOAD_SETTING_KEY,
  buildDownloadSubPath,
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

/** 一次下载的终局。 */
type DownloadOutcome =
  | { kind: 'successful' }
  | { kind: 'failed'; message: string }
  /** 本次前台轮询窗口用尽，下载仍在系统里跑着。 */
  | { kind: 'still-running' }
  | { kind: 'query-failed'; message: string };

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

function pathFromDestinationSubPath(destinationSubPath: string): string {
  return `${RNFS.ExternalDirectoryPath}/${destinationSubPath}`;
}

/** 取消系统下载任务、清空挂起状态并删掉它落下的文件。 */
export async function discardPendingBackgroundDownload(
  pending: PendingBackgroundDownload,
): Promise<void> {
  await removeSystemDownload(pending.downloadId);
  writePendingBackgroundDownload(null);
  await RNFS.unlink(
    pathFromDestinationSubPath(pending.destinationSubPath),
  ).catch(() => undefined);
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
 *
 * 下载整包由系统一个任务完成：断线要不要续、从哪里续、重试几次全由系统决定
 * （DownloadManager 自己记 ETag 并在重试时发 Range）。App 这边只负责入队、
 * 轮询、校验。v0.8.8 之前 App 自己拆分片、发 Range、合并半成品，在把 AOSP
 * DownloadThread 换成厂商内核的 ROM 上（MIUI 用的是迅雷内核）会被误判成
 * 「任务没下完」而卡住，最后还是整包重下一遍，得不偿失。
 *
 * - 同一版本已有挂起任务时直接附着，不重复入队；
 * - 下载期间可以退出 App，回来后从挂起状态恢复并继续等；
 * - 完成后把包挪到安装路径，重新校验 SHA-256，最后返回待用户确认的包；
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

  const downloadSubPath = buildDownloadSubPath(release.apkDownloadUrl);
  const downloadPath = pathFromDestinationSubPath(downloadSubPath);
  const expectedTotalBytes = release.apkSizeBytes;

  await RNFS.mkdir(UPDATE_DIRECTORY).catch(() => undefined);

  let pending = readPendingBackgroundDownload();
  if (
    pending !== null &&
    // 版本换了，旧任务没有价值；目标路径对不上则是 v0.8.8 及更早的分片任务，
    // 那个文件只是整包的一段，继续等它只会等出一个装不上的包。
    (!shouldReusePendingDownload(pending, release) ||
      pending.destinationSubPath !== downloadSubPath)
  ) {
    await discardPendingBackgroundDownload(pending);
    pending = null;
  }

  if (pending === null) {
    try {
      // 目标文件若还在，系统下载器可能拒绝覆盖；入队前一律清掉。
      await RNFS.unlink(downloadPath).catch(() => undefined);
      await RNFS.mkdir(UPDATE_DIRECTORY);
      const downloadId = await enqueueSystemDownload({
        url: release.apkDownloadUrl,
        destinationSubPath: downloadSubPath,
        wifiOnly: options.wifiOnly,
        title: `错题工作台 ${release.versionName} 更新包`,
        description: '下载完成后回到 App 会提示确认安装',
      });
      pending = {
        downloadId,
        release,
        destinationSubPath: downloadSubPath,
        wifiOnly: options.wifiOnly,
        enqueuedAt: Date.now(),
      };
      writePendingBackgroundDownload(pending);
    } catch {
      return downloadUpdateInForeground(release, options.onProgress);
    }
  }

  const reportProgress = (status: SystemDownloadStatus): void => {
    options.onProgress?.({
      bytesWritten: status.bytesWritten,
      totalBytes: expectedTotalBytes > 0 ? expectedTotalBytes : status.totalBytes,
    });
  };

  const pollDownload = async (downloadId: number): Promise<DownloadOutcome> => {
    const deadline = Date.now() + BACKGROUND_DOWNLOAD_MAXIMUM_WAIT_MILLISECONDS;
    while (Date.now() < deadline) {
      let status: SystemDownloadStatus;
      try {
        status = await querySystemDownload(downloadId);
      } catch (error) {
        return {
          kind: 'query-failed',
          message:
            error instanceof Error ? error.message : '查询系统下载状态失败',
        };
      }
      if (status.state === 'successful') {
        return { kind: 'successful' };
      }
      if (isBackgroundDownloadActive(status.state)) {
        reportProgress(status);
        await delay(BACKGROUND_DOWNLOAD_POLL_INTERVAL_MILLISECONDS);
        continue;
      }
      return {
        kind: 'failed',
        message: describeBackgroundDownloadFailure(status.state, status.reason),
      };
    }
    return { kind: 'still-running' };
  };

  const outcome = await pollDownload(pending.downloadId);

  if (outcome.kind === 'still-running') {
    // 仍在后台下载（例如等待 WiFi）。挂起状态保留，回前台或下次轮询会重新附着。
    return { status: 'background-pending' };
  }
  if (outcome.kind === 'query-failed') {
    // 桥接层本身出错，下载未必有问题：留着挂起状态，下次回前台重新附着。
    return { status: 'download-failed', message: outcome.message };
  }
  if (outcome.kind === 'failed') {
    // 系统已经把它自己的重试走完了，这里不再另起炉灶，交给下一轮自动检查。
    await discardPendingBackgroundDownload(pending);
    return { status: 'download-failed', message: outcome.message };
  }

  const relocated = await relocateApkForInstallation(downloadPath);
  const installablePath = relocated ? INSTALLABLE_UPDATE_APK_PATH : downloadPath;
  if (relocated) {
    // 包已经挪出系统下载器的目标路径，这时 remove() 只会清掉一条失效记录。
    await removeSystemDownload(pending.downloadId);
  }
  // 搬迁失败时故意不 remove：包还躺在下载器的目标路径上，remove() 会异步把它
  // 删掉，等于把刚下完的唯一一份安装包丢了。宁可在系统下载列表里留一条记录。
  writePendingBackgroundDownload(null);

  // 校验不过时 verifyDownloadedApk 会删掉这个文件，下一轮自然重新下载。
  const verification = await verifyDownloadedApk(installablePath, release.sha256);
  if (verification !== null) {
    return verification;
  }
  return {
    status: 'ready-to-install',
    downloadedUpdate: { apkPath: installablePath, release },
  };
}
