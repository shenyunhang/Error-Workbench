/**
 * update/ 目录的清理。
 *
 * 这条链路是真机实测发现的：下载目录堆了 494 MiB 历史安装包，
 * 因为唯一的清理函数没有任何调用方，而前台回退下载按「一个版本一个文件名」写盘。
 * 这里既测底层的白名单删除，也测编排层算出来的保留名单对不对。
 */
import RNFS from 'react-native-fs';
import { getSetting } from '../src/data/database/repository';
import { removeSystemDownload } from '../src/platform/systemDownloadManager';
import { pruneStaleUpdateApks } from '../src/feature/update/androidUpdater';
import {
  discardObsoletePendingDownload,
  isStoredUpdateObsolete,
  isStoredUpdateObsoleteNow,
  pruneStaleUpdateDownloads,
} from '../src/feature/update/updateFlow';
import {
  BACKGROUND_DOWNLOAD_SETTING_KEY,
  serializePendingBackgroundDownload,
  type PendingBackgroundDownload,
} from '../src/feature/update/backgroundDownloadState';
import {
  PENDING_UPDATE_CONFIRMATION_SETTING_KEY,
  serializePendingUpdateConfirmation,
} from '../src/feature/update/pendingUpdateConfirmation';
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
    exists: jest.fn(async () => true),
    readDir: jest.fn(async () => []),
    downloadFile: jest.fn(),
  },
}));

jest.mock('../src/data/database/repository', () => ({
  getSetting: jest.fn(() => null),
  setSetting: jest.fn(),
}));

jest.mock('../src/platform/androidInstaller', () => ({
  getInstalledVersionCode: jest.fn(async () => 1),
  getNetworkConnectionType: jest.fn(async () => 'wifi'),
  canInstallUnknownSources: jest.fn(async () => true),
  installApk: jest.fn(async () => undefined),
  openUnknownSourcesSettings: jest.fn(),
}));

jest.mock('../src/platform/systemDownloadManager', () => ({
  isSystemDownloadManagerAvailable: jest.fn(() => true),
  enqueueSystemDownload: jest.fn(),
  querySystemDownload: jest.fn(),
  removeSystemDownload: jest.fn(async () => true),
  getSupportedDeviceAbis: jest.fn(async () => ['arm64-v8a']),
}));

jest.mock('../src/feature/settings/providerSettings', () => ({
  readReleaseCheckConfiguration: jest.fn(async () => ({})),
}));

const UPDATE_DIRECTORY = '/external/files/update';

const RELEASE: ReleaseInformation = {
  tagName: 'v0.8.7',
  versionCode: 59,
  versionName: '0.8.7',
  abi: 'arm64-v8a',
  apkDownloadUrl:
    'https://github.com/shenyunhang/Error-Workbench/releases/download/v0.8.7/error-workbench-0.8.7-arm64-v8a.apk',
  apkSizeBytes: 38_000_000,
  sha256: 'a'.repeat(64),
  releaseNotes: '',
  publishedAt: '2026-12-06T00:00:00Z',
};

interface FakeDirectoryEntry {
  name: string;
  path: string;
  size: number;
}

function entry(name: string, size: number): FakeDirectoryEntry {
  return { name, path: `${UPDATE_DIRECTORY}/${name}`, size };
}

const exists = RNFS.exists as jest.MockedFunction<typeof RNFS.exists>;
const unlink = RNFS.unlink as jest.MockedFunction<typeof RNFS.unlink>;
const readDir = RNFS.readDir as unknown as jest.MockedFunction<
  (path: string) => Promise<FakeDirectoryEntry[]>
>;
const readSetting = getSetting as jest.MockedFunction<typeof getSetting>;

function listDirectory(entries: FakeDirectoryEntry[]): void {
  readDir.mockResolvedValue(entries);
}

function unlinkedPaths(): string[] {
  return unlink.mock.calls.map(call => call[0]);
}

beforeEach(() => {
  jest.clearAllMocks();
  exists.mockResolvedValue(true);
  unlink.mockResolvedValue(undefined);
  readDir.mockResolvedValue([]);
  readSetting.mockReturnValue(null);
});

