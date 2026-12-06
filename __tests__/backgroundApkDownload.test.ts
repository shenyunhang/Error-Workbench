import RNFS from 'react-native-fs';
import { getSetting, setSetting } from '../src/data/database/repository';
import {
  appendSystemDownloadChunk,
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
  BACKGROUND_DOWNLOAD_MAXIMUM_WAIT_MILLISECONDS,
  BACKGROUND_DOWNLOAD_SETTING_KEY,
  BACKGROUND_DOWNLOAD_STALL_TIMEOUT_MILLISECONDS,
  buildDownloadChunkSubPath,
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
  appendSystemDownloadChunk: jest.fn(),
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

const CHUNK_PATH = '/external/files/update/error-workbench-0.6.2.chunk.apk';
const PARTIAL_PATH = '/external/files/update/error-workbench-0.6.2.part.apk';
const FOREGROUND_APK_PATH = '/external/files/update/error-workbench-0.6.2.apk';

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
const appendChunk = appendSystemDownloadChunk as jest.MockedFunction<
  typeof appendSystemDownloadChunk
>;
const readSetting = getSetting as jest.MockedFunction<typeof getSetting>;
const writeSetting = setSetting as jest.MockedFunction<typeof setSetting>;

/** 极简的内存文件系统：只记录每个路径的字节数，够断点续传的逻辑用。 */
const fileSizes = new Map<string, number>();

function pathFromSubPath(subPath: string): string {
  return `/external/files/${subPath}`;
}

function makePending(
  overrides: Partial<PendingBackgroundDownload> = {},
): PendingBackgroundDownload {
  return {
    downloadId: 77,
    release: RELEASE,
    destinationSubPath: buildDownloadChunkSubPath(RELEASE.apkDownloadUrl),
    wifiOnly: true,
    enqueuedAt: 1_800_000_000_000,
    ...overrides,
  };
}

function statusOf(state: 'successful' | 'failed', bytesWritten: number) {
  return {
    state,
    bytesWritten,
    totalBytes: TOTAL_BYTES,
    reason: state === 'failed' ? '存储空间不足' : '',
  };
}

/** 模拟一次下载：系统下载器把 downloadedBytes 字节写进分片文件。 */
function simulateDownload(downloadedBytes: number): void {
  if (downloadedBytes > 0) {
    fileSizes.set(CHUNK_PATH, downloadedBytes);
  } else {
    fileSizes.delete(CHUNK_PATH);
  }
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
  foreground.mockResolvedValue(readyToInstall(FOREGROUND_APK_PATH));

  // 默认：一次入队就把 Range 起点之后的所有字节下完。
  enqueue.mockImplementation(async options => {
    simulateDownload(TOTAL_BYTES - options.rangeStart);
    return 123;
  });
  query.mockResolvedValue(statusOf('successful', TOTAL_BYTES));

  appendChunk.mockImplementation(async (sourceSubPath, targetSubPath) => {
    const sourcePath = pathFromSubPath(sourceSubPath);
    const targetPath = pathFromSubPath(targetSubPath);
    const merged =
      (fileSizes.get(targetPath) ?? 0) + (fileSizes.get(sourcePath) ?? 0);
    fileSizes.delete(sourcePath);
    fileSizes.set(targetPath, merged);
    return merged;
  });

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
    ).toEqual(readyToInstall(FOREGROUND_APK_PATH));
    expect(foreground).toHaveBeenCalledWith(RELEASE, onProgress);
    expect(enqueue).not.toHaveBeenCalled();
    expect(verifyAndInstall).not.toHaveBeenCalled();
  });

  test('首次入队后成功：先搬迁、再移除记录、最后只校验，绝不唤起安装器', async () => {
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: true }),
    ).toEqual(readyToInstall());

    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        url: RELEASE.apkDownloadUrl,
        destinationSubPath: 'update/error-workbench-0.6.2.chunk.apk',
        wifiOnly: true,
        rangeStart: 0,
        description: '下载完成后回到 App 会提示确认安装',
      }),
    );
    expect(query).toHaveBeenCalledWith(123);
    // DownloadManager.remove() 会删掉自己写的文件：搬迁必须发生在 remove 之后
    // 也无所谓——半成品文件不归系统下载器管——但校验必须对着最终路径做。
    expect(RNFS.moveFile).toHaveBeenCalledWith(
      PARTIAL_PATH,
      INSTALLABLE_UPDATE_APK_PATH,
    );
    expect(remove).toHaveBeenCalledWith(123);
    expect(remove.mock.invocationCallOrder[0]).toBeLessThan(
      verifyOnly.mock.invocationCallOrder[0],
    );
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

  test('搬迁失败时直接从半成品路径进入待确认', async () => {
    (RNFS.moveFile as jest.Mock).mockRejectedValue(new Error('搬迁失败'));
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: true }),
    ).toEqual(readyToInstall(PARTIAL_PATH));
    expect(verifyOnly).toHaveBeenCalledWith(PARTIAL_PATH, RELEASE.sha256);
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
    // 进程被回收前系统已经把分片下完了。
    simulateDownload(TOTAL_BYTES);
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: false }),
    ).toEqual(readyToInstall());
    expect(enqueue).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledWith(77);
    expect(remove).toHaveBeenCalledWith(77);
    expect(verifyAndInstall).not.toHaveBeenCalled();
  });

  test('挂起的是旧版本时取消旧任务、删掉旧版本的分片与半成品再重新入队', async () => {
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
          destinationSubPath: 'update/error-workbench-0.6.1.chunk.apk',
        }),
      ),
    );
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: true }),
    ).toEqual(readyToInstall());
    expect(remove).toHaveBeenCalledWith(77);
    expect(RNFS.unlink).toHaveBeenCalledWith(
      '/external/files/update/error-workbench-0.6.1.chunk.apk',
    );
    expect(RNFS.unlink).toHaveBeenCalledWith(
      '/external/files/update/error-workbench-0.6.1.part.apk',
    );
    expect(enqueue).toHaveBeenCalledTimes(1);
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
    ).toEqual(readyToInstall(FOREGROUND_APK_PATH));
    expect(foreground).toHaveBeenCalled();
  });
});

