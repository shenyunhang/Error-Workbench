import type { DiscoveredSynchronizationService } from './discovery';
import {
  SYNCHRONIZATION_PROTOCOL_VERSION,
  type DeviceCapabilities,
} from './protocol';

/**
 * 局域网多播被路由器拦截（AP 隔离、访客网络、部分 Mesh）时 mDNS 扫不到对端，
 * 这时让用户直接输入对端同步页显示的「IP:端口」。
 *
 * 手动地址只缺广播里的 TXT 信息；先 GET /capabilities（明文、无需会话）
 * 拿到对端真实的设备标识、配对盐与配对模式，再拼成与扫描结果同形的服务对象。
 */
export interface ManualHostAddress {
  host: string;
  port: number;
}

const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function parseManualHostAddress(input: string): ManualHostAddress | null {
  const trimmed = input
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    // 中文输入法常把冒号打成全角。
    .replace(/：/g, ':');
  const separatorIndex = trimmed.lastIndexOf(':');
  if (separatorIndex <= 0) {
    return null;
  }
  const host = trimmed.slice(0, separatorIndex);
  const portText = trimmed.slice(separatorIndex + 1);
  if (!/^\d{1,5}$/.test(portText)) {
    return null;
  }
  const port = Number(portText);
  if (port < 1 || port > 65535) {
    return null;
  }
  const match = IPV4_PATTERN.exec(host);
  if (match === null) {
    return null;
  }
  const octets = match.slice(1).map(Number);
  if (octets.some(octet => octet > 255)) {
    return null;
  }
  return { host: octets.join('.'), port };
}

export const MANUAL_SERVICE_NAME_PREFIX = 'manual-';

export function buildManualBaseUrl(address: ManualHostAddress): string {
  return `http://${address.host}:${address.port}`;
}

/** 用对端 /capabilities 的真实信息补齐广播字段，后续流程与扫描到的设备完全一致。 */
export function buildManualService(
  address: ManualHostAddress,
  capabilities: Pick<
    DeviceCapabilities,
    'deviceIdentifier' | 'displayName' | 'pairingMode' | 'pairingSalt' | 'schemaVersion'
  >,
): DiscoveredSynchronizationService {
  return {
    name: `${MANUAL_SERVICE_NAME_PREFIX}${address.host}:${address.port}`,
    host: address.host,
    port: address.port,
    addresses: [address.host],
    announcement: {
      protocolVersion: String(SYNCHRONIZATION_PROTOCOL_VERSION),
      schemaVersion: String(capabilities.schemaVersion),
      pairingSalt: capabilities.pairingSalt,
      pairingMode: capabilities.pairingMode,
      deviceIdentifier: capabilities.deviceIdentifier,
      displayName: capabilities.displayName,
    },
    baseUrl: buildManualBaseUrl(address),
  };
}

export interface LocalNetworkAddress {
  interfaceName: string;
  address: string;
}

/** WiFi 网卡排前面，蜂窝网卡（rmnet / ccmni）在局域网里连不通，直接去掉。 */
export function selectLanAddresses(
  addresses: readonly LocalNetworkAddress[],
): LocalNetworkAddress[] {
  const rank = (entry: LocalNetworkAddress): number => {
    if (/^(wlan|ap|swlan)/i.test(entry.interfaceName)) {
      return 0;
    }
    if (/^(eth|en)/i.test(entry.interfaceName)) {
      return 1;
    }
    return 2;
  };
  return addresses
    .filter(entry => !/^(rmnet|ccmni|pdp|v4-rmnet)/i.test(entry.interfaceName))
    .filter(entry => IPV4_PATTERN.test(entry.address))
    .filter(entry => !entry.address.startsWith('127.'))
    .sort((left, right) => rank(left) - rank(right));
}