describe('pruneStaleUpdateApks', () => {
  it('删除不在保留名单里的安装包并返回释放字节数', async () => {
    listDirectory([
      entry('error-workbench-0.2.0.apk', 119_375_340),
      entry('error-workbench-0.6.2.apk', 1_781_786),
      entry('error-workbench-install.apk', 38_135_994),
    ]);

    const freedBytes = await pruneStaleUpdateApks([
      'error-workbench-install.apk',
    ]);

    expect(freedBytes).toBe(119_375_340 + 1_781_786);
    expect(unlinkedPaths()).toEqual([
      `${UPDATE_DIRECTORY}/error-workbench-0.2.0.apk`,
      `${UPDATE_DIRECTORY}/error-workbench-0.6.2.apk`,
    ]);
  });

  it('不碰非 .apk 文件', async () => {
    listDirectory([
      entry('version.json', 512),
      entry('error-workbench-0.2.0.apk', 100),
    ]);

    await pruneStaleUpdateApks([]);

    expect(unlinkedPaths()).toEqual([
      `${UPDATE_DIRECTORY}/error-workbench-0.2.0.apk`,
    ]);
  });

  it('目录不存在时什么都不做', async () => {
    exists.mockResolvedValue(false);

    await expect(pruneStaleUpdateApks([])).resolves.toBe(0);
    expect(readDir).not.toHaveBeenCalled();
    expect(unlink).not.toHaveBeenCalled();
  });

  it('readDir 失败时安静返回 0，不把异常冒泡到启动流程', async () => {
    readDir.mockRejectedValue(new Error('权限不足'));

    await expect(pruneStaleUpdateApks([])).resolves.toBe(0);
    expect(unlink).not.toHaveBeenCalled();
  });

  it('单个文件删不掉不影响其余清理，失败的不计入释放字节', async () => {
    listDirectory([
      entry('locked.apk', 500),
      entry('error-workbench-0.2.0.apk', 100),
    ]);
    unlink.mockRejectedValueOnce(new Error('文件被占用'));

    const freedBytes = await pruneStaleUpdateApks([]);

    expect(freedBytes).toBe(100);
    expect(unlinkedPaths()).toHaveLength(2);
  });
});

describe('pruneStaleUpdateDownloads', () => {
  it('没有待确认包也没有在途下载时清空整个目录', async () => {
    listDirectory([
      entry('error-workbench-install.apk', 38_135_994),
      entry('error-workbench-0.8.7-arm64-v8a.part.apk', 1_000),
    ]);

    const freedBytes = await pruneStaleUpdateDownloads();

    expect(freedBytes).toBe(38_135_994 + 1_000);
    expect(unlinkedPaths()).toHaveLength(2);
  });

  it('保留待确认的安装包', async () => {
    readSetting.mockImplementation(key =>
      key === PENDING_UPDATE_CONFIRMATION_SETTING_KEY
        ? serializePendingUpdateConfirmation({
            apkPath: `${UPDATE_DIRECTORY}/error-workbench-install.apk`,
            release: RELEASE,
          })
        : null,
    );
    listDirectory([
      entry('error-workbench-install.apk', 38_135_994),
      entry('error-workbench-0.2.0.apk', 119_375_340),
    ]);

    const freedBytes = await pruneStaleUpdateDownloads();

    expect(freedBytes).toBe(119_375_340);
    expect(unlinkedPaths()).toEqual([
      `${UPDATE_DIRECTORY}/error-workbench-0.2.0.apk`,
    ]);
  });

  it('保留在途下载正在写的那个文件，否则会把下到一半的包删掉', async () => {
    const pending: PendingBackgroundDownload = {
      downloadId: 12,
      release: RELEASE,
      destinationSubPath: 'update/error-workbench-0.8.7-arm64-v8a.apk',
      wifiOnly: false,
      enqueuedAt: 1_000,
    };
    readSetting.mockImplementation(key =>
      key === BACKGROUND_DOWNLOAD_SETTING_KEY
        ? serializePendingBackgroundDownload(pending)
        : null,
    );
    listDirectory([
      entry('error-workbench-0.8.7-arm64-v8a.apk', 20_000_000),
      entry('error-workbench-0.6.2.apk', 1_781_786),
    ]);

    const freedBytes = await pruneStaleUpdateDownloads();

    expect(freedBytes).toBe(1_781_786);
    expect(unlinkedPaths()).toEqual([
      `${UPDATE_DIRECTORY}/error-workbench-0.6.2.apk`,
    ]);
  });

  it('v0.8.8 及更早留下的 .chunk.apk 与 .part.apk 不再保留，冷启动就清掉', async () => {
    const pending: PendingBackgroundDownload = {
      downloadId: 12,
      release: RELEASE,
      destinationSubPath: 'update/error-workbench-0.8.7-arm64-v8a.apk',
      wifiOnly: false,
      enqueuedAt: 1_000,
    };
    readSetting.mockImplementation(key =>
      key === BACKGROUND_DOWNLOAD_SETTING_KEY
        ? serializePendingBackgroundDownload(pending)
        : null,
    );
    listDirectory([
      entry('error-workbench-0.8.7-arm64-v8a.apk', 20_000_000),
      entry('error-workbench-0.8.7-arm64-v8a.chunk.apk', 8_138_002),
      entry('error-workbench-0.8.7-arm64-v8a.part.apk', 30_000_000),
    ]);

    const freedBytes = await pruneStaleUpdateDownloads();

    expect(freedBytes).toBe(8_138_002 + 30_000_000);
    expect(unlinkedPaths()).toEqual([
      `${UPDATE_DIRECTORY}/error-workbench-0.8.7-arm64-v8a.chunk.apk`,
      `${UPDATE_DIRECTORY}/error-workbench-0.8.7-arm64-v8a.part.apk`,
    ]);
  });
});