describe('断点续传：失败不丢进度，下一次从已下载的字节继续', () => {
  test('中途失败后保留半成品，并带 Range 从断点继续下载', async () => {
    query
      .mockResolvedValueOnce(statusOf('failed', 400))
      .mockResolvedValue(statusOf('successful', 600));
    enqueue
      .mockImplementationOnce(async () => {
        simulateDownload(400);
        return 111;
      })
      .mockImplementationOnce(async options => {
        simulateDownload(TOTAL_BYTES - options.rangeStart);
        return 222;
      });

    const onProgress = jest.fn();
    expect(
      await downloadUpdateInBackground(RELEASE, {
        wifiOnly: false,
        onProgress,
      }),
    ).toEqual(readyToInstall());

    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(enqueue).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ rangeStart: 0 }),
    );
    // 关键：第二次从 400 字节处续传，而不是从 0 重下。
    expect(enqueue).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        rangeStart: 400,
        description: '从断点继续下载，完成后回到 App 会提示确认安装',
      }),
    );
    // 失败分片里的 400 字节被并进半成品：第二轮只下了 600 字节就凑满整包。
    expect(appendChunk).toHaveBeenCalledWith(
      'update/error-workbench-0.6.2.chunk.apk',
      'update/error-workbench-0.6.2.part.apk',
    );
    expect(fileSizes.get(INSTALLABLE_UPDATE_APK_PATH)).toBe(TOTAL_BYTES);
  });

  test('半成品还空着时直接把分片改名过去，不做整包拷贝', async () => {
    query.mockResolvedValue(statusOf('successful', TOTAL_BYTES));
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: true }),
    ).toEqual(readyToInstall());
    expect(RNFS.moveFile).toHaveBeenCalledWith(CHUNK_PATH, PARTIAL_PATH);
    expect(appendChunk).not.toHaveBeenCalled();
  });

  test('服务端忽略 Range 回整包时整体替换半成品，不拼成双倍长度', async () => {
    query
      .mockResolvedValueOnce(statusOf('failed', 400))
      .mockResolvedValue(statusOf('successful', TOTAL_BYTES));
    enqueue
      .mockImplementationOnce(async () => {
        simulateDownload(400);
        return 111;
      })
      .mockImplementationOnce(async () => {
        // 忽略 Range：又把整包发了一遍。
        simulateDownload(TOTAL_BYTES);
        return 222;
      });

    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: false }),
    ).toEqual(readyToInstall());
    expect(appendChunk).not.toHaveBeenCalled();
    expect(RNFS.moveFile).toHaveBeenCalledWith(CHUNK_PATH, PARTIAL_PATH);
    expect(fileSizes.get(INSTALLABLE_UPDATE_APK_PATH)).toBe(TOTAL_BYTES);
  });

  test('连续三次一个字节都没下到才放弃，并保留失败原因', async () => {
    query.mockResolvedValue(statusOf('failed', 0));
    enqueue.mockImplementation(async () => {
      simulateDownload(0);
      return 111;
    });

    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: false }),
    ).toEqual({
      status: 'download-failed',
      message: '系统下载失败：存储空间不足',
    });
    expect(enqueue).toHaveBeenCalledTimes(3);
    expect(writeSetting).toHaveBeenLastCalledWith(
      BACKGROUND_DOWNLOAD_SETTING_KEY,
      '',
    );
  });

  test('半成品已经攒够完整长度时直接定稿，不再入队', async () => {
    fileSizes.set(PARTIAL_PATH, TOTAL_BYTES);
    expect(
      await downloadUpdateInBackground(RELEASE, { wifiOnly: true }),
    ).toEqual(readyToInstall());
    expect(enqueue).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
    expect(RNFS.moveFile).toHaveBeenCalledWith(
      PARTIAL_PATH,
      INSTALLABLE_UPDATE_APK_PATH,
    );
  });
});

