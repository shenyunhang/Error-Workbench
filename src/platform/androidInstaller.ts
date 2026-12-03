import { NativeModules, Platform } from 'react-native';

interface ApkInstallerNativeModule {
  install(apkPath: string): Promise<boolean>;
  canInstallUnknownSources(): Promise<boolean>;
  getVersionCode(): Promise<number>;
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
