import { Linking, PermissionsAndroid, Platform } from 'react-native';
import {
  canInstallUnknownSources,
  openUnknownSourcesSettings,
} from './androidInstaller';

/**
 * 本应用的权限边界。
 *
 * AndroidManifest 只声明了普通权限（INTERNET / ACCESS_NETWORK_STATE /
 * ACCESS_WIFI_STATE / CHANGE_WIFI_MULTICAST_STATE，安装即授予）、一个特殊权限
 * REQUEST_INSTALL_PACKAGES（需要在系统设置里打开）以及 Android 17 起新增的
 * ACCESS_LOCAL_NETWORK。没有声明 CAMERA；`READ/WRITE_EXTERNAL_STORAGE` 由
 * react-native-fs 的 Manifest 合并进来，App 不请求也不依赖。拍照走系统相机
 * Intent，选图走系统照片选择器，都不需要运行时授权。
 *
 * 因此启动路径上不存在任何需要动态申请的权限。这个文件里的查询全部是只读的，
 * 且逐项 try/catch，任何原生异常都不会冒泡成启动崩溃。
 */

export type PermissionKey =
  | 'installUnknownSources'
  | 'localNetwork'
  | 'networkAndWifi'
  | 'camera'
  | 'mediaLibrary';

export type PermissionState =
  | 'enabled'
  | 'action-needed'
  | 'system-managed'
  | 'not-applicable';

export type PermissionAction =
  | 'install-settings'
  | 'request-or-settings'
  | null;

export interface PermissionDescriptor {
  key: PermissionKey;
  label: string;
  purpose: string;
  state: PermissionState;
  stateLabel: string;
  guidance: string;
  action: PermissionAction;
  actionLabel: string | null;
}

export interface PermissionReport {
  descriptors: PermissionDescriptor[];
  checkedAt: number;
  platformVersion: number;
}

const LOCAL_NETWORK_PERMISSION = 'android.permission.ACCESS_LOCAL_NETWORK';
const LOCAL_NETWORK_MINIMUM_API_LEVEL = 37;

type AndroidPermission = Parameters<typeof PermissionsAndroid.check>[0];

export function describePermissionState(state: PermissionState): string {
  switch (state) {
    case 'enabled':
      return '已开启';
    case 'action-needed':
      return '需要开启';
    case 'system-managed':
      return '系统托管，无需授权';
    default:
      return '本设备不适用';
  }
}

export function countPermissionsNeedingAction(
  report: PermissionReport | null,
): number {
  if (report === null) {
    return 0;
  }
  return report.descriptors.filter(
    descriptor => descriptor.state === 'action-needed',
  ).length;
}

function buildDescriptor(
  key: PermissionKey,
  label: string,
  purpose: string,
  state: PermissionState,
  guidance: string,
  action: PermissionAction = null,
  actionLabel: string | null = null,
): PermissionDescriptor {
  return {
    key,
    label,
    purpose,
    state,
    stateLabel: describePermissionState(state),
    guidance,
    action,
    actionLabel,
  };
}

async function readInstallPermission(): Promise<PermissionDescriptor> {
  if (Platform.OS !== 'android') {
    return buildDescriptor(
      'installUnknownSources',
      '安装未知来源应用',
      '从 GitHub 下载新版 APK 后唤起系统安装器',
      'not-applicable',
      '仅 Android 需要。iPad 通过 TestFlight 分发。',
    );
  }
  let granted = false;
  try {
    granted = await canInstallUnknownSources();
  } catch {
    granted = false;
  }
  return buildDescriptor(
    'installUnknownSources',
    '安装未知来源应用',
    '从 GitHub 下载新版 APK 后唤起系统安装器',
    granted ? 'enabled' : 'action-needed',
    granted
      ? '已允许本应用安装更新包。系统安装弹窗仍需你亲自确认，Android 不允许静默安装。'
      : '只影响版本更新，不影响打开 App 和查看错题库。请到「系统设置 → 应用 → 特殊权限 → 安装未知应用」为本应用开启。',
    granted ? null : 'install-settings',
    granted ? null : '去系统设置开启',
  );
}

async function readLocalNetworkPermission(): Promise<PermissionDescriptor> {
  const label = '本地网络访问';
  const purpose = '同一 WiFi 下发现并连接另一台设备做临时同步';
  if (Platform.OS !== 'android') {
    return buildDescriptor(
      'localNetwork',
      label,
      purpose,
      'not-applicable',
      '仅 Android 需要此权限。',
    );
  }
  if (Number(Platform.Version) < LOCAL_NETWORK_MINIMUM_API_LEVEL) {
    return buildDescriptor(
      'localNetwork',
      label,
      purpose,
      'system-managed',
      '当前系统版本未定义该权限，Manifest 里的声明会被系统忽略，局域网同步照常可用。',
    );
  }
  let granted = false;
  try {
    granted = await PermissionsAndroid.check(
      LOCAL_NETWORK_PERMISSION as AndroidPermission,
    );
  } catch {
    granted = false;
  }
  return buildDescriptor(
    'localNetwork',
    label,
    purpose,
    granted ? 'enabled' : 'action-needed',
    granted
      ? '已允许访问本地网络。'
      : '只影响局域网同步，不影响打开 App。可在此处请求，若被永久拒绝则到系统设置里开启。',
    granted ? null : 'request-or-settings',
    granted ? null : '请求权限 / 去设置',
  );
}

