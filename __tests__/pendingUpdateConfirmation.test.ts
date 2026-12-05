import { getSetting, setSetting } from '../src/data/database/repository';
import type { DownloadedUpdate } from '../src/feature/update/androidUpdater';
import {
  parsePendingUpdateConfirmation,
  PENDING_UPDATE_CONFIRMATION_SETTING_KEY,
  readPendingUpdateConfirmation,
  serializePendingUpdateConfirmation,
  writePendingUpdateConfirmation,
} from '../src/feature/update/pendingUpdateConfirmation';
import type { ReleaseInformation } from '../src/feature/update/releaseClient';

jest.mock('../src/data/database/repository', () => ({
  getSetting: jest.fn(),
  setSetting: jest.fn(),
}));

const readSetting = getSetting as jest.MockedFunction<typeof getSetting>;
const writeSetting = setSetting as jest.MockedFunction<typeof setSetting>;

const RELEASE: ReleaseInformation = {
  tagName: 'v0.8.6',
  versionCode: 40,
  versionName: '0.8.6',
  abi: 'arm64-v8a',
  apkDownloadUrl:
    'https://github.com/shenyunhang/Error-Workbench/releases/download/v0.8.6/error-workbench-0.8.6-arm64-v8a.apk',
  apkSizeBytes: 37_800_000,
  sha256: 'c'.repeat(64),
  releaseNotes: '',
  publishedAt: '2026-12-05T00:00:00Z',
};

const CONFIRMATION: DownloadedUpdate = {
  apkPath: '/external/files/update/error-workbench-install.apk',
  release: RELEASE,
};

beforeEach(() => {
  jest.clearAllMocks();
  readSetting.mockReturnValue(null);
});

describe('待确认的更新包落盘后，每次打开 App 都能恢复出来', () => {
  test('写入的键以 local_ 开头，不参与局域网同步', () => {
    expect(PENDING_UPDATE_CONFIRMATION_SETTING_KEY.startsWith('local_')).toBe(
      true,
    );
  });

  test('序列化后再解析能原样还原', () => {
    expect(
      parsePendingUpdateConfirmation(
        serializePendingUpdateConfirmation(CONFIRMATION),
      ),
    ).toEqual(CONFIRMATION);
  });

  test('读写走的是同一个设置键', () => {
    writePendingUpdateConfirmation(CONFIRMATION);
    expect(writeSetting).toHaveBeenCalledWith(
      PENDING_UPDATE_CONFIRMATION_SETTING_KEY,
      serializePendingUpdateConfirmation(CONFIRMATION),
    );

    readSetting.mockReturnValue(
      serializePendingUpdateConfirmation(CONFIRMATION),
    );
    expect(readPendingUpdateConfirmation()).toEqual(CONFIRMATION);
  });

  test('清除时写空串，下次读到的是没有待确认的包', () => {
    writePendingUpdateConfirmation(null);
    expect(writeSetting).toHaveBeenCalledWith(
      PENDING_UPDATE_CONFIRMATION_SETTING_KEY,
      '',
    );
    readSetting.mockReturnValue('');
    expect(readPendingUpdateConfirmation()).toBeNull();
  });

  test('v0.8.6 之前写下的记录缺 abi 与 apkSizeBytes，仍要能恢复', () => {
    const legacy = JSON.stringify({
      apkPath: CONFIRMATION.apkPath,
      release: {
        tagName: 'v0.8.5',
        versionCode: 39,
        versionName: '0.8.5',
        apkDownloadUrl:
          'https://github.com/shenyunhang/Error-Workbench/releases/download/v0.8.5/error-workbench-0.8.5.apk',
        sha256: 'e'.repeat(64),
        releaseNotes: '',
        publishedAt: '2026-12-04T00:00:00Z',
      },
    });
    const parsed = parsePendingUpdateConfirmation(legacy);
    expect(parsed).not.toBeNull();
    expect(parsed?.release.abi).toBe('');
    expect(parsed?.release.apkSizeBytes).toBe(0);
    expect(parsed?.release.versionCode).toBe(39);
  });

  test('坏 JSON、缺字段、含路径穿越的记录一律当作没有待确认的包', () => {
    for (const value of [
      null,
      undefined,
      '',
      '   ',
      '{',
      '[]',
      '"text"',
      JSON.stringify({ release: RELEASE }),
      JSON.stringify({ apkPath: '', release: RELEASE }),
      JSON.stringify({ apkPath: '/a/../b.apk', release: RELEASE }),
      JSON.stringify({ apkPath: CONFIRMATION.apkPath }),
      JSON.stringify({
        apkPath: CONFIRMATION.apkPath,
        release: { ...RELEASE, versionCode: 'forty' },
      }),
    ]) {
      expect(parsePendingUpdateConfirmation(value)).toBeNull();
    }
  });
});
