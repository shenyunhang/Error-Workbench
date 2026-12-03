import RNFS from 'react-native-fs';
import {
  canInstallUnknownSources,
  installApk,
  openUnknownSourcesSettings,
} from '../../platform/androidInstaller';
import type { ReleaseInformation } from './releaseClient';

export const UPDATE_DIRECTORY = `${RNFS.ExternalDirectoryPath}/update`;

export type UpdateInstallationResult =
  | { status: 'installed' }
  | { status: 'permission-required' }
  | { status: 'checksum-mismatch'; expected: string; actual: string }
  | { status: 'download-failed'; message: string };

export interface UpdateProgress {
  bytesWritten: number;
  totalBytes: number;
}

function buildApkPath(fileName: string): string {
  return `${UPDATE_DIRECTORY}/${fileName}`;
}

function extractApkFileName(downloadUrl: string): string {
  const pathname = downloadUrl.split('?')[0];
  const fileName = pathname.slice(pathname.lastIndexOf('/') + 1);
  return fileName.endsWith('.apk') ? fileName : 'error-workbench-update.apk';
}

export async function downloadAndInstall(
  release: ReleaseInformation,
  onProgress?: (progress: UpdateProgress) => void,
): Promise<UpdateInstallationResult> {
  await RNFS.mkdir(UPDATE_DIRECTORY);
  const apkPath = buildApkPath(extractApkFileName(release.apkDownloadUrl));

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

  const actualSha256 = await RNFS.hash(apkPath, 'sha256');
  if (actualSha256.toLowerCase() !== release.sha256.toLowerCase()) {
    await RNFS.unlink(apkPath);
    return {
      status: 'checksum-mismatch',
      expected: release.sha256,
      actual: actualSha256,
    };
  }

  if (!(await canInstallUnknownSources())) {
    openUnknownSourcesSettings();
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
