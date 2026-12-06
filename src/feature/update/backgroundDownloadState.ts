/**
 * 后台更新的纯状态层：不 import React Native / SQLite，可在 Jest 中直接测试。
 * 真正的入队、查询与安装由 backgroundApkDownload.ts 调用平台能力完成。
 */
import type { SystemDownloadState } from '../../platform/systemDownloadManager';
import type { ReleaseInformation } from './releaseClient';

/** `local_` 前缀让 repository 排除局域网同步：下载任务是本机状态。 */
export const BACKGROUND_DOWNLOAD_SETTING_KEY = 'local_background_update_download';
export const BACKGROUND_DOWNLOAD_SUBDIRECTORY = 'update';
export const BACKGROUND_DOWNLOAD_POLL_INTERVAL_MILLISECONDS = 1_000;
/** 单次前台轮询最长等 1 小时；超时让出 busy，挂起状态保留供下次回前台继续。 */
export const BACKGROUND_DOWNLOAD_MAXIMUM_WAIT_MILLISECONDS = 60 * 60 * 1000;
/**
 * 连续 2 次「一个字节都没前进」就放弃。只有毫无进展的尝试才消耗额度：
 * 弱网下每次断线都能往前挪一点的话，续传会一直进行下去。
 */
export const BACKGROUND_DOWNLOAD_MAXIMUM_RETRIES = 2;
/**
 * 一轮分片里「状态还是 running 却一个字节都不动」的容忍时长。
 * 没有这个兜底，遇到永远不上报成功的下载任务时轮询会一直等到 1 小时上限。
 * 只对 running 计时：paused 多半是在等 WiFi，本来就不该前进。
 */
export const BACKGROUND_DOWNLOAD_STALL_TIMEOUT_MILLISECONDS = 60 * 1000;

export interface PendingBackgroundDownload {
  downloadId: number;
  release: ReleaseInformation;
  /** 相对 getExternalFilesDir(null) 的路径，例如 update/error-workbench-0.6.2.apk。 */
  destinationSubPath: string;
  wifiOnly: boolean;
  enqueuedAt: number;
}

/** 从下载 URL 取文件名；路径会被原生层用于写文件，只保留安全字符。 */
export function extractApkFileName(downloadUrl: string): string {
  const pathname = downloadUrl.split('?')[0];
  const fileName = pathname.slice(pathname.lastIndexOf('/') + 1);
  return /^[A-Za-z0-9._-]+\.apk$/.test(fileName) && !fileName.includes('..')
    ? fileName
    : 'error-workbench-update.apk';
}

function replaceApkSuffix(downloadUrl: string, suffix: string): string {
  const fileName = extractApkFileName(downloadUrl);
  return `${BACKGROUND_DOWNLOAD_SUBDIRECTORY}/${fileName.slice(0, -'.apk'.length)}${suffix}`;
}

/**
 * 累积已下载字节的半成品文件。它由 App 自己维护，系统下载器不认识也碰不到，
 * 因此 DownloadManager.remove() 删不掉它，进度可以跨越多次入队保留下来。
 * 后缀仍以 .apk 结尾，才能通过原生层的路径白名单校验。
 */
export function buildPartialDownloadSubPath(downloadUrl: string): string {
  return replaceApkSuffix(downloadUrl, '.part.apk');
}

/**
 * 单次入队的下载目标。每次续传都写一个全新的分片文件，下完或失败后
 * 追加到半成品末尾，再把分片删掉。
 */
export function buildDownloadChunkSubPath(downloadUrl: string): string {
  return replaceApkSuffix(downloadUrl, '.chunk.apk');
}

export function serializePendingBackgroundDownload(
  pending: PendingBackgroundDownload,
): string {
  return JSON.stringify(pending);
}

/**
 * 把持久化的 Release 信息还原成完整对象。abi 与 apkSizeBytes 是 v0.8.6 才加的，
 * 升级前写下的状态缺这两个字段也要能恢复，否则一次升级就会丢掉在途的下载进度。
 * 缺失时按「架构未知、长度未知」处理，断点续传会退化但不会出错。
 */