describe('作废已经没有意义的挂起下载', () => {
  function storePending(versionCode: number): void {
    readSetting.mockImplementation(key => {
      if (key === BACKGROUND_DOWNLOAD_SETTING_KEY) {
        return serializePendingBackgroundDownload({
          downloadId: 12,
          release: { ...RELEASE, versionCode },
          destinationSubPath: 'update/error-workbench-0.8.7-arm64-v8a.apk',
          wifiOnly: false,
          enqueuedAt: 1_000,
        });
      }
      if (key === 'current_version_code') {
        return '60';
      }
      return null;
    });
  }

  it('记录指向的版本不比已装版本新时取消任务、清状态、删残包', async () => {
    // App 升级后挂起状态不会自动消失：继续下完只会弹出一张装不上的降级确认卡。
    storePending(59);

    await expect(discardObsoletePendingDownload()).resolves.toBe(true);
    expect(removeSystemDownload).toHaveBeenCalledWith(12);
    expect(unlinkedPaths()).toEqual([
      `${UPDATE_DIRECTORY}/error-workbench-0.8.7-arm64-v8a.apk`,
    ]);
  });

  it('记录指向更高版本时原样保留，让它继续下', async () => {
    storePending(61);

    await expect(discardObsoletePendingDownload()).resolves.toBe(false);
    expect(removeSystemDownload).not.toHaveBeenCalled();
    expect(unlink).not.toHaveBeenCalled();
  });

  it('没有挂起记录时什么都不做', async () => {
    await expect(discardObsoletePendingDownload()).resolves.toBe(false);
    expect(removeSystemDownload).not.toHaveBeenCalled();
  });
});

describe('isStoredUpdateObsolete', () => {
  it('版本号低于或等于已装版本即作废', () => {
    for (const releaseVersionCode of [58, 59, 60]) {
      expect(
        isStoredUpdateObsolete({
          releaseVersionCode,
          installedVersionCode: 60,
          skippedVersionCode: 0,
        }),
      ).toBe(true);
    }
  });

  it('用户已经跳过的版本也作废', () => {
    expect(
      isStoredUpdateObsolete({
        releaseVersionCode: 61,
        installedVersionCode: 60,
        skippedVersionCode: 61,
      }),
    ).toBe(true);
  });

  it('更高且未被跳过的版本保留', () => {
    expect(
      isStoredUpdateObsolete({
        releaseVersionCode: 61,
        installedVersionCode: 60,
        skippedVersionCode: 59,
      }),
    ).toBe(false);
  });
});

describe('isStoredUpdateObsoleteNow', () => {
  // 待确认安装包的恢复也走这一支：升级之后那条记录指向的版本可能已经过时。
  it('按本机已装版本判断，低于或等于即作废', () => {
    readSetting.mockImplementation(key =>
      key === 'current_version_code' ? '60' : null,
    );
    expect(isStoredUpdateObsoleteNow(60)).toBe(true);
    expect(isStoredUpdateObsoleteNow(61)).toBe(false);
  });

  it('读不到已装版本时按 1 处理，不把真正的新版本误判成过时', () => {
    readSetting.mockReturnValue(null);
    expect(isStoredUpdateObsoleteNow(59)).toBe(false);
    expect(isStoredUpdateObsoleteNow(1)).toBe(true);
  });
});
