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
  buildDownloadSubPath,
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
    stat: jest.fn(),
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

const TOTAL_BYTES = 1000;

const RELEASE: ReleaseInformation = {
  tagName: 'v0.6.2',
  versionCode: 27,
  versionName: '0.6.2',
  abi: 'arm64-v8a',
  apkDownloadUrl:
    'https://github.com/shenyunhang/Error-Workbench/releases/download/v0.6.2/error-workbench-0.6.2.apk',
  apkSizeBytes: TOTAL_BYTES,
  sha256: 'a'.repeat(64),
  releaseNotes: '',
  publishedAt: '2026-12-03T00:00:00Z',
};

const DOWNLOAD_PATH = '/external/files/update/error-workbench-0.6.2.apk';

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

/** 极简的内存文件系统：只记录每个路径的字节数。 */
const fileSizes = new Map<string, number>();

function makePending(
  overrides: Partial<PendingBackgroundDownload> = {},
): PendingBackgroundDownload {
  return {
    downloadId: 77,
    release: RELEASE,
    destinationSubPath: buildDownloadSubPath(RELEASE.apkDownloadUrl),
    wifiOnly: true,
    enqueuedAt: 1_800_000_000_000,
    ...overrides,
  };
}

function statusOf(
  state: 'successful' | 'failed' | 'running' | 'paused' | 'unknown',
  bytesWritten: number,
) {
  return {
    state,
    bytesWritten,
    totalBytes: TOTAL_BYTES,
    reason: state === 'failed' ? '存储空间不足' : '',
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  fileSizes.clear();
  available.mockReturnValue(true);
  readSetting.mockReturnValue(null);
  remove.mockResolvedValue(true);
  verifiedInstallable.mockResolvedValue(false);
  verifyOnly.mockResolvedValue(null);
  verifyAndInstall.mockResolvedValue({ status: 'installed' });
  foreground.mockResolvedValue(readyToInstall(DOWNLOAD_PATH));

  // 默认：一次入队就把整包下完。
  enqueue.mockImplementation(async () => {
    fileSizes.set(DOWNLOAD_PATH, TOTAL_BYTES);
    return 123;
  });
  query.mockResolvedValue(statusOf('successful', TOTAL_BYTES));

  (RNFS.mkdir as jest.Mock).mockResolvedValue(undefined);
  (RNFS.stat as jest.Mock).mockImplementation(async (path: string) => {
    const size = fileSizes.get(path);
    if (size === undefined) {
      throw new Error(`ENOENT: ${path}`);
    }
    return { size };
  });
  (RNFS.unlink as jest.Mock).mockImplementation(async (path: string) => {
    fileSizes.delete(path);
  });
  (RNFS.moveFile as jest.Mock).mockImplementation(
    async (from: string, to: string) => {
      const size = fileSizes.get(from);
      fileSizes.delete(from);
      if (size !== undefined) {
        fileSizes.set(to, size);
      }
    },
  );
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
    ).toEqual(readyToInstall(DOWNLOAD_PATH));
    expect(foreground).toHaveBeenCalledWith(RELEASE, onProgress);
    expect(enqueue).not.toHaveBeenCalled();
    expect(verifyAndInstall).not.toHaveBeenCalled();
  });

  test('入队的是整包任务：目标就是 Release 资产本身，没有分片后缀', async () => {
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: true }),
    ).toEqual(readyToInstall());

    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledWith({
      url: RELEASE.apkDownloadUrl,
      destinationSubPath: 'update/error-workbench-0.6.2.apk',
      wifiOnly: true,
      title: '错题工作台 0.6.2 更新包',
      description: '下载完成后回到 App 会提示确认安装',
    });
  });

  test('下载成功：先搬迁、再移除记录、最后只校验，绝不唤起安装器', async () => {
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: true }),
    ).toEqual(readyToInstall());

    expect(query).toHaveBeenCalledWith(123);
    // DownloadManager.remove() 会删掉自己写的文件，所以搬迁必须排在 remove 之前。
    expect(RNFS.moveFile).toHaveBeenCalledWith(
      DOWNLOAD_PATH,
      INSTALLABLE_UPDATE_APK_PATH,
    );
    expect(
      (RNFS.moveFile as jest.Mock).mock.invocationCallOrder[0],
    ).toBeLessThan(remove.mock.invocationCallOrder[0]);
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

  test('搬迁失败时直接从下载路径进入待确认', async () => {
    (RNFS.moveFile as jest.Mock).mockRejectedValue(new Error('搬迁失败'));
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: true }),
    ).toEqual(readyToInstall(DOWNLOAD_PATH));
    expect(verifyOnly).toHaveBeenCalledWith(DOWNLOAD_PATH, RELEASE.sha256);
    expect(verifyAndInstall).not.toHaveBeenCalled();
    // 包还在下载器的目标路径上，remove() 会异步把它删掉，这时必须跳过。
    expect(remove).not.toHaveBeenCalled();
    expect(writeSetting).toHaveBeenLastCalledWith(
      BACKGROUND_DOWNLOAD_SETTING_KEY,
      '',
    );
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
    // 进程被回收前系统已经把包下完了。
    fileSizes.set(DOWNLOAD_PATH, TOTAL_BYTES);
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: false }),
    ).toEqual(readyToInstall());
    expect(enqueue).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledWith(77);
    expect(remove).toHaveBeenCalledWith(77);
    expect(verifyAndInstall).not.toHaveBeenCalled();
  });

  test('挂起的是旧版本时取消旧任务、删掉旧文件再重新入队', async () => {
    const olderRelease: ReleaseInformation = {
      ...RELEASE,
      versionCode: 26,
      apkDownloadUrl:
        'https://github.com/shenyunhang/Error-Workbench/releases/download/v0.6.1/error-workbench-0.6.1.apk',
    };
    readSetting.mockReturnValue(
      serializePendingBackgroundDownload(
        makePending({
          release: olderRelease,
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
  });

  test('v0.8.8 及更早留下的分片任务一律作废，重新下整包', async () => {
    // 那个 .chunk.apk 只是整包的一段，继续等它只会等出一个装不上的包。
    readSetting.mockReturnValue(
      serializePendingBackgroundDownload(
        makePending({
          downloadId: 88,
          destinationSubPath: 'update/error-workbench-0.6.2.chunk.apk',
        }),
      ),
    );
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: true }),
    ).toEqual(readyToInstall());
    expect(remove).toHaveBeenCalledWith(88);
    expect(RNFS.unlink).toHaveBeenCalledWith(
      '/external/files/update/error-workbench-0.6.2.chunk.apk',
    );
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        destinationSubPath: 'update/error-workbench-0.6.2.apk',
      }),
    );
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

  test('入队抛异常时退回 RNFS，不让自动更新停摆', async () => {
    enqueue.mockRejectedValue(new Error('DownloadManager 不可用'));
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: false }),
    ).toEqual(readyToInstall(DOWNLOAD_PATH));
    expect(foreground).toHaveBeenCalled();
  });
});

