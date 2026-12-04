import RNFS from 'react-native-fs';
import { getSetting, setSetting } from '../src/data/database/repository';
import {
  enqueueSystemDownload,
  isSystemDownloadManagerAvailable,
  querySystemDownload,
  removeSystemDownload,
} from '../src/platform/systemDownloadManager';
import {
  downloadUpdateInForeground,
  hasVerifiedInstallableUpdateApk,
  INSTALLABLE_UPDATE_APK_PATH,
  verifyDownloadedApk,
  verifyDownloadedApkAndInstall,
} from '../src/feature/update/androidUpdater';
import { downloadUpdateInBackground } from '../src/feature/update/backgroundApkDownload';
import {
  BACKGROUND_DOWNLOAD_SETTING_KEY,
  buildDestinationSubPath,
  serializePendingBackgroundDownload,
  type PendingBackgroundDownload,
} from '../src/feature/update/backgroundDownloadState';
import type { ReleaseInformation } from '../src/feature/update/releaseClient';

jest.mock('react-native-fs', () => ({
  __esModule: true,
  default: {
    ExternalDirectoryPath: '/external/files',
    mkdir: jest.fn(async () => undefined),
    unlink: jest.fn(async () => undefined),
    moveFile: jest.fn(async () => undefined),
    hash: jest.fn(async () => 'a'.repeat(64)),
    exists: jest.fn(async () => false),
    downloadFile: jest.fn(),
  },
}));

jest.mock('../src/data/database/repository', () => ({
  getSetting: jest.fn(),
  setSetting: jest.fn(),
}));

jest.mock('../src/platform/systemDownloadManager', () => ({
  isSystemDownloadManagerAvailable: jest.fn(),
  enqueueSystemDownload: jest.fn(),
  querySystemDownload: jest.fn(),
  removeSystemDownload: jest.fn(),
}));

jest.mock('../src/feature/update/androidUpdater', () => ({
  UPDATE_DIRECTORY: '/external/files/update',
  INSTALLABLE_UPDATE_APK_PATH:
    '/external/files/update/error-workbench-install.apk',
  hasVerifiedInstallableUpdateApk: jest.fn(),
  downloadUpdateInForeground: jest.fn(),
  verifyDownloadedApk: jest.fn(),
  verifyDownloadedApkAndInstall: jest.fn(),
}));

const RELEASE: ReleaseInformation = {
  tagName: 'v0.6.2',
  versionCode: 27,
  versionName: '0.6.2',
  apkDownloadUrl:
    'https://github.com/shenyunhang/Error-Workbench/releases/download/v0.6.2/error-workbench-0.6.2.apk',
  sha256: 'a'.repeat(64),
  releaseNotes: '',
  publishedAt: '2026-12-03T00:00:00Z',
};

function readyToInstall(apkPath: string = INSTALLABLE_UPDATE_APK_PATH) {
  return {
    status: 'ready-to-install' as const,
    downloadedUpdate: { apkPath, release: RELEASE },
  };
}

const foreground = downloadUpdateInForeground as jest.MockedFunction<
  typeof downloadUpdateInForeground
>;
const verifiedInstallable = hasVerifiedInstallableUpdateApk as jest.MockedFunction<
  typeof hasVerifiedInstallableUpdateApk
>;
const verifyOnly = verifyDownloadedApk as jest.MockedFunction<
  typeof verifyDownloadedApk
>;
const verifyAndInstall = verifyDownloadedApkAndInstall as jest.MockedFunction<
  typeof verifyDownloadedApkAndInstall
>;
const downloadedApkPath =
  '/external/files/update/error-workbench-0.6.2.apk';
const available = isSystemDownloadManagerAvailable as jest.MockedFunction<
  typeof isSystemDownloadManagerAvailable
>;
const enqueue = enqueueSystemDownload as jest.MockedFunction<
  typeof enqueueSystemDownload
>;
const query = querySystemDownload as jest.MockedFunction<
  typeof querySystemDownload
