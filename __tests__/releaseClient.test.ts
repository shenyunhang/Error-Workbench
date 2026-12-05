import {
  checkLatestRelease,
  GITEE_API_BASE_URL,
  RELEASE_METADATA_ASSET_NAME,
} from '../src/feature/update/releaseClient';

function buildResponse(
  status: number,
  body: unknown,
  etag: string | null = null,
): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'etag' ? etag : null,
    },
    json: async () => body,
  } as unknown as Response;
}

const RELEASE_PAYLOAD = {
  tag_name: 'v1.2.0',
  body: '修复若干问题',
  created_at: '2026-12-03T00:00:00+08:00',
  assets: [
    // Gitee 会把源码压缩包自动塞进 assets，真实响应里它们排在最前面。
    {
      name: 'v1.2.0.zip',
      browser_download_url: 'https://example.invalid/v1.2.0.zip',
    },
    {
      name: 'v1.2.0.tar.gz',
      browser_download_url: 'https://example.invalid/v1.2.0.tar.gz',
    },
    {
      name: RELEASE_METADATA_ASSET_NAME,
      browser_download_url: 'https://example.invalid/version.json',
    },
    {
      name: 'error-workbench-1.2.0.apk',
      browser_download_url: 'https://example.invalid/error-workbench-1.2.0.apk',
    },
  ],
};

const RELEASE_METADATA = {
  versionCode: 12,
  versionName: '1.2.0',
  apkFileName: 'error-workbench-1.2.0.apk',
  sha256: 'a'.repeat(64),
};

describe('Gitee Releases 版本检查', () => {
  test('ETag 命中返回 304 时判定无更新', async () => {
    const fetchImplementation = jest.fn().mockResolvedValue(buildResponse(304, null, '"cached"'));
    const result = await checkLatestRelease({
      owner: 'owner',
      repository: 'error-workbench',
      currentVersionCode: 10,
      cachedEtag: '"cached"',
      fetchImplementation: fetchImplementation as unknown as typeof fetch,
    });

    expect(result.status).toBe('up-to-date');
    expect(fetchImplementation).toHaveBeenCalledTimes(1);
    expect(fetchImplementation.mock.calls[0][1].headers['If-None-Match']).toBe('"cached"');
  });

  test('403 与 429 明确报限流，不谎称无更新', async () => {
    for (const status of [403, 429]) {
      const result = await checkLatestRelease({
        owner: 'owner',
        repository: 'error-workbench',
        currentVersionCode: 10,
        fetchImplementation: (async () =>
          buildResponse(status, {})) as unknown as typeof fetch,
      });
      expect(result.status).toBe('check-failed');
      if (result.status === 'check-failed') {
        expect(result.reason).toBe('rate-limited');
      }
    }
  });

  test('发现更高 versionCode 时返回更新信息', async () => {
    const fetchImplementation = jest
      .fn()
      .mockResolvedValueOnce(buildResponse(200, RELEASE_PAYLOAD, '"new-etag"'))
      .mockResolvedValueOnce(buildResponse(200, RELEASE_METADATA));

    const result = await checkLatestRelease({
      owner: 'owner',
      repository: 'error-workbench',
      currentVersionCode: 10,
      fetchImplementation: fetchImplementation as unknown as typeof fetch,
    });

    expect(result.status).toBe('update-available');
    if (result.status === 'update-available') {
      expect(result.release.versionCode).toBe(12);
      expect(result.release.sha256).toBe('a'.repeat(64));
      expect(result.release.apkDownloadUrl).toContain('.apk');
      expect(result.etag).toBe('"new-etag"');
      // created_at 是 Gitee 的字段名，GitHub 的 published_at 在这里不存在。
      expect(result.release.publishedAt).toBe('2026-12-03T00:00:00+08:00');
    }
  });

  test('请求打到 Gitee 开放 API，而不是 GitHub', async () => {
    const fetchImplementation = jest
      .fn()
      .mockResolvedValueOnce(buildResponse(200, RELEASE_PAYLOAD))
      .mockResolvedValueOnce(buildResponse(200, RELEASE_METADATA));

    await checkLatestRelease({
      owner: 'shenyunhang01',
      repository: 'Error-Workbench',
      currentVersionCode: 10,
      fetchImplementation: fetchImplementation as unknown as typeof fetch,
    });

    const requestedUrl = fetchImplementation.mock.calls[0][0] as string;
    expect(requestedUrl).toBe(
      `${GITEE_API_BASE_URL}/repos/shenyunhang01/Error-Workbench/releases/latest`,
    );
    expect(requestedUrl).not.toContain('api.github.com');
    // Gitee 不认 GitHub 的厂商专有请求头，带上只会增加无谓的字节。
    const requestHeaders = fetchImplementation.mock.calls[0][1].headers;
    expect(requestHeaders.Accept).toBe('application/json');
    expect(requestHeaders['X-GitHub-Api-Version']).toBeUndefined();
  });

  test('源码压缩包混在 assets 里也能精确挑出 APK', async () => {
    const fetchImplementation = jest
      .fn()
      .mockResolvedValueOnce(buildResponse(200, RELEASE_PAYLOAD))
      .mockResolvedValueOnce(buildResponse(200, RELEASE_METADATA));

    const result = await checkLatestRelease({
      owner: 'owner',
      repository: 'error-workbench',
      currentVersionCode: 10,
      fetchImplementation: fetchImplementation as unknown as typeof fetch,
    });

    expect(result.status).toBe('update-available');
    if (result.status === 'update-available') {
      expect(result.release.apkDownloadUrl).toBe(
        'https://example.invalid/error-workbench-1.2.0.apk',
      );
    }
  });

  test('当前版本不低于最新版本时判定无更新', async () => {
    const fetchImplementation = jest
      .fn()
      .mockResolvedValueOnce(buildResponse(200, RELEASE_PAYLOAD))
      .mockResolvedValueOnce(buildResponse(200, RELEASE_METADATA));

    const result = await checkLatestRelease({
      owner: 'owner',
      repository: 'error-workbench',
      currentVersionCode: 12,
      fetchImplementation: fetchImplementation as unknown as typeof fetch,
    });
    expect(result.status).toBe('up-to-date');
  });

  test('缺少 version.json 时报告无兼容发行版', async () => {
    const result = await checkLatestRelease({
      owner: 'owner',
      repository: 'error-workbench',
      currentVersionCode: 1,
      fetchImplementation: (async () =>
        buildResponse(200, { tag_name: 'v1.0.0', assets: [] })) as unknown as typeof fetch,
    });
    expect(result.status).toBe('check-failed');
    if (result.status === 'check-failed') {
      expect(result.reason).toBe('no-compatible-release');
    }
  });
});