/** 只读检查，不弹任何系统授权框，任何一项失败都降级为可理解的状态。 */
export async function readPermissionReport(): Promise<PermissionReport> {
  const descriptors: PermissionDescriptor[] = [];

  try {
    descriptors.push(await readInstallPermission());
  } catch (error) {
    descriptors.push(
      buildDescriptor(
        'installUnknownSources',
        '安装未知来源应用',
        '从 GitHub 下载新版 APK 后唤起系统安装器',
        'action-needed',
        `权限状态读取失败：${error instanceof Error ? error.message : '未知原因'}。可到系统设置里检查。`,
      ),
    );
  }

  try {
    descriptors.push(await readLocalNetworkPermission());
  } catch (error) {
    descriptors.push(
      buildDescriptor(
        'localNetwork',
        '本地网络访问',
        '同一 WiFi 下发现并连接另一台设备做临时同步',
        'system-managed',
        `权限状态读取失败：${error instanceof Error ? error.message : '未知原因'}，不影响 App 启动。`,
      ),
    );
  }

  descriptors.push(
    buildDescriptor(
      'networkAndWifi',
      '网络与 WiFi 状态',
      '检查 GitHub 更新、判断仅 WiFi 下载、局域网服务发现',
      'system-managed',
      'INTERNET / ACCESS_NETWORK_STATE / ACCESS_WIFI_STATE / CHANGE_WIFI_MULTICAST_STATE 都是普通权限，安装时自动授予，无需手动开启。',
    ),
    buildDescriptor(
      'camera',
      '相机',
      '拍照录入与手动录入',
      'system-managed',
      '本应用没有声明相机权限，拍照通过系统相机应用完成，无需授权。若系统相机被禁用，请检查系统相机应用本身。',
    ),
    buildDescriptor(
      'mediaLibrary',
      '相册 / 照片',
      '从相册选择整页题目图片',
      'system-managed',
      '选图通过系统照片选择器完成，不需要本应用持有存储权限。依赖库合并到 Manifest 的 READ/WRITE_EXTERNAL_STORAGE 不会被 App 请求，Android 13 起该权限已失效。',
    ),
  );

  return {
    descriptors,
    checkedAt: Date.now(),
    platformVersion: Platform.OS === 'android' ? Number(Platform.Version) : 0,
  };
}

/** 只在用户明确点击时调用；任何异常都降级为「去系统设置」。 */
export async function applyPermissionAction(
  key: PermissionKey,
): Promise<void> {
  if (key === 'installUnknownSources') {
    try {
      openUnknownSourcesSettings();
    } catch {
      await Linking.openSettings();
    }
    return;
  }

  if (key === 'localNetwork') {
    try {
      const result = await PermissionsAndroid.request(
        LOCAL_NETWORK_PERMISSION as AndroidPermission,
      );
      if (result !== PermissionsAndroid.RESULTS.GRANTED) {
        await Linking.openSettings();
      }
    } catch {
      await Linking.openSettings();
    }
  }
}

/** 同步页进入时读取：返回 null 表示无需提示，绝不阻塞同步入口。 */
export async function readSynchronizationPermissionGuidance(): Promise<
  string | null
> {
  try {
    const report = await readPermissionReport();
    const localNetwork = report.descriptors.find(
      descriptor => descriptor.key === 'localNetwork',
    );
    return localNetwork?.state === 'action-needed'
      ? buildPermissionGuidance('localNetwork')
      : null;
  } catch {
    return null;
  }
}

/** 供录入、安装、同步入口拼装友好的降级提示。 */
export function buildPermissionGuidance(key: PermissionKey): string {
  switch (key) {
    case 'installUnknownSources':
      return '未允许安装未知来源应用。这只影响版本更新，可在「设置 → 权限与系统设置」里开启，或稍后手动安装已下载并校验过的 APK。';
    case 'localNetwork':
      return '本地网络权限未开启，局域网同步可能找不到对端设备。可在「设置 → 权限与系统设置」里检查。';
    case 'camera':
      return '拍照通过系统相机应用完成，无需本应用持有相机权限；若仍失败，请检查系统相机是否被禁用，或改用「从相册录入」。';
    default:
      return '该功能不可用，但本地错题库、复习与备份仍能正常使用。可在「设置 → 权限与系统设置」里检查状态。';
  }
}
