export const GITHUB_API_VERSION = '2022-11-28';
export const RELEASE_METADATA_ASSET_NAME = 'version.json';
export const UPDATE_CHECK_MINIMUM_INTERVAL_MILLISECONDS = 12 * 60 * 60 * 1000;

export interface ReleaseInformation {
  tagName: string;
  versionCode: number;
  versionName: string;
  /** 本次选中的安装包架构；空串表示元数据没有分架构信息，用的是顶层兜底包。 */
  abi: string;
  apkDownloadUrl: string;
  /**
   * 安装包字节数，取自 GitHub 资产的 size 字段。0 表示未知，
   * 断点续传会退化成「下完才知道总长」，但 SHA-256 校验仍然兜底。
   */
  apkSizeBytes: number;
  sha256: string;
  releaseNotes: string;
  publishedAt: string;
}

export interface ReleaseCheckOptions {
  owner: string;
  repository: string;
  currentVersionCode: number;
  cachedEtag?: string;
  /**
   * 本机支持的 ABI，顺序即优先级（Build.SUPPORTED_ABIS）。
   * 为空表示拿不到设备架构，此时回落到元数据的顶层安装包。
   */
  supportedAbis?: string[];
  fetchImplementation?: typeof fetch;
}

export type ReleaseCheckResult =
  | { status: 'up-to-date'; etag: string | null }
  | { status: 'update-available'; release: ReleaseInformation; etag: string | null }
  | { status: 'check-failed'; reason: 'rate-limited' | 'network-error' | 'metadata-invalid' | 'no-compatible-release'; message: string };

interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
  size?: number;
}

interface GitHubReleaseResponse {
  tag_name: string;
  body?: string | null;
  published_at?: string;
  assets?: GitHubReleaseAsset[];
}

/** version.json 里一个架构对应的安装包。 */
export interface ReleaseVariant {
  abi: string;
  apkFileName: string;
  sha256: string;
}

interface ReleaseMetadata {
  versionCode: number;
  versionName: string;
  /** 顶层安装包，指向 arm64-v8a 包，供不认识 variants 的老客户端使用。 */
  apkFileName: string;
  sha256: string;
  /** 分架构安装包列表；v0.8.5 及更早的 version.json 没有这个字段。 */
  variants: ReleaseVariant[];
}

function buildReleasesUrl(owner: string, repository: string): string {
  return `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/releases/latest`;
}

function parseReleaseVariants(value: unknown): ReleaseVariant[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const variants: ReleaseVariant[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== 'object') {
      continue;
    }
    const candidate = entry as Record<string, unknown>;
    if (
      typeof candidate.abi === 'string' &&
      candidate.abi.length > 0 &&
      typeof candidate.apkFileName === 'string' &&
      candidate.apkFileName.length > 0 &&
      typeof candidate.sha256 === 'string' &&
      candidate.sha256.length > 0
    ) {
      variants.push({
        abi: candidate.abi,
        apkFileName: candidate.apkFileName,
        sha256: candidate.sha256,
      });
    }
  }
  return variants;
}

function parseReleaseMetadata(value: unknown): ReleaseMetadata | null {
  if (value === null || typeof value !== 'object') {
    return null;
  }
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.versionCode !== 'number' ||
    typeof candidate.versionName !== 'string' ||
    typeof candidate.apkFileName !== 'string' ||
    typeof candidate.sha256 !== 'string'
  ) {
    return null;
  }
  return {
    versionCode: candidate.versionCode,
    versionName: candidate.versionName,
    apkFileName: candidate.apkFileName,
    sha256: candidate.sha256,
    variants: parseReleaseVariants(candidate.variants),
  };
}

export type ReleaseVariantSelection =
  | { status: 'selected'; variant: ReleaseVariant }
  | { status: 'incompatible'; availableAbis: string[] };

/**
 * 按本机 ABI 的优先级顺序挑一个安装包。
 * - 元数据没有 variants（v0.8.5 及更早的发版）：用顶层字段，它就是唯一的包；
 * - 拿不到设备 ABI：同样回落到顶层字段，宁可装 arm64-v8a 也不要卡死更新；
 * - 有 variants 且知道设备 ABI 却一个都不匹配：如实判定为不兼容，
 *   装错架构的包会直接崩在启动上，比不更新更糟。
 */
export function selectReleaseVariant(
  metadata: Pick<ReleaseMetadata, 'apkFileName' | 'sha256' | 'variants'>,
  supportedAbis: string[],
): ReleaseVariantSelection {
  const fallback: ReleaseVariant = {
    abi: '',
    apkFileName: metadata.apkFileName,
    sha256: metadata.sha256,
  };
  if (metadata.variants.length === 0 || supportedAbis.length === 0) {
    return { status: 'selected', variant: fallback };
  }
  for (const abi of supportedAbis) {
    const matched = metadata.variants.find(variant => variant.abi === abi);
    if (matched !== undefined) {
      return { status: 'selected', variant: matched };
    }
  }
  return {
    status: 'incompatible',
    availableAbis: metadata.variants.map(variant => variant.abi),
  };
}