>;
const remove = removeSystemDownload as jest.MockedFunction<
  typeof removeSystemDownload
>;
const readSetting = getSetting as jest.MockedFunction<typeof getSetting>;
const writeSetting = setSetting as jest.MockedFunction<typeof setSetting>;

function makePending(
  overrides: Partial<PendingBackgroundDownload> = {},
): PendingBackgroundDownload {
  return {
    downloadId: 77,
    release: RELEASE,
    destinationSubPath: buildDestinationSubPath(RELEASE.apkDownloadUrl),
    wifiOnly: true,
    enqueuedAt: 1_800_000_000_000,
    ...overrides,
  };
}

function successfulStatus() {
  return { state: 'successful' as const, bytesWritten: 100, totalBytes: 100, reason: '' };
}

function failedStatus() {
  return {
    state: 'failed' as const,
    bytesWritten: 0,
    totalBytes: 0,
    reason: '存储空间不足',
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  available.mockReturnValue(true);
  readSetting.mockReturnValue(null);
  enqueue.mockResolvedValue(123);
  query.mockResolvedValue(successfulStatus());
  remove.mockResolvedValue(true);
  verifiedInstallable.mockResolvedValue(false);
  verifyOnly.mockResolvedValue(null);
  verifyAndInstall.mockResolvedValue({ status: 'installed' });
  foreground.mockResolvedValue(readyToInstall(downloadedApkPath));
  (RNFS.mkdir as jest.Mock).mockResolvedValue(undefined);
  (RNFS.unlink as jest.Mock).mockResolvedValue(undefined);
  (RNFS.moveFile as jest.Mock).mockResolvedValue(undefined);
});

