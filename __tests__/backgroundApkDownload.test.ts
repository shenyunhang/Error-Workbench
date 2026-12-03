import RNFS from 'react-native-fs';
import { getSetting, setSetting } from '../src/data/database/repository';
import {
  enqueueSystemDownload,
  isSystemDownloadManagerAvailable,
  querySystemDownload,
  removeSystemDownload,
} from '../src/platform/systemDownloadManager';
import {
  downloadAndInstall,
  hasVerifiedInstallableUpdateApk,
  INSTALLABLE_UPDATE_APK_PATH,
  verifyDownloadedApkAndInstall,
} from '../src/feature/update/androidUpdater';
import { downloadAndInstallInBackground } from '../src/feature/update/backgroundApkDownload';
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
  downloadAndInstall: jest.fn(),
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

const foreground = downloadAndInstall as jest.MockedFunction<
  typeof downloadAndInstall
>;
const verifiedInstallable = hasVerifiedInstallableUpdateApk as jest.MockedFunction<
  typeof hasVerifiedInstallableUpdateApk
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
  verifyAndInstall.mockResolvedValue({ status: 'installed' });
  foreground.mockResolvedValue({ status: 'installed' });
  (RNFS.mkdir as jest.Mock).mockResolvedValue(undefined);
  (RNFS.unlink as jest.Mock).mockResolvedValue(undefined);
  (RNFS.moveFile as jest.Mock).mockResolvedValue(undefined);
});

describe('系统下载器接管更新包下载', () => {
  test('原生模块不可用时退回原来的 RNFS 前台下载', async () => {
    available.mockReturnValue(false);
    const onProgress = jest.fn();
    expect(
      await downloadAndInstallInBackground(RELEASE, {
        wifiOnly: true,
        onProgress,
      }),
    ).toEqual({ status: 'installed' });
    expect(foreground).toHaveBeenCalledWith(RELEASE, onProgress);
    expect(enqueue).not.toHaveBeenCalled();
  });

  test('首次入队后成功：先把包挪出系统下载器路径，再移除记录，最后校验安装', async () => {
    const onProgress = jest.fn();
    expect(
      await downloadAndInstallInBackground(RELEASE, {
        wifiOnly: true,
        onProgress,
      }),
    ).toEqual({ status: 'installed' });

    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        url: RELEASE.apkDownloadUrl,
        destinationSubPath: 'update/error-workbench-0.6.2.apk',
        wifiOnly: true,
      }),
    );
    expect(query).toHaveBeenCalledWith(123);
    // DownloadManager.remove() 会删掉自己写的文件：搬迁必须发生在 remove 之前，
    // 校验安装必须发生在 remove 之后，否则装的是一个已经被删掉的包。
    expect(RNFS.moveFile).toHaveBeenCalledWith(
      downloadedApkPath,
      INSTALLABLE_UPDATE_APK_PATH,
    );
    expect((RNFS.moveFile as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
      remove.mock.invocationCallOrder[0],
    );
    expect(remove.mock.invocationCallOrder[0]).toBeLessThan(
      verifyAndInstall.mock.invocationCallOrder[0],
    );
    expect(remove).toHaveBeenCalledWith(123);
    expect(verifyAndInstall).toHaveBeenCalledWith(
      INSTALLABLE_UPDATE_APK_PATH,
      RELEASE.sha256,
    );
    expect(writeSetting).toHaveBeenLastCalledWith(
      BACKGROUND_DOWNLOAD_SETTING_KEY,
      '',
    );
  });

  test('搬迁失败时不移除系统下载记录，直接从原路径安装', async () => {
    (RNFS.moveFile as jest.Mock).mockRejectedValue(new Error('搬迁失败'));
    expect(
      await downloadAndInstallInBackground(RELEASE, { wifiOnly: true }),
    ).toEqual({ status: 'installed' });
    expect(remove).not.toHaveBeenCalled();
    expect(verifyAndInstall).toHaveBeenCalledWith(
      downloadedApkPath,
      RELEASE.sha256,
    );
  });

  test('已有校验通过的安装包时不再入队下载，并清理残留挂起记录', async () => {
    verifiedInstallable.mockResolvedValue(true);
    readSetting.mockReturnValue(
      serializePendingBackgroundDownload(makePending({ downloadId: 77 })),
    );
    expect(
      await downloadAndInstallInBackground(RELEASE, { wifiOnly: true }),
    ).toEqual({ status: 'installed' });
    expect(enqueue).not.toHaveBeenCalled();
    expect(RNFS.moveFile).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith(77);
    expect(verifyAndInstall).toHaveBeenCalledWith(
      INSTALLABLE_UPDATE_APK_PATH,
      RELEASE.sha256,
    );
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
      await downloadAndInstallInBackground(RELEASE, { wifiOnly: false }),
    ).toEqual({ status: 'installed' });
    expect(enqueue).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledWith(77);
    expect(remove).toHaveBeenCalledWith(77);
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
      await downloadAndInstallInBackground(RELEASE, { wifiOnly: true }),
    ).toEqual({ status: 'installed' });
    expect(remove).toHaveBeenCalledWith(77);
    expect(RNFS.unlink).toHaveBeenCalledWith(
      '/external/files/update/error-workbench-0.6.1.apk',
    );
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  test('系统下载连续失败时最多重新入队两次，然后返回失败', async () => {
    query.mockResolvedValue(failedStatus());
    enqueue
      .mockResolvedValueOnce(111)
      .mockResolvedValueOnce(222)
      .mockResolvedValueOnce(333);
    const result = await downloadAndInstallInBackground(RELEASE, {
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
      await downloadAndInstallInBackground(RELEASE, { wifiOnly: false }),
    ).toEqual({ status: 'installed' });
    expect(foreground).toHaveBeenCalled();
  });
});