describe('重试交给系统，App 不再自己拆分片重入队', () => {
  test('系统判定失败时清掉挂起状态与残包，交给下一轮自动检查', async () => {
    query.mockResolvedValue(statusOf('failed', 400));
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: false }),
    ).toEqual({
      status: 'download-failed',
      message: '系统下载失败：存储空间不足',
    });
    // 只入队一次：重试次数由系统决定，App 不再反复入队。
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(123);
    expect(RNFS.unlink).toHaveBeenCalledWith(DOWNLOAD_PATH);
    expect(writeSetting).toHaveBeenLastCalledWith(
      BACKGROUND_DOWNLOAD_SETTING_KEY,
      '',
    );
  });

  test('系统下载记录丢失时如实报错并清理，不把半截文件当成包', async () => {
    query.mockResolvedValue(statusOf('unknown', 0));
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: false }),
    ).toEqual({
      status: 'download-failed',
      message: '系统下载记录已丢失',
    });
    expect(verifyOnly).not.toHaveBeenCalled();
  });

  test('查询桥接层本身出错时保留挂起状态，下次回前台重新附着', async () => {
    query.mockRejectedValue(new Error('原生模块调用失败'));
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: false }),
    ).toEqual({
      status: 'download-failed',
      message: '原生模块调用失败',
    });
    // 下载本身未必有问题：既不取消任务，也不清状态。
    expect(remove).not.toHaveBeenCalled();
    expect(writeSetting).toHaveBeenLastCalledWith(
      BACKGROUND_DOWNLOAD_SETTING_KEY,
      expect.stringContaining('"downloadId":123'),
    );
  });

  test('还在下载时让出 busy，挂起状态留给下次回前台继续', async () => {
    jest.useFakeTimers();
    try {
      query.mockResolvedValue(statusOf('paused', 0));
      const result = downloadUpdateInBackground(RELEASE, { wifiOnly: true });

      await jest.advanceTimersByTimeAsync(5 * 60 * 1000);
      const stillPolling = Symbol('still-polling');
      expect(await Promise.race([result, Promise.resolve(stillPolling)])).toBe(
        stillPolling,
      );

      await jest.advanceTimersByTimeAsync(60 * 60 * 1000);
      expect(await result).toEqual({ status: 'background-pending' });
      expect(remove).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  test('下载中按整包长度上报进度，不依赖系统报的总长度', async () => {
    jest.useFakeTimers();
    try {
      query
        .mockResolvedValueOnce({
          state: 'running',
          bytesWritten: 250,
          totalBytes: 0,
          reason: '',
        })
        .mockResolvedValue(statusOf('successful', TOTAL_BYTES));
      const onProgress = jest.fn();
      const result = downloadUpdateInBackground(RELEASE, {
        wifiOnly: true,
        onProgress,
      });
      await jest.advanceTimersByTimeAsync(3_000);
      expect(await result).toEqual(readyToInstall());
      expect(onProgress).toHaveBeenCalledWith({
        bytesWritten: 250,
        totalBytes: TOTAL_BYTES,
      });
    } finally {
      jest.useRealTimers();
    }
  });
});
