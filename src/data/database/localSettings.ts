/**
 * 这些设置只描述本机状态（设备标识、配对密钥、同步游标、引导标记、更新状态等），
 * 不参与局域网同步、备份导入与快照回滚。纯函数，不依赖原生模块，便于单测引用。
 */
export function isLocalOnlySetting(key: string): boolean {
  return (
    key === 'device_identifier' ||
    key === 'release_etag' ||
    key === 'current_version_code' ||
    key === 'last_synchronization_at' ||
    key.startsWith('local_')
  );
}
