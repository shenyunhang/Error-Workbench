import { NativeModules, Platform } from 'react-native';

/** 与 UpdateDownloadManagerModule.kt 的 mapStatus 保持一致。 */
export type SystemDownloadState =
  | 'pending'
  | 'running'
  | 'paused'
  | 'successful'
  | 'failed'
  | 'unknown';

export interface SystemDownloadStatus {
  state: SystemDownloadState;
  bytesWritten: number;
  totalBytes: number;
  reason: string;
}

interface RawSystemDownloadStatus {
  state?: unknown;
  bytesWritten?: unknown;
  totalBytes?: unknown;
  reason?: unknown;
}

interface UpdateDownloadManagerNativeModule {
  enqueue(
    url: string,
    destinationSubPath: string,
    wifiOnly: boolean,
    title: string,
    description: string,
  ): Promise<number>;
  query(downloadId: number): Promise<RawSystemDownloadStatus>;
  remove(downloadId: number): Promise<boolean>;
  supportedAbis(): Promise<unknown>;
}

const systemDownloadManager = NativeModules.UpdateDownloadManager as
  | UpdateDownloadManagerNativeModule
  | undefined;

export class SystemDownloadManagerUnavailableError extends Error {
  constructor() {
    super('系统下载管理器仅在 Android 上可用');
    this.name = 'SystemDownloadManagerUnavailableError';
  }
}

/** 原生模块缺失时自动退回 RNFS 前台下载，不能让自动更新永久停摆。 */
export function isSystemDownloadManagerAvailable(): boolean {
  return Platform.OS === 'android' && systemDownloadManager !== undefined;
}

function requireManager(): UpdateDownloadManagerNativeModule {
  if (!isSystemDownloadManagerAvailable() || systemDownloadManager === undefined) {
    throw new SystemDownloadManagerUnavailableError();
  }
  return systemDownloadManager;
}

const ALLOWED_STATES: SystemDownloadState[] = [
  'pending',
  'running',
  'paused',
  'successful',
  'failed',
  'unknown',
];

export function normalizeSystemDownloadState(
  value: unknown,
): SystemDownloadState {
  return typeof value === 'string' &&
    (ALLOWED_STATES as string[]).includes(value)
    ? (value as SystemDownloadState)
    : 'unknown';
}

function normalizeNonNegativeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : 0;
}

export interface EnqueueSystemDownloadOptions {
  url: string;
  destinationSubPath: string;
  wifiOnly: boolean;
  title: string;
  description: string;
}

export async function enqueueSystemDownload(
  options: EnqueueSystemDownloadOptions,
): Promise<number> {
  return requireManager().enqueue(
    options.url,
    options.destinationSubPath,
    options.wifiOnly,
    options.title,
    options.description,
  );
}

/**
 * 本机支持的 ABI，顺序即优先级。原生模块不可用或调用失败时返回空数组，
 * 调用方会回落到元数据的顶层安装包，不让更新链路因此停摆。
 */
export async function getSupportedDeviceAbis(): Promise<string[]> {
  if (!isSystemDownloadManagerAvailable()) {
    return [];
  }
  try {
    const raw = await requireManager().supportedAbis();
    if (!Array.isArray(raw)) {
      return [];
    }
    return raw.filter(
      (entry): entry is string => typeof entry === 'string' && entry.length > 0,
    );
  } catch {
    return [];
  }
}

export async function querySystemDownload(
  downloadId: number,
): Promise<SystemDownloadStatus> {
  const raw = await requireManager().query(downloadId);
  return {
    state: normalizeSystemDownloadState(raw?.state),
    bytesWritten: normalizeNonNegativeNumber(raw?.bytesWritten),
    totalBytes: normalizeNonNegativeNumber(raw?.totalBytes),
    reason: typeof raw?.reason === 'string' ? raw.reason : '',
  };
}

/** 成功后清掉系统下载记录；对运行中的下载调用等价于取消。 */
export async function removeSystemDownload(
  downloadId: number,
): Promise<boolean> {
  try {
    return await requireManager().remove(downloadId);
  } catch {
    return false;
  }
}
