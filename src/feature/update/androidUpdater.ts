import RNFS from 'react-native-fs';
import {
  canInstallUnknownSources,
  installApk,
  openUnknownSourcesSettings,
} from '../../platform/androidInstaller';
import type { ReleaseInformation } from './releaseClient';
import { extractApkFileName } from './backgroundDownloadState';

export const UPDATE_DIRECTORY = `${RNFS.ExternalDirectoryPath}/update`;

/**
 * 系统 DownloadManager 在 remove() 时会删除自己写入的文件，所以后台下载完成后
 * 必须先把 APK 挪到这里，再从这条路径校验与安装。路径仍在 update/ 目录内，
 * FileProvider 的 external-files-path 配置可以直接覆盖。
 */
export const INSTALLABLE_UPDATE_APK_PATH = `${UPDATE_DIRECTORY}/error-workbench-install.apk`;

/**
 * 已下载、已通过 SHA-256 校验、但还没有被用户确认安装的更新包。
 * 只存在 App 内存里：进程被回收或重启后不恢复，磁盘上的 APK 由
 * hasVerifiedInstallableUpdateApk() 复用，但必须重新走一遍确认。
 */
export interface DownloadedUpdate {
  apkPath: string;
  release: ReleaseInformation;
}

export type UpdateInstallationResult =
  | { status: 'installed' }
  | { status: 'permission-required' }
  | { status: 'checksum-mismatch'; expected: string; actual: string }
  /** 系统下载器仍在后台下载，本次前台轮询让出，挂起状态保留。 */
  | { status: 'background-pending' }
  /** 下载完成且校验通过，停在这里等用户点「立即安装」，绝不自动唤起安装器。 */
  | { status: 'ready-to-install'; downloadedUpdate: DownloadedUpdate }
  | { status: 'download-failed'; message: string };

export interface UpdateProgress {
  bytesWritten: number;
  totalBytes: number;
}

function buildApkPath(fileName: string): string {
  return `${UPDATE_DIRECTORY}/${fileName}`;
}

/**
 * 自动更新可能因为「未授予安装未知应用权限」或用户取消系统安装器而重跑。
 * 已下载且 SHA-256 匹配时直接复用，避免每次重试都重新下载上百 MB。
 */
export async function hasVerifiedApk(
  apkPath: string,
  expectedSha256: string,
): Promise<boolean> {
  if (!(await RNFS.exists(apkPath))) {
    return false;
  }
  try {
    const existingSha256 = await RNFS.hash(apkPath, 'sha256');
    return existingSha256.toLowerCase() === expectedSha256.toLowerCase();
  } catch {
    return false;
  }
}

/** 已经搬到安装路径且校验通过的包可以直接复用，避免权限引导或重试后重新下载。 */
export async function hasVerifiedInstallableUpdateApk(
  expectedSha256: string,
): Promise<boolean> {
  return hasVerifiedApk(INSTALLABLE_UPDATE_APK_PATH, expectedSha256);
}

/**
 * 原生系统下载器不可用时的前台回退：只下载并校验，不安装。
 * 与后台下载共用同一个「下载完成 → 待用户确认」的终点。
 */
export async function downloadUpdateInForeground(
  release: ReleaseInformation,
  onProgress?: (progress: UpdateProgress) => void,
): Promise<UpdateInstallationResult> {
  await RNFS.mkdir(UPDATE_DIRECTORY);
  const apkPath = buildApkPath(extractApkFileName(release.apkDownloadUrl));

  if (!(await hasVerifiedApk(apkPath, release.sha256))) {
    try {
      const downloadResult = await RNFS.downloadFile({
        fromUrl: release.apkDownloadUrl,
        toFile: apkPath,
        background: false,
        progress: result => {
          onProgress?.({
            bytesWritten: result.bytesWritten,
            totalBytes: result.contentLength,
          });
        },
      }).promise;

      if (downloadResult.statusCode !== 200) {
        return {
          status: 'download-failed',
          message: `下载返回 HTTP ${downloadResult.statusCode}`,
        };
      }
    } catch (error) {
      return {
        status: 'download-failed',
        message: error instanceof Error ? error.message : '下载失败',
      };
    }
  } else {
    onProgress?.({ bytesWritten: 1, totalBytes: 1 });
  }

  const verification = await verifyDownloadedApk(apkPath, release.sha256);
  if (verification !== null) {
    return verification;
  }
  return {
    status: 'ready-to-install',
    downloadedUpdate: { apkPath, release },
  };
}

/**
 * 只做 SHA-256 校验：返回 null 表示校验通过，否则返回可直接交给界面的失败结果。
 * 下载完成后立刻调一次，确认安装时 verifyDownloadedApkAndInstall() 还会再算一次，
 * 避免包在等待确认期间被替换。
 */
export async function verifyDownloadedApk(
  apkPath: string,
  expectedSha256: string,
): Promise<UpdateInstallationResult | null> {
  let actualSha256: string;
  try {
    actualSha256 = await RNFS.hash(apkPath, 'sha256');
  } catch (error) {
    return {
      status: 'download-failed',
      message: error instanceof Error ? error.message : '更新包校验失败',
    };
  }
  if (actualSha256.toLowerCase() !== expectedSha256.toLowerCase()) {
    await RNFS.unlink(apkPath).catch(() => undefined);
    return {
      status: 'checksum-mismatch',
      expected: expectedSha256,
      actual: actualSha256,
    };
  }

  return null;
}

/**
 * 用户点「立即安装」之后的唯一安装入口：重新校验 SHA-256、检查安装权限、
 * 唤起系统安装器。下载完成本身绝不调用这个函数。
 */
export async function verifyDownloadedApkAndInstall(
  apkPath: string,
  expectedSha256: string,
): Promise<UpdateInstallationResult> {
  const verification = await verifyDownloadedApk(apkPath, expectedSha256);
  if (verification !== null) {
    return verification;
  }

  // 这里的检查结果不能被当成「已授权」的前提：原生模块不可用、系统拒绝查询、
  // 机型差异都会让调用抛异常。一律降级为 permission-required，绝不冒泡成崩溃。
  let canInstall = false;
  try {
    canInstall = await canInstallUnknownSources();
  } catch {
    canInstall = false;
  }
  if (!canInstall) {
    try {
      openUnknownSourcesSettings();
    } catch {
      // 打不开系统设置时仍返回结果，界面会提示去设置页手动开启。
    }
    return { status: 'permission-required' };
  }

  await installApk(apkPath);
  return { status: 'installed' };
}

export async function clearDownloadedUpdates(): Promise<void> {
  const exists = await RNFS.exists(UPDATE_DIRECTORY);
  if (!exists) {
    return;
  }
  const entries = await RNFS.readDir(UPDATE_DIRECTORY);
  for (const entry of entries) {
    if (entry.name.endsWith('.apk')) {
      await RNFS.unlink(entry.path);
    }
  }
}