describe('系统下载器接管更新包下载，下载完成只停在待确认', () => {
  test('原生模块不可用时退回原来的 RNFS 前台下载', async () => {
    available.mockReturnValue(false);
    const onProgress = jest.fn();
    expect(
      await downloadUpdateInBackground(RELEASE, {
        wifiOnly: true,
        onProgress,
      }),
    ).toEqual(readyToInstall(downloadedApkPath));
    expect(foreground).toHaveBeenCalledWith(RELEASE, onProgress);
    expect(enqueue).not.toHaveBeenCalled();
    expect(verifyAndInstall).not.toHaveBeenCalled();
  });

  test('首次入队后成功：先搬迁、再移除记录、最后只校验，绝不唤起安装器', async () => {
    const onProgress = jest.fn();
    expect(
      await downloadUpdateInBackground(RELEASE, {
        wifiOnly: true,
        onProgress,
      }),
    ).toEqual(readyToInstall());

    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        url: RELEASE.apkDownloadUrl,
        destinationSubPath: 'update/error-workbench-0.6.2.apk',
        wifiOnly: true,
        description: '下载完成后回到 App 会提示确认安装',
      }),
    );
    expect(query).toHaveBeenCalledWith(123);
    // DownloadManager.remove() 会删掉自己写的文件：搬迁必须发生在 remove 之前，
    // 校验必须发生在 remove 之后，否则校验的是一个已经被删掉的包。
    expect(RNFS.moveFile).toHaveBeenCalledWith(
      downloadedApkPath,
      INSTALLABLE_UPDATE_APK_PATH,
    );
    expect((RNFS.moveFile as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
      remove.mock.invocationCallOrder[0],
    );
    expect(remove.mock.invocationCallOrder[0]).toBeLessThan(
      verifyOnly.mock.invocationCallOrder[0],
    );
    expect(remove).toHaveBeenCalledWith(123);
    expect(verifyOnly).toHaveBeenCalledWith(
      INSTALLABLE_UPDATE_APK_PATH,
      RELEASE.sha256,
    );
    expect(verifyAndInstall).not.toHaveBeenCalled();
    expect(writeSetting).toHaveBeenLastCalledWith(
      BACKGROUND_DOWNLOAD_SETTING_KEY,
      '',
    );
  });

  test('搬迁失败时不移除系统下载记录，直接从原路径进入待确认', async () => {
    (RNFS.moveFile as jest.Mock).mockRejectedValue(new Error('搬迁失败'));
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: true }),
    ).toEqual(readyToInstall(downloadedApkPath));
    expect(remove).not.toHaveBeenCalled();
    expect(verifyOnly).toHaveBeenCalledWith(downloadedApkPath, RELEASE.sha256);
    expect(verifyAndInstall).not.toHaveBeenCalled();
  });

  test('已有校验通过的安装包时不再入队下载，只重新进入待确认', async () => {
    verifiedInstallable.mockResolvedValue(true);
    readSetting.mockReturnValue(
      serializePendingBackgroundDownload(makePending({ downloadId: 77 })),
    );
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: true }),
    ).toEqual(readyToInstall());
    expect(enqueue).not.toHaveBeenCalled();
    expect(RNFS.moveFile).not.toHaveBeenCalled();
    expect(verifyOnly).not.toHaveBeenCalled();
    expect(verifyAndInstall).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith(77);
    expect(writeSetting).toHaveBeenLastCalledWith(
      BACKGROUND_DOWNLOAD_SETTING_KEY,
      '',
    );
  });

  test('同一版本已有挂起任务时直接附着，不重复入队', async () => {
    readSetting.mockReturnValue(
      serializePendingBackgroundDownload(makePending({ downloadId: 77 })),
    );
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: false }),
    ).toEqual(readyToInstall());
    expect(enqueue).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledWith(77);
    expect(remove).toHaveBeenCalledWith(77);
    expect(verifyAndInstall).not.toHaveBeenCalled();
  });

  test('挂起的是旧版本时取消旧任务、删掉旧版本包并重新入队', async () => {
    readSetting.mockReturnValue(
      serializePendingBackgroundDownload(
        makePending({
          release: { ...RELEASE, versionCode: 26 },
          destinationSubPath: 'update/error-workbench-0.6.1.apk',
        }),
      ),
    );
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: true }),
    ).toEqual(readyToInstall());
    expect(remove).toHaveBeenCalledWith(77);
    expect(RNFS.unlink).toHaveBeenCalledWith(
      '/external/files/update/error-workbench-0.6.1.apk',
    );
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(verifyAndInstall).not.toHaveBeenCalled();
  });

  test('下载完成但 SHA-256 不匹配时返回失败，不进入待确认', async () => {
    const mismatch = {
      status: 'checksum-mismatch' as const,
      expected: RELEASE.sha256,
      actual: 'b'.repeat(64),
    };
    verifyOnly.mockResolvedValue(mismatch);
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: true }),
    ).toEqual(mismatch);
    expect(verifyAndInstall).not.toHaveBeenCalled();
  });

  test('系统下载连续失败时最多重新入队两次，然后返回失败', async () => {
    query.mockResolvedValue(failedStatus());
    enqueue
      .mockResolvedValueOnce(111)
      .mockResolvedValueOnce(222)
      .mockResolvedValueOnce(333);
    const result = await downloadUpdateInBackground(RELEASE, {
      wifiOnly: false,
    });
    expect(result).toEqual({
      status: 'download-failed',
      message: '系统下载失败：存储空间不足',
    });
    expect(enqueue).toHaveBeenCalledTimes(3);
    // 失败留下的半包必须先删掉，否则系统下载器重新入队时可能拒绝覆盖。
    expect(RNFS.unlink).toHaveBeenCalledWith(downloadedApkPath);
    expect(writeSetting).toHaveBeenLastCalledWith(
      BACKGROUND_DOWNLOAD_SETTING_KEY,
      '',
    );
  });

  test('入队抛异常时退回 RNFS，不让自动更新停摆', async () => {
    enqueue.mockRejectedValue(new Error('DownloadManager 不可用'));
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: false }),
    ).toEqual(readyToInstall(downloadedApkPath));
    expect(foreground).toHaveBeenCalled();
    expect(verifyAndInstall).not.toHaveBeenCalled();
  });
});