export function normalizeReleaseInformation(
  value: unknown,
): ReleaseInformation | null {
  if (value === null || typeof value !== 'object') {
    return null;
  }
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.tagName !== 'string' ||
    typeof candidate.versionCode !== 'number' ||
    !Number.isFinite(candidate.versionCode) ||
    typeof candidate.versionName !== 'string' ||
    typeof candidate.apkDownloadUrl !== 'string' ||
    typeof candidate.sha256 !== 'string' ||
    typeof candidate.releaseNotes !== 'string' ||
    typeof candidate.publishedAt !== 'string'
  ) {
    return null;
  }
  return {
    tagName: candidate.tagName,
    versionCode: candidate.versionCode,
    versionName: candidate.versionName,
    abi: typeof candidate.abi === 'string' ? candidate.abi : '',
    apkDownloadUrl: candidate.apkDownloadUrl,
    apkSizeBytes:
      typeof candidate.apkSizeBytes === 'number' &&
      Number.isFinite(candidate.apkSizeBytes) &&
      candidate.apkSizeBytes > 0
        ? candidate.apkSizeBytes
        : 0,
    sha256: candidate.sha256,
    releaseNotes: candidate.releaseNotes,
    publishedAt: candidate.publishedAt,
  };
}

/** 坏 JSON、缺字段、含路径穿越的旧状态一律当作没有挂起任务。 */
export function parsePendingBackgroundDownload(
  value: string | null | undefined,
): PendingBackgroundDownload | null {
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
    typeof candidate.downloadId !== 'number' ||
    !Number.isFinite(candidate.downloadId) ||
    candidate.downloadId <= 0 ||
    release === null ||
    typeof candidate.destinationSubPath !== 'string' ||
    !candidate.destinationSubPath.startsWith(
      `${BACKGROUND_DOWNLOAD_SUBDIRECTORY}/`,
    ) ||
    candidate.destinationSubPath.includes('..') ||
    typeof candidate.wifiOnly !== 'boolean' ||
    typeof candidate.enqueuedAt !== 'number' ||
    !Number.isFinite(candidate.enqueuedAt)
  ) {
    return null;
  }
  return {
    downloadId: candidate.downloadId,
    release,
    destinationSubPath: candidate.destinationSubPath,
    wifiOnly: candidate.wifiOnly,
    enqueuedAt: candidate.enqueuedAt,
  };
}

/** 同一版本、同一哈希、同一 URL 才复用既有下载，绝不把旧包当新包装上。 */
export function shouldReusePendingDownload(
  pending: PendingBackgroundDownload,
  release: ReleaseInformation,
): boolean {
  return (
    pending.release.versionCode === release.versionCode &&
    pending.release.sha256 === release.sha256 &&
    pending.release.apkDownloadUrl === release.apkDownloadUrl
  );
}

export function isBackgroundDownloadActive(
  state: SystemDownloadState,
): boolean {
  return state === 'pending' || state === 'running' || state === 'paused';
}

/**
 * 这一轮分片是不是已经停住了。只对 running 计时：pending 还在排队、
 * paused 多半是在等 WiFi，这两种状态本来就不该前进，不能算卡住。
 */
export function hasBackgroundDownloadStalled(params: {
  state: SystemDownloadState;
  millisecondsSinceLastProgress: number;
}): boolean {
  return (
    params.state === 'running' &&
    params.millisecondsSinceLastProgress >=
      BACKGROUND_DOWNLOAD_STALL_TIMEOUT_MILLISECONDS
  );
}

/**
 * 下载停住的那一刻，判断这一轮要的字节是不是其实已经全到齐了。
 *
 * MIUI 用迅雷内核替换了 AOSP 的 DownloadThread，它从续传响应的
 * `Content-Range: bytes 30000000-38138001/38138002` 里取**整包长度**
 * 当本次任务的目标长度，而分片实际只会传剩余那一段，于是任务永远到不了
 * 目标：状态恒为 running、永不上报 successful，还会把同一段重下第二遍。
 * 所以收尾不能只认系统下载器的状态，已落盘的字节数才是判据。
 *
 * 只在停滞超时之后才问这一句：服务端忽略 Range 直接回整包时字节会一直流，
 * 不会停；一旦停住又刚好够数，就只可能是下载器自己不肯收尾。
 */
export function hasReceivedAllRequestedBytes(params: {
  alreadyDownloadedBytes: number;
  chunkBytesWritten: number;
  expectedTotalBytes: number;
}): boolean {
  return (
    params.expectedTotalBytes > 0 &&
    params.alreadyDownloadedBytes + params.chunkBytesWritten >=
      params.expectedTotalBytes
  );
}

export function describeBackgroundDownloadFailure(
  state: SystemDownloadState,
  reason: string,
): string {
  if (state === 'unknown') {
    return '系统下载记录已丢失';
  }
  return reason.length > 0 ? `系统下载失败：${reason}` : '系统下载失败';
}