describe('系统下载器不肯收尾时，按已落盘的字节数自己收尾', () => {
  /** 让 App 的轮询在假时间里跑满 duration 毫秒。 */
  async function runPollingFor(duration: number): Promise<void> {
    await jest.advanceTimersByTimeAsync(duration);
  }

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('分片字节已到齐却一直 running：停滞超时后照常合并、校验、进入待确认', async () => {
    // MIUI 把 AOSP 的 DownloadThread 换成了迅雷内核，它从 Content-Range 里取
    // 整包长度当本次任务目标，带 Range 的分片永远到不了，状态恒为 running。
    fileSizes.set(PARTIAL_PATH, 400);
    enqueue.mockImplementation(async options => {
      simulateDownload(TOTAL_BYTES - options.rangeStart);
      return 333;
    });
    query.mockResolvedValue({
      state: 'running',
      bytesWritten: 600,
      // 上报的是整包长度，而不是这一段应有的 600：这就是迅雷内核的病根。
      totalBytes: TOTAL_BYTES,
      reason: '',
    });

    const result = downloadUpdateInBackground(RELEASE, { wifiOnly: false });
    await runPollingFor(BACKGROUND_DOWNLOAD_STALL_TIMEOUT_MILLISECONDS + 2_000);

    expect(await result).toEqual(readyToInstall());
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ rangeStart: 400 }),
    );
    // 还在 running 的任务也要清掉，否则迅雷内核会把这一段再下一遍。
    expect(remove).toHaveBeenCalledWith(333);
    expect(fileSizes.get(INSTALLABLE_UPDATE_APK_PATH)).toBe(TOTAL_BYTES);
  });

  test('卡住时字节还不够：当成失败，下一轮从新的断点继续', async () => {
    enqueue
      .mockImplementationOnce(async () => {
        simulateDownload(300);
        return 111;
      })
      .mockImplementationOnce(async options => {
        simulateDownload(TOTAL_BYTES - options.rangeStart);
        return 222;
      });
    query.mockImplementation(async downloadId =>
      downloadId === 111
        ? { state: 'running', bytesWritten: 300, totalBytes: TOTAL_BYTES, reason: '' }
        : statusOf('successful', 700),
    );

    const result = downloadUpdateInBackground(RELEASE, { wifiOnly: false });
    await runPollingFor(BACKGROUND_DOWNLOAD_STALL_TIMEOUT_MILLISECONDS + 2_000);

    expect(await result).toEqual(readyToInstall());
    expect(enqueue).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ rangeStart: 300 }),
    );
    expect(fileSizes.get(INSTALLABLE_UPDATE_APK_PATH)).toBe(TOTAL_BYTES);
  });

  test('暂停等 WiFi 不算卡住，挂起状态留给下次回前台继续', async () => {
    query.mockResolvedValue({
      state: 'paused',
      bytesWritten: 0,
      totalBytes: TOTAL_BYTES,
      reason: '等待 WiFi',
    });

    const result = downloadUpdateInBackground(RELEASE, { wifiOnly: true });
    await runPollingFor(BACKGROUND_DOWNLOAD_STALL_TIMEOUT_MILLISECONDS * 3);

    // 轮询窗口还没用尽，下载仍挂在系统里：这一步不该有任何结论。
    const stillPolling = Symbol('still-polling');
    expect(
      await Promise.race([result, Promise.resolve(stillPolling)]),
    ).toBe(stillPolling);
    expect(remove).not.toHaveBeenCalled();

    // 跑满整个前台轮询窗口后让出 busy，状态保留。
    await runPollingFor(BACKGROUND_DOWNLOAD_MAXIMUM_WAIT_MILLISECONDS);
    expect(await result).toEqual({ status: 'background-pending' });
  });
});
