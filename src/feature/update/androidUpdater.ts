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

export type UpdateInstallationResult =
  | { status: 'installed' }
  | { status: 'permission-required' }
  | { status: 'checksum-mismatch'; expected: string; actual: string }
  /** 系统下载器仍在后台下载，本次前台轮询让出，挂起状态保留。 */
  | { status: 'background-pending' }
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
async function hasVerifiedApk(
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

export async function downloadAndInstall(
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

  return verifyDownloadedApkAndInstall(apkPath, release.sha256);
}

/**
 * 前台 RNFS 下载与系统 DownloadManager 后台下载共用同一道校验 + 安装关口。
 * 后台下载可能在 App 进程被回收后完成，回来时仍要重新算一次 SHA-256。
 */
export async function verifyDownloadedApkAndInstall(
  apkPath: string,
  expectedSha256: string,
): Promise<UpdateInstallationResult> {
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
