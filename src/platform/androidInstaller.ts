import { NativeModules, Platform } from 'react-native';
import {
  normalizeNetworkConnectionType,
  type NetworkConnectionType,
} from '../feature/update/autoUpdatePolicy';

interface ApkInstallerNativeModule {
  install(apkPath: string): Promise<boolean>;
  canInstallUnknownSources(): Promise<boolean>;
  getVersionCode(): Promise<number>;
  getNetworkConnectionType(): Promise<string>;
  openUnknownSourcesSettings(): void;
}

const apkInstaller = NativeModules.ApkInstaller as
  | ApkInstallerNativeModule
  | undefined;

export class ApkInstallerUnavailableError extends Error {
  constructor() {
    super('APK 安装模块仅在 Android 上可用');
    this.name = 'ApkInstallerUnavailableError';
  }
}

function requireInstaller(): ApkInstallerNativeModule {
  if (Platform.OS !== 'android' || apkInstaller === undefined) {
    throw new ApkInstallerUnavailableError();
  }
  return apkInstaller;
}

export async function canInstallUnknownSources(): Promise<boolean> {
  return requireInstaller().canInstallUnknownSources();
}

export function openUnknownSourcesSettings(): void {
  requireInstaller().openUnknownSourcesSettings();
}

export async function installApk(apkPath: string): Promise<boolean> {
  return requireInstaller().install(apkPath);
}

export async function getInstalledVersionCode(): Promise<number> {
  return requireInstaller().getVersionCode();
}

/**
 * 供「仅 WiFi 自动下载」判断。原生模块不可用或返回未知值时归一化为
 * unknown，策略层按放行处理，避免自动更新因权限/机型差异永久停摆。
 */
export async function getNetworkConnectionType(): Promise<NetworkConnectionType> {
  try {
    return normalizeNetworkConnectionType(
      await requireInstaller().getNetworkConnectionType(),
    );
  } catch {
    return 'unknown';
  }
}
