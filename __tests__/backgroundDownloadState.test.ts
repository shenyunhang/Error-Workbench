import {
  BACKGROUND_DOWNLOAD_SETTING_KEY,
  BACKGROUND_DOWNLOAD_STALL_TIMEOUT_MILLISECONDS,
  BACKGROUND_DOWNLOAD_SUBDIRECTORY,
  buildDownloadChunkSubPath,
  buildPartialDownloadSubPath,
  describeBackgroundDownloadFailure,
  extractApkFileName,
  hasBackgroundDownloadStalled,
  hasReceivedAllRequestedBytes,
  normalizeReleaseInformation,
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
  abi: 'arm64-v8a',
  apkDownloadUrl:
    'https://github.com/shenyunhang/Error-Workbench/releases/download/v0.6.2/error-workbench-0.6.2.apk',
  apkSizeBytes: 37_000_000,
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
    destinationSubPath: buildDownloadChunkSubPath(RELEASE.apkDownloadUrl),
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
    expect(buildDownloadChunkSubPath(RELEASE.apkDownloadUrl)).toBe(
      'update/error-workbench-0.6.2.chunk.apk',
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

describe('断点续传用到的两个文件路径', () => {
  const url =
    'https://github.com/shenyunhang/Error-Workbench/releases/download/v0.8.6/error-workbench-0.8.6-arm64-v8a.apk';

  test('分片与半成品分属两个文件，且都在 update/ 目录下', () => {
    expect(buildDownloadChunkSubPath(url)).toBe(
      'update/error-workbench-0.8.6-arm64-v8a.chunk.apk',
    );
    expect(buildPartialDownloadSubPath(url)).toBe(
      'update/error-workbench-0.8.6-arm64-v8a.part.apk',
    );
    expect(buildDownloadChunkSubPath(url)).not.toBe(
      buildPartialDownloadSubPath(url),
    );
  });

  test('两个路径都以 .apk 结尾，才能通过原生层的文件名白名单', () => {
    expect(buildDownloadChunkSubPath(url).endsWith('.apk')).toBe(true);
    expect(buildPartialDownloadSubPath(url).endsWith('.apk')).toBe(true);
  });

  test('URL 里的文件名不合法时退回统一的兜底名，不把奇怪字符带进文件系统', () => {
    const hostile = 'https://example.invalid/../../etc/passwd';
    expect(buildPartialDownloadSubPath(hostile)).toBe(
      `${BACKGROUND_DOWNLOAD_SUBDIRECTORY}/error-workbench-update.part.apk`,
    );
  });
});

describe('Release 信息的向后兼容解析', () => {
  test('v0.8.6 之前写下的状态缺 abi 与 apkSizeBytes，仍要能恢复出在途进度', () => {
    const legacy = {
      tagName: 'v0.8.5',
      versionCode: 39,
      versionName: '0.8.5',
      apkDownloadUrl:
        'https://github.com/shenyunhang/Error-Workbench/releases/download/v0.8.5/error-workbench-0.8.5.apk',
      sha256: 'e'.repeat(64),
      releaseNotes: '',
      publishedAt: '2026-12-04T00:00:00Z',
    };
    expect(normalizeReleaseInformation(legacy)).toEqual({
      ...legacy,
      abi: '',
      apkSizeBytes: 0,
    });
  });

  test('负数或非数字的 apkSizeBytes 归一成 0，按长度未知处理', () => {
    for (const size of [-1, 0, Number.NaN, '37000000', null]) {
      expect(
        normalizeReleaseInformation({ ...RELEASE, apkSizeBytes: size })
          ?.apkSizeBytes,
      ).toBe(0);
    }
  });

  test('缺必填字段或类型不对时返回 null', () => {
    for (const value of [
      null,
      undefined,
      'text',
      {},
      { ...RELEASE, versionCode: '39' },
      { ...RELEASE, sha256: 42 },
    ]) {
      expect(normalizeReleaseInformation(value)).toBeNull();
    }
  });
});

describe('下载停滞与「字节其实已到齐」的判定', () => {
  const stalled = BACKGROUND_DOWNLOAD_STALL_TIMEOUT_MILLISECONDS;

  test('running 状态下超过容忍时长没有新字节才算卡住', () => {
    expect(
      hasBackgroundDownloadStalled({
        state: 'running',
        millisecondsSinceLastProgress: stalled,
      }),
    ).toBe(true);
    expect(
      hasBackgroundDownloadStalled({
        state: 'running',
        millisecondsSinceLastProgress: stalled - 1,
      }),
    ).toBe(false);
  });

  test('排队和暂停本来就不该前进，再久也不算卡住', () => {
    for (const state of ['pending', 'paused'] as const) {
      expect(
        hasBackgroundDownloadStalled({
          state,
          millisecondsSinceLastProgress: stalled * 10,
        }),
      ).toBe(false);
    }
  });

  test('半成品加上这一轮的字节够整包长度就算到齐', () => {
    // MIUI 迅雷内核的实况：整包 38138002，半成品 30000000，分片下满 8138002
    // 之后状态恒为 running，必须靠字节数收尾。
    expect(
      hasReceivedAllRequestedBytes({
        alreadyDownloadedBytes: 30_000_000,
        chunkBytesWritten: 8_138_002,
        expectedTotalBytes: 38_138_002,
      }),
    ).toBe(true);
    expect(
      hasReceivedAllRequestedBytes({
        alreadyDownloadedBytes: 30_000_000,
        chunkBytesWritten: 8_138_001,
        expectedTotalBytes: 38_138_002,
      }),
    ).toBe(false);
  });

  test('整包长度未知时不做这个判断，老老实实按失败重来', () => {
    expect(
      hasReceivedAllRequestedBytes({
        alreadyDownloadedBytes: 30_000_000,
        chunkBytesWritten: 8_138_002,
        expectedTotalBytes: 0,
      }),
    ).toBe(false);
  });
});
