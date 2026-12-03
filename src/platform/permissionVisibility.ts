import type { PermissionState } from './permissions';

export interface PermissionVisibilityDescriptor {
  state: PermissionState;
}

/**
 * 设置页只展示需要用户关注的状态：已开启与需要开启。
 * 系统托管（安装时自动授予）和本设备不适用的条目没有可操作性，不占用版面。
 * 平台层仍返回完整报告，过滤只发生在展示层，诊断信息不会丢失。
 */
export function selectVisiblePermissionDescriptors<
  T extends PermissionVisibilityDescriptor,
>(descriptors: readonly T[] | null | undefined): T[] {
  if (!Array.isArray(descriptors)) {
    return [];
  }
  return descriptors.filter(
    descriptor =>
      descriptor.state !== 'system-managed' &&
      descriptor.state !== 'not-applicable',
  );
}
