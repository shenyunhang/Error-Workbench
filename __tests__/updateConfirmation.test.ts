import {
  verifyDownloadedApkAndInstall,
  type DownloadedUpdate,
} from '../src/feature/update/androidUpdater';
import { downloadUpdateInBackground } from '../src/feature/update/backgroundApkDownload';
import { readAutomaticUpdatePreferences } from '../src/feature/update/automaticUpdateStorage';
import type { ReleaseInformation } from '../src/feature/update/releaseClient';
import {
  downloadApplicationUpdate,
  installDownloadedApplicationUpdate,
} from '../src/feature/update/updateFlow';

jest.mock('../src/feature/update/androidUpdater', () => ({
  verifyDownloadedApkAndInstall: jest.fn(),
}));

jest.mock('../src/feature/update/backgroundApkDownload', () => ({
  downloadUpdateInBackground: jest.fn(),
}));

jest.mock('../src/feature/update/automaticUpdateStorage', () => ({
  readAutomaticUpdatePreferences: jest.fn(),
}));

jest.mock('../src/data/database/repository', () => ({
  getSetting: jest.fn(),
  setSetting: jest.fn(),
}));

jest.mock('../src/platform/androidInstaller', () => ({
  getInstalledVersionCode: jest.fn(),
}));

jest.mock('../src/feature/settings/providerSettings', () => ({
  readReleaseCheckConfiguration: jest.fn(),
}));

const RELEASE: ReleaseInformation = {
  tagName: 'v0.7.2',
  versionCode: 33,
  versionName: '0.7.2',
  abi: 'arm64-v8a',
  apkDownloadUrl:
    'https://github.com/shenyunhang/Error-Workbench/releases/download/v0.7.2/error-workbench-0.7.2.apk',
  apkSizeBytes: 37_000_000,
  sha256: 'd'.repeat(64),
  releaseNotes: '',
  publishedAt: '2026-12-04T00:00:00Z',
};

const APK_PATH = '/external/files/update/error-workbench-install.apk';
const DOWNLOADED_UPDATE: DownloadedUpdate = {
  apkPath: APK_PATH,
  release: RELEASE,
};

const READY_RESULT = {
  status: 'ready-to-install' as const,
  downloadedUpdate: DOWNLOADED_UPDATE,
};

const downloadInBackground = downloadUpdateInBackground as jest.MockedFunction<
  typeof downloadUpdateInBackground
>;
const installEntry = verifyDownloadedApkAndInstall as jest.MockedFunction<
  typeof verifyDownloadedApkAndInstall
>;
const readPreferences = readAutomaticUpdatePreferences as jest.MockedFunction<
  typeof readAutomaticUpdatePreferences
>;

beforeEach(() => {
  jest.clearAllMocks();
  readPreferences.mockReturnValue({ downloadOnlyOnWifi: true } as never);
  downloadInBackground.mockResolvedValue(READY_RESULT);
  installEntry.mockResolvedValue({ status: 'installed' });
});

describe('下载完成与用户确认是两道独立的关口', () => {
  test('下载入口只返回待确认的包，绝不调用安装', async () => {
    const result = await downloadApplicationUpdate(RELEASE);
    expect(result).toEqual(READY_RESULT);
    expect(downloadInBackground).toHaveBeenCalledWith(
      RELEASE,
      expect.objectContaining({ wifiOnly: true }),
    );
    expect(installEntry).not.toHaveBeenCalled();
  });

  test('只有确认安装入口会重新校验并安装，参数来自待确认的包', async () => {
    expect(await installDownloadedApplicationUpdate(DOWNLOADED_UPDATE)).toEqual({
      status: 'installed',
    });
    expect(installEntry).toHaveBeenCalledTimes(1);
    expect(installEntry).toHaveBeenCalledWith(APK_PATH, RELEASE.sha256);
    expect(downloadInBackground).not.toHaveBeenCalled();
  });

  test('确认安装返回缺少权限时，结果原样交给界面保留确认卡', async () => {
    installEntry.mockResolvedValue({ status: 'permission-required' });
    expect(await installDownloadedApplicationUpdate(DOWNLOADED_UPDATE)).toEqual({
      status: 'permission-required',
    });
  });
});
