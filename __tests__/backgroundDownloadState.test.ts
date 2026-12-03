import {
  BACKGROUND_DOWNLOAD_SETTING_KEY,
  BACKGROUND_DOWNLOAD_SUBDIRECTORY,
  buildDestinationSubPath,
  describeBackgroundDownloadFailure,
  extractApkFileName,
  isBackgroundDownloadActive,
  parsePendingBackgroundDownload,
  serializePendingBackgroundDownload,
  shouldReusePendingDownload,
  type PendingBackgroundDownload,
} from '../src/feature/update/backgroundDownloadState';
import type { ReleaseInformation } from '../src/feature/update/releaseClient';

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

describe('更新包文件名与目标路径', () => {
  test('从 Release 下载 URL 取出 APK 文件名', () => {
    expect(extractApkFileName(RELEASE.apkDownloadUrl)).toBe(
      'error-workbench-0.6.2.apk',
    );
    expect(buildDestinationSubPath(RELEASE.apkDownloadUrl)).toBe(
      'update/error-workbench-0.6.2.apk',
    );
  });

  test('忽略查询串，非法字符与路径穿越一律回退到固定文件名', () => {
    expect(
      extractApkFileName('https://example.com/a/error-workbench-1.0.apk?x=1'),
    ).toBe('error-workbench-1.0.apk');
    expect(extractApkFileName('https://example.com/../../evil.apk')).toBe(
      'evil.apk',
    );
    expect(extractApkFileName('https://example.com/..evil.apk')).toBe(
      'error-workbench-update.apk',
    );
    expect(extractApkFileName('https://example.com/readme.txt')).toBe(
      'error-workbench-update.apk',
    );
    expect(extractApkFileName('https://example.com/a b.apk')).toBe(
      'error-workbench-update.apk',
    );
  });

  test('状态键使用 local_ 前缀，不参与局域网同步', () => {
    expect(BACKGROUND_DOWNLOAD_SETTING_KEY.startsWith('local_')).toBe(true);
    expect(BACKGROUND_DOWNLOAD_SUBDIRECTORY).toBe('update');
  });
});

describe('挂起下载状态的序列化', () => {
  test('合法状态可完整往返', () => {
    const pending = makePending();
    expect(
      parsePendingBackgroundDownload(serializePendingBackgroundDownload(pending)),
    ).toEqual(pending);
  });

  test('空值、坏 JSON 与非对象返回 null', () => {
    for (const value of [null, undefined, '', '   ', 'not-json', '[]', '42']) {
      expect(parsePendingBackgroundDownload(value)).toBeNull();
    }
  });

  test('缺字段、非法 id 与路径穿越都会丢弃状态', () => {
    const pending = makePending();
    expect(
      parsePendingBackgroundDownload(
        JSON.stringify({ ...pending, release: { tagName: 'v0.6.2' } }),
      ),
    ).toBeNull();
    expect(
      parsePendingBackgroundDownload(JSON.stringify({ ...pending, downloadId: 0 })),
    ).toBeNull();
    expect(
      parsePendingBackgroundDownload(
        JSON.stringify({ ...pending, destinationSubPath: 'update/../../x.apk' }),
      ),
    ).toBeNull();
    expect(
      parsePendingBackgroundDownload(
        JSON.stringify({ ...pending, destinationSubPath: 'downloads/x.apk' }),
      ),
    ).toBeNull();
    expect(
      parsePendingBackgroundDownload(JSON.stringify({ ...pending, wifiOnly: 'yes' })),
    ).toBeNull();
  });
});

describe('挂起下载能否复用', () => {
  test('同一 versionCode / sha256 / URL 才复用', () => {
    const pending = makePending();
    expect(shouldReusePendingDownload(pending, RELEASE)).toBe(true);
    expect(
      shouldReusePendingDownload(pending, {
        ...RELEASE,
        apkDownloadUrl: 'https://example.com/other.apk',
      }),
    ).toBe(false);
    expect(
      shouldReusePendingDownload(pending, { ...RELEASE, sha256: 'b'.repeat(64) }),
    ).toBe(false);
    expect(
      shouldReusePendingDownload(pending, { ...RELEASE, versionCode: 28 }),
    ).toBe(false);
  });

  test('pending / running / paused 都算仍在下载，成功与失败不算', () => {
    for (const state of ['pending', 'running', 'paused'] as const) {
      expect(isBackgroundDownloadActive(state)).toBe(true);
    }
    for (const state of ['successful', 'failed', 'unknown'] as const) {
      expect(isBackgroundDownloadActive(state)).toBe(false);
    }
  });

  test('失败原因带系统原因码文案，记录丢失单独提示', () => {
    expect(describeBackgroundDownloadFailure('failed', '存储空间不足')).toContain(
      '存储空间不足',
    );
    expect(describeBackgroundDownloadFailure('unknown', '')).toContain(
      '下载记录已丢失',
    );
  });
});
