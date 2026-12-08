/**
 * 自动更新编排器。所有外部能力（读配置、检查 Release、读网络类型、下载安装）
 * 都通过依赖注入，本文件不 import 任何 React Native 模块，可在 Jest 中直接测试。
 */
import {
  isReleaseSkipped,
  shouldDownloadAutomatically,
  shouldRunAutomaticCheck,
  type AutomaticUpdatePreferences,
  type NetworkConnectionType,
} from './autoUpdatePolicy';
import type { UpdateInstallationResult, UpdateProgress } from './androidUpdater';
import type { ReleaseCheckResult, ReleaseInformation } from './releaseClient';

export type AutomaticCheckOutcome =
  | 'up-to-date'
  | 'update-available'
  | 'check-failed'
  // 有新版但网络条件不满足、下载根本没启动：同样按短间隔重试。
  | 'awaiting-user-action';

export interface AutomaticUpdateDependencies {
  now: () => number;
  readPreferences: () => AutomaticUpdatePreferences;
  writePreferences: (preferences: AutomaticUpdatePreferences) => void;
  checkLatest: () => Promise<ReleaseCheckResult>;
  readNetworkType: () => Promise<NetworkConnectionType>;
  download: (
    release: ReleaseInformation,
    onProgress?: (progress: UpdateProgress) => void,
  ) => Promise<UpdateInstallationResult>;
  onProgress?: (progress: UpdateProgress) => void;
  /** 用户手动检查时绕过开关与节流。 */
  forced?: boolean;
  /** 冷启动检查：只绕开成功后的每日间隔，开关与失败重试仍生效。 */
  startup?: boolean;
}

export type AutomaticUpdateOutcome =
  | { status: 'not-checked'; reason: 'disabled' | 'throttled' }
  | { status: 'up-to-date' }
  | { status: 'check-failed'; message: string }
  | { status: 'skipped'; release: ReleaseInformation }
  | {
      status: 'awaiting-user-action';
      release: ReleaseInformation;
      reason: 'manual' | 'offline' | 'waiting-for-wifi';
    }
  | {
      status: 'download-result';
      release: ReleaseInformation;
      downloadResult: UpdateInstallationResult;
    };

export interface InstallationSummary {
  phase: 'installed' | 'waiting' | 'failed' | 'awaiting-confirmation';
  message: string;
  /** 安装已唤起或校验失败时是否仍把 Release 留在界面上供用户重试。 */
  keepRelease: boolean;
}

/** 把下载安装结果翻译成界面状态，纯函数便于单测。 */
export function describeInstallationResult(
  result: UpdateInstallationResult,
): InstallationSummary {
  switch (result.status) {
    case 'installed':
      return {
        phase: 'installed',
        message:
          '更新包 SHA-256 校验通过，已唤起系统安装器，请在弹窗中确认安装；升级完成后会自动重启',
        keepRelease: false,
      };
    case 'permission-required':
      return {
        phase: 'awaiting-confirmation',
        message:
          '未允许「安装未知应用」：已下载且校验通过的安装包会保留。请到「设置 → 权限与系统设置」开启后回到本页再点「立即安装」；这不影响 App 启动和本地数据。',
        keepRelease: true,
      };
    case 'ready-to-install':
      return {
        phase: 'awaiting-confirmation',
        message: `${result.downloadedUpdate.release.versionName} 更新包已下载并通过 SHA-256 校验，点「立即安装」才会唤起系统安装器`,
        keepRelease: true,
      };
    case 'checksum-mismatch':
      return {
        phase: 'failed',
        message: `更新包 SHA-256 不匹配，已删除。期望 ${result.expected.slice(0, 12)}…，实际 ${result.actual.slice(0, 12)}…`,
        keepRelease: true,
      };
    case 'background-pending':
      return {
        phase: 'waiting',
        message:
          '更新包正在由系统下载器后台下载，可以退出 App；下载完成后回到前台会先提示确认，不会自动安装',
        keepRelease: true,
      };
    default:
      return {
        phase: 'failed',
        message: `下载失败：${result.message}`,
        keepRelease: true,
      };
  }
}

function persistCheckOutcome(
  dependencies: AutomaticUpdateDependencies,
  preferences: AutomaticUpdatePreferences,
  outcome: AutomaticCheckOutcome,
): void {
  dependencies.writePreferences({
    ...preferences,
    lastCheckedAt: dependencies.now(),
    lastCheckFailed:
      outcome === 'check-failed' || outcome === 'awaiting-user-action',
  });
}

/**
 * 一次完整的自动更新流程：
 * 节流判断 → 检查 GitHub 最新 Release → 跳过版本判断 → 网络判断 → 下载 → 待确认。
 * 下载完成不会唤起系统安装器；安装只由用户在设置页点「立即安装」触发。
 */
export async function runAutomaticUpdate(
  dependencies: AutomaticUpdateDependencies,
): Promise<AutomaticUpdateOutcome> {
  const preferences = dependencies.readPreferences();
  const decision = shouldRunAutomaticCheck(
    preferences,
    dependencies.now(),
    dependencies.forced ?? false,
    dependencies.startup ?? false,
  );
  if (!decision.run) {
    return { status: 'not-checked', reason: decision.reason };
  }

  let checkResult: ReleaseCheckResult;
  try {
    checkResult = await dependencies.checkLatest();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : '检查 GitHub Release 失败';
    persistCheckOutcome(dependencies, preferences, 'check-failed');
    return { status: 'check-failed', message };
  }

  if (checkResult.status === 'check-failed') {
    persistCheckOutcome(dependencies, preferences, 'check-failed');
    return { status: 'check-failed', message: checkResult.message };
  }
  if (checkResult.status === 'up-to-date') {
    persistCheckOutcome(dependencies, preferences, 'up-to-date');
    return { status: 'up-to-date' };
  }

  const release = checkResult.release;
  persistCheckOutcome(dependencies, preferences, 'update-available');

  if (isReleaseSkipped(preferences, release.versionCode)) {
    return { status: 'skipped', release };
  }

  let networkType: NetworkConnectionType;
  try {
    networkType = await dependencies.readNetworkType();
  } catch {
    // 原生网络模块不可用时放行，避免自动更新永久停摆。
    networkType = 'unknown';
  }
  const downloadDecision = shouldDownloadAutomatically(
    preferences,
    networkType,
  );
  if (!downloadDecision.download) {
    // 没启动下载却按成功写入时间戳，会让每日节流把「联网后自动继续」
    // 变成一句空话；置成失败态复用 1 小时重试间隔。
    persistCheckOutcome(dependencies, preferences, 'awaiting-user-action');
    return {
      status: 'awaiting-user-action',
      release,
      reason: downloadDecision.reason,
    };
  }

  let downloadResult: UpdateInstallationResult;
  try {
    downloadResult = await dependencies.download(release, dependencies.onProgress);
  } catch (error) {
    downloadResult = {
      status: 'download-failed',
      message: error instanceof Error ? error.message : '下载更新包失败',
    };
  }
  return { status: 'download-result', release, downloadResult };
}