/**
 * 检查 GitHub Releases 的最新版本。ETag 命中 304 时直接判定无更新，
 * 避免消耗公开仓库未认证请求每小时 60 次的配额。
 */
export async function checkLatestRelease(
  options: ReleaseCheckOptions,
): Promise<ReleaseCheckResult> {
  const fetchImplementation = options.fetchImplementation ?? fetch;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': GITHUB_API_VERSION,
    'User-Agent': 'error-workbench-android',
  };
  if (options.cachedEtag) {
    headers['If-None-Match'] = options.cachedEtag;
  }

  let response: Response;
  try {
    response = await fetchImplementation(buildReleasesUrl(options.owner, options.repository), {
      method: 'GET',
      headers,
    });
  } catch (error) {
    return {
      status: 'check-failed',
      reason: 'network-error',
      // 带上环节名：检查更新要连 api.github.com 和 github.com 两个域名，
      // 其中一个被挡住时两边报的都是「Network request failed」，不写清楚
      // 是哪一步，拿到这句话也没法判断该查什么。
      message: `连接 api.github.com 失败：${error instanceof Error ? error.message : '网络请求失败'}`,
    };
  }

  if (response.status === 304) {
    return { status: 'up-to-date', etag: options.cachedEtag ?? null };
  }

  if (response.status === 403 || response.status === 429) {
    return {
      status: 'check-failed',
      reason: 'rate-limited',
      message: `GitHub API 返回 HTTP ${response.status}，检查更新失败`,
    };
  }

  if (!response.ok) {
    return {
      status: 'check-failed',
      reason: 'network-error',
      message: `GitHub API 返回 HTTP ${response.status}`,
    };
  }

  const etag = response.headers.get('etag') ?? null;
  let payload: GitHubReleaseResponse;
  try {
    payload = (await response.json()) as GitHubReleaseResponse;
  } catch {
    return {
      status: 'check-failed',
      reason: 'metadata-invalid',
      message: '最新 Release 响应不是合法 JSON',
    };
  }

  const assets = payload.assets ?? [];
  const metadataAsset = assets.find(
    asset => asset.name === RELEASE_METADATA_ASSET_NAME,
  );
  if (metadataAsset === undefined) {
    return {
      status: 'check-failed',
      reason: 'no-compatible-release',
      message: `最新 Release 缺少 ${RELEASE_METADATA_ASSET_NAME}`,
    };
  }

  let metadataValue: unknown;
  try {
    const metadataResponse = await fetchImplementation(metadataAsset.browser_download_url);
    if (!metadataResponse.ok) {
      return {
        status: 'check-failed',
        reason: 'metadata-invalid',
        message: `版本元数据下载失败，HTTP ${metadataResponse.status}`,
      };
    }
    metadataValue = await metadataResponse.json();
  } catch (error) {
    return {
      status: 'check-failed',
      reason: 'metadata-invalid',
      // 资产走的是 github.com，和 api.github.com 是两条独立的链路：
      // 实测存在 API 通、资产域名全超时的网络，这一步必须能单独认出来。
      message: `下载 ${RELEASE_METADATA_ASSET_NAME} 失败：${error instanceof Error ? error.message : '版本元数据解析失败'}`,
    };
  }

  const metadata = parseReleaseMetadata(metadataValue);
  if (metadata === null) {
    return {
      status: 'check-failed',
      reason: 'metadata-invalid',
      message: '版本元数据字段缺失',
    };
  }

  const selection = selectReleaseVariant(metadata, options.supportedAbis ?? []);
  if (selection.status === 'incompatible') {
    return {
      status: 'check-failed',
      reason: 'no-compatible-release',
      message: `最新 Release 只提供 ${selection.availableAbis.join('、')} 安装包，与本机架构不匹配`,
    };
  }

  const apkAsset = assets.find(
    asset => asset.name === selection.variant.apkFileName,
  );
  if (apkAsset === undefined) {
    return {
      status: 'check-failed',
      reason: 'no-compatible-release',
      message: `最新 Release 缺少 ${selection.variant.apkFileName}`,
    };
  }

  if (metadata.versionCode <= options.currentVersionCode) {
    return { status: 'up-to-date', etag };
  }

  return {
    status: 'update-available',
    etag,
    release: {
      tagName: payload.tag_name,
      versionCode: metadata.versionCode,
      versionName: metadata.versionName,
      abi: selection.variant.abi,
      apkDownloadUrl: apkAsset.browser_download_url,
      apkSizeBytes:
        typeof apkAsset.size === 'number' &&
        Number.isFinite(apkAsset.size) &&
        apkAsset.size > 0
          ? apkAsset.size
          : 0,
      sha256: selection.variant.sha256,
      releaseNotes: payload.body ?? '',
      publishedAt: payload.published_at ?? '',
    },
  };
}
