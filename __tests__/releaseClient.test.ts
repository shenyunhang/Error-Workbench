import {
  buildMirroredAssetUrl,
  checkLatestRelease,
  RELEASE_METADATA_ASSET_NAME,
  selectReleaseVariant,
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
  published_at: '2026-12-03T00:00:00Z',
  assets: [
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

describe('GitHub Releases 版本检查', () => {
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

  // 实测遇到过 api.github.com 通、github.com 资产域名全超时的网络，
  // 两步抛的都是 okhttp 的「Network request failed」。消息里不写明环节，
  // 真机上拿到这句话根本没法判断该查哪一段链路。
  test('两步请求失败时消息能认出是哪一步：第一步连 api.github.com', async () => {
    const result = await checkLatestRelease({
      owner: 'owner',
      repository: 'error-workbench',
      currentVersionCode: 10,
      fetchImplementation: (async () => {
        throw new Error('Network request failed');
      }) as unknown as typeof fetch,
    });

    expect(result.status).toBe('check-failed');
    if (result.status === 'check-failed') {
      expect(result.reason).toBe('network-error');
      expect(result.message).toBe(
        '连接 api.github.com 失败：Network request failed',
      );
    }
  });

  test('两步请求失败时消息能认出是哪一步：第二步下载 version.json', async () => {
    const fetchImplementation = jest
      .fn()
      .mockResolvedValueOnce(buildResponse(200, RELEASE_PAYLOAD, '"new-etag"'))
      .mockRejectedValueOnce(new Error('Network request failed'));

    const result = await checkLatestRelease({
      owner: 'owner',
      repository: 'error-workbench',
      currentVersionCode: 10,
      fetchImplementation: fetchImplementation as unknown as typeof fetch,
    });

    expect(result.status).toBe('check-failed');
    if (result.status === 'check-failed') {
      expect(result.reason).toBe('metadata-invalid');
      expect(result.message).toBe(
        `下载 ${RELEASE_METADATA_ASSET_NAME} 失败：Network request failed`,
      );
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
    }
  });

  // api.github.com 与 github.com 是两条独立链路，实测遇到过前者 5/5 通、
  // 后者 0/5 全超时的网络。镜像只给第二步兜底，而且必须是「直连优先」：
  // 网络正常时没理由把流量绕给第三方。
  test('配了镜像但直连成功时根本不碰镜像', async () => {
    const fetchImplementation = jest
      .fn()
      .mockResolvedValueOnce(buildResponse(200, RELEASE_PAYLOAD, '"new-etag"'))
      .mockResolvedValueOnce(buildResponse(200, RELEASE_METADATA));

    const result = await checkLatestRelease({
      owner: 'owner',
      repository: 'error-workbench',
      currentVersionCode: 10,
      assetMirrorPrefix: 'https://mirror.invalid/',
      fetchImplementation: fetchImplementation as unknown as typeof fetch,
    });

    expect(fetchImplementation).toHaveBeenCalledTimes(2);
    expect(fetchImplementation.mock.calls[1][0]).toBe(
      'https://example.invalid/version.json',
    );
    expect(result.status).toBe('update-available');
    if (result.status === 'update-available') {
      // 直连拿到的元数据，安装包也该是原地址。
      expect(result.release.apkDownloadUrl).toBe(
        'https://example.invalid/error-workbench-1.2.0.apk',
      );
    }
  });

  test('直连失败时改走镜像，安装包跟着走同一条路', async () => {
    const fetchImplementation = jest
      .fn()
      .mockResolvedValueOnce(buildResponse(200, RELEASE_PAYLOAD, '"new-etag"'))
      .mockRejectedValueOnce(new Error('Network request failed'))
      .mockResolvedValueOnce(buildResponse(200, RELEASE_METADATA));

    const result = await checkLatestRelease({
      owner: 'owner',
      repository: 'error-workbench',
      currentVersionCode: 10,
      assetMirrorPrefix: 'https://mirror.invalid/',
      fetchImplementation: fetchImplementation as unknown as typeof fetch,
    });

    expect(fetchImplementation).toHaveBeenCalledTimes(3);
    expect(fetchImplementation.mock.calls[2][0]).toBe(
      'https://mirror.invalid/https://example.invalid/version.json',
    );
    expect(result.status).toBe('update-available');
    if (result.status === 'update-available') {
      // version.json 走了镜像，说明资产域名直连不通；APK 在同一个域名上，
      // 还用原地址下必然也下不动。
      expect(result.release.apkDownloadUrl).toBe(
        'https://mirror.invalid/https://example.invalid/error-workbench-1.2.0.apk',
      );
    }
  });

  test('直连与镜像都失败时，消息要能看出两条都试过', async () => {
    const fetchImplementation = jest
      .fn()
      .mockResolvedValueOnce(buildResponse(200, RELEASE_PAYLOAD, '"new-etag"'))
      .mockRejectedValueOnce(new Error('Network request failed'))
      .mockResolvedValueOnce(buildResponse(504, null));

    const result = await checkLatestRelease({
      owner: 'owner',
      repository: 'error-workbench',
      currentVersionCode: 10,
      assetMirrorPrefix: 'https://mirror.invalid',
      fetchImplementation: fetchImplementation as unknown as typeof fetch,
    });

    expect(result.status).toBe('check-failed');
    if (result.status === 'check-failed') {
      expect(result.reason).toBe('metadata-invalid');
      expect(result.message).toBe(
        `下载 ${RELEASE_METADATA_ASSET_NAME} 失败：直连 Network request failed，镜像 HTTP 504`,
      );
    }
  });

  test('没配镜像时直连失败就直接报错，不多发一次请求', async () => {
    const fetchImplementation = jest
      .fn()
      .mockResolvedValueOnce(buildResponse(200, RELEASE_PAYLOAD, '"new-etag"'))
      .mockRejectedValueOnce(new Error('Network request failed'));

    const result = await checkLatestRelease({
      owner: 'owner',
      repository: 'error-workbench',
      currentVersionCode: 10,
      assetMirrorPrefix: '   ',
      fetchImplementation: fetchImplementation as unknown as typeof fetch,
    });

    expect(fetchImplementation).toHaveBeenCalledTimes(2);
    expect(result.status).toBe('check-failed');
    if (result.status === 'check-failed') {
      expect(result.message).toBe(
        `下载 ${RELEASE_METADATA_ASSET_NAME} 失败：Network request failed`,
      );
    }
  });

  test('镜像前缀的斜杠与空白不影响拼接结果', () => {
    const asset = 'https://github.com/o/r/releases/download/v1/app.apk';
    const expected = `https://mirror.invalid/${asset}`;
    expect(buildMirroredAssetUrl('https://mirror.invalid', asset)).toBe(expected);
    expect(buildMirroredAssetUrl('https://mirror.invalid/', asset)).toBe(expected);
    expect(buildMirroredAssetUrl('https://mirror.invalid///', asset)).toBe(expected);
    expect(buildMirroredAssetUrl('  https://mirror.invalid/  ', asset)).toBe(expected);
    // 空配置表示不启用，必须原样返回，调用方靠这个判断有没有镜像可用。
    expect(buildMirroredAssetUrl('', asset)).toBe(asset);
    expect(buildMirroredAssetUrl('   ', asset)).toBe(asset);
    expect(buildMirroredAssetUrl(undefined, asset)).toBe(asset);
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

const ARM64_APK = 'error-workbench-1.2.0-arm64-v8a.apk';
const ARMEABI_APK = 'error-workbench-1.2.0-armeabi-v7a.apk';

const SPLIT_RELEASE_PAYLOAD = {
  tag_name: 'v1.2.0',
  body: '',
  published_at: '2026-12-03T00:00:00Z',
  assets: [
    {
      name: RELEASE_METADATA_ASSET_NAME,
      browser_download_url: 'https://example.invalid/version.json',
    },
    {
      name: ARM64_APK,
      browser_download_url: `https://example.invalid/${ARM64_APK}`,
      size: 37_800_000,
    },
    {
      name: ARMEABI_APK,
      browser_download_url: `https://example.invalid/${ARMEABI_APK}`,
      size: 28_700_000,
    },
  ],
};

const SPLIT_RELEASE_METADATA = {
  versionCode: 12,
  versionName: '1.2.0',
  // 顶层字段指向 arm64-v8a 包，供不认识 variants 的 v0.8.5 老客户端使用。
  apkFileName: ARM64_APK,
  sha256: 'a'.repeat(64),
  variants: [
    { abi: 'arm64-v8a', apkFileName: ARM64_APK, sha256: 'a'.repeat(64) },
    { abi: 'armeabi-v7a', apkFileName: ARMEABI_APK, sha256: 'b'.repeat(64) },
  ],
};

function checkWithAbis(supportedAbis: string[]) {
  const fetchImplementation = jest
    .fn()
    .mockResolvedValueOnce(buildResponse(200, SPLIT_RELEASE_PAYLOAD))
    .mockResolvedValueOnce(buildResponse(200, SPLIT_RELEASE_METADATA));
  return checkLatestRelease({
    owner: 'owner',
    repository: 'error-workbench',
    currentVersionCode: 10,
    supportedAbis,
    fetchImplementation: fetchImplementation as unknown as typeof fetch,
  });
}

describe('按 ABI 拆包后挑选本机能装的安装包', () => {
  test('64 位设备拿到 arm64-v8a 包，字节数取自 GitHub 资产的 size', async () => {
    const result = await checkWithAbis(['arm64-v8a', 'armeabi-v7a']);
    expect(result.status).toBe('update-available');
    if (result.status === 'update-available') {
      expect(result.release.abi).toBe('arm64-v8a');
      expect(result.release.apkDownloadUrl).toContain(ARM64_APK);
      expect(result.release.sha256).toBe('a'.repeat(64));
      expect(result.release.apkSizeBytes).toBe(37_800_000);
    }
  });

  test('32 位设备拿到 armeabi-v7a 包和它自己的哈希', async () => {
    const result = await checkWithAbis(['armeabi-v7a']);
    expect(result.status).toBe('update-available');
    if (result.status === 'update-available') {
      expect(result.release.abi).toBe('armeabi-v7a');
      expect(result.release.apkDownloadUrl).toContain(ARMEABI_APK);
      expect(result.release.sha256).toBe('b'.repeat(64));
      expect(result.release.apkSizeBytes).toBe(28_700_000);
    }
  });

  test('设备架构一个都不匹配时判定不兼容，绝不下发装不上的包', async () => {
    const result = await checkWithAbis(['riscv64']);
    expect(result.status).toBe('check-failed');
    if (result.status === 'check-failed') {
      expect(result.reason).toBe('no-compatible-release');
      expect(result.message).toContain('arm64-v8a');
    }
  });

  test('取不到设备架构时回落到顶层安装包，不让更新停摆', async () => {
    const result = await checkWithAbis([]);
    expect(result.status).toBe('update-available');
    if (result.status === 'update-available') {
      expect(result.release.abi).toBe('');
      expect(result.release.apkDownloadUrl).toContain(ARM64_APK);
    }
  });

  test('旧版 version.json 没有 variants 时仍按顶层字段取包', async () => {
    const fetchImplementation = jest
      .fn()
      .mockResolvedValueOnce(buildResponse(200, RELEASE_PAYLOAD))
      .mockResolvedValueOnce(buildResponse(200, RELEASE_METADATA));
    const result = await checkLatestRelease({
      owner: 'owner',
      repository: 'error-workbench',
      currentVersionCode: 10,
      supportedAbis: ['arm64-v8a'],
      fetchImplementation: fetchImplementation as unknown as typeof fetch,
    });
    expect(result.status).toBe('update-available');
    if (result.status === 'update-available') {
      expect(result.release.abi).toBe('');
      expect(result.release.apkDownloadUrl).toContain('error-workbench-1.2.0.apk');
      // 老 Release 的资产没有 size 字段，按未知长度处理。
      expect(result.release.apkSizeBytes).toBe(0);
    }
  });

  test('按设备给出的 ABI 顺序取第一个匹配项，而不是元数据的排列顺序', () => {
    const selection = selectReleaseVariant(
      {
        apkFileName: ARM64_APK,
        sha256: 'a'.repeat(64),
        variants: SPLIT_RELEASE_METADATA.variants,
      },
      ['armeabi-v7a', 'arm64-v8a'],
    );
    expect(selection.status).toBe('selected');
    if (selection.status === 'selected') {
      expect(selection.variant.abi).toBe('armeabi-v7a');
    }
  });
});
