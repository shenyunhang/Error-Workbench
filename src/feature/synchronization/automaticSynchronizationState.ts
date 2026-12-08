/**
 * 自动同步的本机状态：配对时的局域网网段、上次成功同步时间与那时刻的同步游标。
 * 三个键都是 local_ 前缀，isLocalOnlySetting 会把它们排除在局域网同步之外，
 * 每台设备各自记自己的网络与节奏，不会被对端覆盖。
 */
import { getCurrentSynchronizationCursor } from '../../data/database/changeLog';
import { getSetting, setSetting } from '../../data/database/repository';
import {
  LOCAL_AUTOMATIC_SYNCHRONIZATION_CURSOR_SETTING_KEY,
  LOCAL_AUTOMATIC_SYNCHRONIZATION_LAST_SYNCED_AT_SETTING_KEY,
  LOCAL_AUTOMATIC_SYNCHRONIZATION_NETWORK_SETTING_KEY,
  describeLanNetworkKey,
} from './automaticSynchronizationPolicy';

export function readAutomaticSynchronizationNetworkKey(): string | null {
  const raw = getSetting(LOCAL_AUTOMATIC_SYNCHRONIZATION_NETWORK_SETTING_KEY);
  return raw === null ? null : describeLanNetworkKey(raw);
}

export function writeAutomaticSynchronizationNetworkKey(
  networkKey: string,
): void {
  setSetting(LOCAL_AUTOMATIC_SYNCHRONIZATION_NETWORK_SETTING_KEY, networkKey);
}

/** 清除配对时一并忘掉旧网段，下次配对重新记。 */
export function clearAutomaticSynchronizationNetworkKey(): void {
  setSetting(LOCAL_AUTOMATIC_SYNCHRONIZATION_NETWORK_SETTING_KEY, '');
}

export function readLastAutomaticSynchronizationAt(): number | null {
  const raw = getSetting(
    LOCAL_AUTOMATIC_SYNCHRONIZATION_LAST_SYNCED_AT_SETTING_KEY,
  );
  if (raw === null || raw.length === 0) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function readAutomaticSynchronizationCursor(): number {
  const raw = getSetting(LOCAL_AUTOMATIC_SYNCHRONIZATION_CURSOR_SETTING_KEY);
  if (raw === null || raw.length === 0) {
    return 0;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

/**
 * 只在一次完整同步成功后调用：同时记下时间与当前游标。
 * 游标也包含对端胜出的记录，之后再用它比对就不会把同步写入误判成本机新变化。
 */
export function recordAutomaticSynchronizationSuccess(now: number): void {
  setSetting(
    LOCAL_AUTOMATIC_SYNCHRONIZATION_LAST_SYNCED_AT_SETTING_KEY,
    String(now),
  );
  setSetting(
    LOCAL_AUTOMATIC_SYNCHRONIZATION_CURSOR_SETTING_KEY,
    String(getCurrentSynchronizationCursor()),
  );
}
