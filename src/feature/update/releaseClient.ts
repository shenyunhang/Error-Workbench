/**
 * Gitee 开放 API 的版本前缀。Gitee 没有 GitHub 那种 `X-GitHub-Api-Version`
 * 请求头，版本号直接写在路径里，因此只能作为 URL 片段使用。
 */
export const GITEE_API_BASE_URL = 'https://gitee.com/api/v5';
export const RELEASE_METADATA_ASSET_NAME = 'version.json';
export const UPDATE_CHECK_MINIMUM_INTERVAL_MILLISECONDS = 12 * 60 * 60 * 1000;

export interface ReleaseInformation {
  tagName: string;
  versionCode: number;
  versionName: string;
  apkDownloadUrl: string;
  sha256: string;
  releaseNotes: string;
  publishedAt: string;
}

export interface ReleaseCheckOptions {
  owner: string;
  repository: string;
  currentVersionCode: number;
  cachedEtag?: string;
  fetchImplementation?: typeof fetch;
}

export type ReleaseCheckResult =
  | { status: 'up-to-date'; etag: string | null }
  | { status: 'update-available'; release: ReleaseInformation; etag: string | null }
  | { status: 'check-failed'; reason: 'rate-limited' | 'network-error' | 'metadata-invalid' | 'no-compatible-release'; message: string };

interface GiteeReleaseAsset {
  name: string;
  browser_download_url: string;
}

/**
 * Gitee 的 Release 对象。与 GitHub 的差别有两处会影响解析：
 * 发布时间字段叫 `created_at` 而不是 `published_at`；
 * `assets` 里除了自己上传的附件，还固定混有 Gitee 自动生成的
 * 源码压缩包（`<tag>.zip` / `<tag>.tar.gz`），所以只能按文件名精确匹配。
 */
interface GiteeReleaseResponse {
  tag_name: string;
  body?: string | null;
  created_at?: string;
  assets?: GiteeReleaseAsset[];
}

interface ReleaseMetadata {
  versionCode: number;
  versionName: string;
  apkFileName: string;
  sha256: string;
}

function buildReleasesUrl(owner: string, repository: string): string {
  return `${GITEE_API_BASE_URL}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/releases/latest`;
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
  };
}

/**
 * 检查 Gitee Releases 的最新版本。ETag 命中 304 时直接判定无更新，
 * 避免消耗公开仓库未认证请求每小时 60 次的配额。
 */
export async function checkLatestRelease(
  options: ReleaseCheckOptions,
): Promise<ReleaseCheckResult> {
  const fetchImplementation = options.fetchImplementation ?? fetch;
  const headers: Record<string, string> = {
    Accept: 'application/json',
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
      message: error instanceof Error ? error.message : '网络请求失败',
    };
  }

  if (response.status === 304) {
    return { status: 'up-to-date', etag: options.cachedEtag ?? null };
  }

  if (response.status === 403 || response.status === 429) {
    return {
      status: 'check-failed',
      reason: 'rate-limited',
      message: `Gitee API 返回 HTTP ${response.status}，检查更新失败`,
    };
  }

  if (!response.ok) {
    return {
      status: 'check-failed',
      reason: 'network-error',
      message: `Gitee API 返回 HTTP ${response.status}`,
    };
  }

  const etag = response.headers.get('etag') ?? null;
  let payload: GiteeReleaseResponse;
  try {
    payload = (await response.json()) as GiteeReleaseResponse;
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
      message: error instanceof Error ? error.message : '版本元数据解析失败',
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

  const apkAsset = assets.find(asset => asset.name === metadata.apkFileName);
  if (apkAsset === undefined) {
    return {
      status: 'check-failed',
      reason: 'no-compatible-release',
      message: `最新 Release 缺少 ${metadata.apkFileName}`,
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
      apkDownloadUrl: apkAsset.browser_download_url,
      sha256: metadata.sha256,
      releaseNotes: payload.body ?? '',
      publishedAt: payload.created_at ?? '',
    },
  };
}
