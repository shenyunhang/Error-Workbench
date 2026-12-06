import RNFS from 'react-native-fs';
import { getSetting, setSetting } from '../../data/database/repository';
import {
  appendSystemDownloadChunk,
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
  BACKGROUND_DOWNLOAD_STALL_TIMEOUT_MILLISECONDS,
  buildDownloadChunkSubPath,
  buildPartialDownloadSubPath,
  describeBackgroundDownloadFailure,
  hasBackgroundDownloadStalled,
  hasReceivedAllRequestedBytes,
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

/** 一次分片下载的终局。 */
type ChunkDownloadOutcome =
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

async function readFileSizeInBytes(path: string): Promise<number> {
  try {
    const information = await RNFS.stat(path);
    const size = Number(information.size);
    return Number.isFinite(size) && size > 0 ? size : 0;
  } catch {
    return 0;
  }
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
 * 断点续传的做法：系统下载器每次只负责一个分片，下完或失败后把分片里拿到的
 * 字节追加进 `<包名>.part.apk`，下一次入队带上 `Range: bytes=<已有字节>-`
 * 从断点继续。之所以不能靠 DownloadManager 自己的重试，是因为 GitHub 的
 * 下载直链会 302 到一个约一小时过期的签名地址，断线重连必须换一条新直链。
 *
 * - 同一版本已有挂起任务时直接附着，不重复入队；
 * - 下载期间可以退出 App，回来后从挂起状态与半成品文件恢复、继续往下下；
 * - 只有「一个字节都没前进」的尝试才消耗重试额度，弱网下会一直续传；
 * - 完成后把半成品挪到安装路径，重新校验 SHA-256，最后返回待用户确认的包；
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

  const chunkSubPath = buildDownloadChunkSubPath(release.apkDownloadUrl);
  const partialSubPath = buildPartialDownloadSubPath(release.apkDownloadUrl);
  const chunkPath = pathFromDestinationSubPath(chunkSubPath);
  const partialPath = pathFromDestinationSubPath(partialSubPath);
  const expectedTotalBytes = release.apkSizeBytes;

  await RNFS.mkdir(UPDATE_DIRECTORY).catch(() => undefined);

  let pending = readPendingBackgroundDownload();
  if (pending !== null && !shouldReusePendingDownload(pending, release)) {
    // 版本换了：旧任务、旧分片和旧半成品都没有价值了。
    await removeSystemDownload(pending.downloadId);
    writePendingBackgroundDownload(null);
    await RNFS.unlink(
      pathFromDestinationSubPath(pending.destinationSubPath),
    ).catch(() => undefined);
    await RNFS.unlink(
      pathFromDestinationSubPath(
        buildPartialDownloadSubPath(pending.release.apkDownloadUrl),
      ),
    ).catch(() => undefined);
    pending = null;
  }

  /** 半成品下完整了：挪到安装路径并校验，停在待确认。 */
  const finalizeDownload = async (): Promise<UpdateInstallationResult> => {
    await RNFS.unlink(chunkPath).catch(() => undefined);
    const relocated = await relocateApkForInstallation(partialPath);
    const installablePath = relocated ? INSTALLABLE_UPDATE_APK_PATH : partialPath;
    // 校验不过时 verifyDownloadedApk 会删掉这个文件，下一轮自然从零重下。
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
  };

  const enqueueChunkDownload = async (
    rangeStart: number,
  ): Promise<PendingBackgroundDownload | null> => {
    try {
      // 目标文件若还在，系统下载器可能拒绝覆盖；入队前一律清掉。
      await RNFS.unlink(chunkPath).catch(() => undefined);
      await RNFS.mkdir(UPDATE_DIRECTORY);
      const downloadId = await enqueueSystemDownload({
        url: release.apkDownloadUrl,
        destinationSubPath: chunkSubPath,
        wifiOnly: options.wifiOnly,
        title: `错题工作台 ${release.versionName} 更新包`,
        description:
          rangeStart > 0
            ? '从断点继续下载，完成后回到 App 会提示确认安装'
            : '下载完成后回到 App 会提示确认安装',
        rangeStart,
      });
      const next: PendingBackgroundDownload = {
        downloadId,
        release,
        destinationSubPath: chunkSubPath,
        wifiOnly: options.wifiOnly,
        enqueuedAt: Date.now(),
      };
      writePendingBackgroundDownload(next);
      return next;
    } catch {
      return null;
    }
  };

  const reportProgress = (
    status: SystemDownloadStatus,
    alreadyDownloadedBytes: number,
  ): void => {
    const bytesWritten = alreadyDownloadedBytes + status.bytesWritten;
    options.onProgress?.({
      bytesWritten,
      totalBytes:
        expectedTotalBytes > 0
          ? expectedTotalBytes
          : alreadyDownloadedBytes + status.totalBytes,
    });
  };

  const pollChunkDownload = async (
    downloadId: number,
    alreadyDownloadedBytes: number,
    deadline: number,
  ): Promise<ChunkDownloadOutcome> => {
    let lastBytesWritten = -1;
    let lastProgressAt = Date.now();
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
        reportProgress(status, alreadyDownloadedBytes);
        if (status.bytesWritten !== lastBytesWritten) {
          lastBytesWritten = status.bytesWritten;
          lastProgressAt = Date.now();
        }
        if (
          hasBackgroundDownloadStalled({
            state: status.state,
            millisecondsSinceLastProgress: Date.now() - lastProgressAt,
          })
        ) {
          // 字节到齐了却还在 running，说明下载器不打算收尾（MIUI 的迅雷内核
          // 就是这样）。已落盘的字节才是事实，照常走合并与校验。
          if (
            hasReceivedAllRequestedBytes({
              alreadyDownloadedBytes,
              chunkBytesWritten: status.bytesWritten,
              expectedTotalBytes,
            })
          ) {
            return { kind: 'successful' };
          }
          return {
            kind: 'failed',
            message: `系统下载卡住了：${Math.round(
              BACKGROUND_DOWNLOAD_STALL_TIMEOUT_MILLISECONDS / 1000,
            )} 秒没有新数据`,
          };
        }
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

  /**
   * 把分片并进半成品，返回半成品的新长度。
   * 两种情况下分片自己就是半成品该有的样子，改名比追加省一次整包拷贝、也更不容易出错：
   * 一是半成品还空着（第一次下载），二是服务端忽略了 Range 直接回整包
   * ——后者要是走追加，会拼出一个长度翻倍的垃圾文件。
   */
  const mergeChunkIntoPartialFile = async (
    alreadyDownloadedBytes: number,
  ): Promise<number> => {
    const chunkBytes = await readFileSizeInBytes(chunkPath);
    if (chunkBytes === 0) {
      await RNFS.unlink(chunkPath).catch(() => undefined);
      return alreadyDownloadedBytes;
    }
    if (
      alreadyDownloadedBytes === 0 ||
      (expectedTotalBytes > 0 && chunkBytes >= expectedTotalBytes)
    ) {
      await RNFS.unlink(partialPath).catch(() => undefined);
      try {
        await RNFS.moveFile(chunkPath, partialPath);
        return await readFileSizeInBytes(partialPath);
      } catch {
        // 改名失败就退回流式追加：半成品此时已经删掉或本来就空着，
        // 追加出来的结果和改名一致，只是多拷贝一遍。
      }
    }
    try {
      return await appendSystemDownloadChunk(chunkSubPath, partialSubPath);
    } catch {
      await RNFS.unlink(chunkPath).catch(() => undefined);
      return alreadyDownloadedBytes;
    }
  };

  const deadline = Date.now() + BACKGROUND_DOWNLOAD_MAXIMUM_WAIT_MILLISECONDS;
  let attemptsWithoutProgress = 0;
  let lastFailureMessage = '系统下载未能完成';

  while (Date.now() < deadline) {
    const alreadyDownloadedBytes = await readFileSizeInBytes(partialPath);
    if (expectedTotalBytes > 0 && alreadyDownloadedBytes >= expectedTotalBytes) {
      return finalizeDownload();
    }

    if (pending === null) {
      pending = await enqueueChunkDownload(alreadyDownloadedBytes);
      if (pending === null) {
        return downloadUpdateInForeground(release, options.onProgress);
      }
    }

    const outcome = await pollChunkDownload(
      pending.downloadId,
      alreadyDownloadedBytes,
      deadline,
    );
    if (outcome.kind === 'still-running') {
      // 仍在后台下载（例如等待 WiFi）。挂起状态保留，回前台或下次轮询会重新附着。
      return { status: 'background-pending' };
    }
    if (outcome.kind === 'query-failed') {
      return { status: 'download-failed', message: outcome.message };
    }
    if (outcome.kind === 'failed') {
      lastFailureMessage = outcome.message;
    }

    // 成功与失败都要走这一步：失败时分片里往往已经有一段合法的字节前缀，
    // 把它并进半成品，这段进度就不会因为重试而白下。
    const mergedBytes = await mergeChunkIntoPartialFile(alreadyDownloadedBytes);
    await removeSystemDownload(pending.downloadId);
    writePendingBackgroundDownload(null);
    pending = null;

    if (
      outcome.kind === 'successful' &&
      (expectedTotalBytes === 0 || mergedBytes >= expectedTotalBytes)
    ) {
      return finalizeDownload();
    }

    if (mergedBytes > alreadyDownloadedBytes) {
      attemptsWithoutProgress = 0;
    } else {
      attemptsWithoutProgress += 1;
      if (attemptsWithoutProgress > BACKGROUND_DOWNLOAD_MAXIMUM_RETRIES) {
        return { status: 'download-failed', message: lastFailureMessage };
      }
    }
  }

  return { status: 'background-pending' };
}
