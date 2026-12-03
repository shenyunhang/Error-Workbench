import type { PairingMode } from './protocol';

/**
 * 前台自动同步循环：只有 App 在前台时运行，不引入 Android 后台常驻服务。
 * 进后台立即停止临时服务、发现扫描与定时器，回前台自动恢复。
 */
export const REALTIME_SYNCHRONIZATION_INTERVAL_MILLISECONDS = 10_000;
export const REALTIME_DISCOVERY_DURATION_MILLISECONDS = 6 * 60 * 60 * 1000;

/** 本机长期配对身份与已配对设备清单都只存本机，local_ 前缀不参与数据同步。 */
export const LOCAL_PAIRING_SECRET_SETTING_KEY = 'local_pairing_secret';
export const LOCAL_PAIRING_SALT_SETTING_KEY = 'local_pairing_salt';
export const LOCAL_PAIRING_CODE_SETTING_KEY = 'local_pairing_code';
export const LOCAL_PAIRED_PEERS_SETTING_KEY = 'local_paired_peers';
export const LOCAL_DEVICE_DISPLAY_NAME_SETTING_KEY =
  'local_device_display_name';

export interface PairedPeer {
  deviceIdentifier: string;
  displayName: string;
  /** 对端作为服务端时使用的长期密钥，由首次配对的加密响应下发。 */
  pairingSecret: string;
  pairingSalt: string;
  pairedAt: number;
}

export interface DiscoveredServiceShape {
  announcement: {
    deviceIdentifier: string;
    pairingMode: PairingMode;
  };
}

/** 256 位密钥以 64 位十六进制字符串持久化，防止空值或截断值被当作有效凭据。 */
export function isPairingSecretValid(secret: unknown): secret is string {
  return (
    typeof secret === 'string' &&
    /^[0-9a-f]{64}$/i.test(secret)
  );
}

export function isPairingCodeComplete(code: string): boolean {
  return /^\d{6}$/.test(code.replace(/\D/g, ''));
}

/** 只要本机保存过至少一个配对设备，临时服务就切换到免码的长期密钥模式。 */
export function resolvePairingMode(peerCount: number): PairingMode {
  return peerCount > 0 ? 'persistent' : 'code';
}

/** 解析失败或字段不合法时降级为空列表，不让一条坏记录阻断整个前台循环。 */
export function parsePairedPeers(raw: string | null): PairedPeer[] {
  if (raw === null || raw.length === 0) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  const result: PairedPeer[] = [];
  for (const candidate of parsed) {
    if (candidate === null || typeof candidate !== 'object') {
      continue;
    }
    const peer = candidate as Record<string, unknown>;
    if (
      typeof peer.deviceIdentifier !== 'string' ||
      peer.deviceIdentifier.length === 0 ||
      !isPairingSecretValid(peer.pairingSecret) ||
      typeof peer.pairingSalt !== 'string' ||
      peer.pairingSalt.length < 16
    ) {
      continue;
    }
    result.push({
      deviceIdentifier: peer.deviceIdentifier,
      displayName:
        typeof peer.displayName === 'string' && peer.displayName.length > 0
          ? peer.displayName
          : peer.deviceIdentifier,
      pairingSecret: peer.pairingSecret,
      pairingSalt: peer.pairingSalt,
      pairedAt:
        typeof peer.pairedAt === 'number' && Number.isFinite(peer.pairedAt)
          ? peer.pairedAt
          : 0,
    });
  }
  return result;
}

export function serializePairedPeers(peers: readonly PairedPeer[]): string {
  return JSON.stringify(peers);
}

export function findPairedPeer(
  peers: readonly PairedPeer[],
  deviceIdentifier: string,
): PairedPeer | null {
  return (
    peers.find(peer => peer.deviceIdentifier === deviceIdentifier) ?? null
  );
}

/**
 * 两端都在前台时都会启动临时服务并扫描；用设备标识字典序选出发起方，
 * 避免同一时刻两个方向各跑一次全量 pull/push。
 */
export function shouldInitiateSynchronization(options: {
  appStateIsActive: boolean;
  isSynchronizing: boolean;
  localDeviceIdentifier: string;
  peerDeviceIdentifier: string;
}): boolean {
  return (
    options.appStateIsActive &&
    !options.isSynchronizing &&
    options.localDeviceIdentifier.length > 0 &&
    options.localDeviceIdentifier > options.peerDeviceIdentifier
  );
}

/**
 * 只连接「persistent 模式且已保存长期密钥」的对端服务；
 * 未配对设备仍停留在 code 模式，必须由用户手动输入一次配对码。
 */
export function findPairedPeerService<T extends DiscoveredServiceShape>(
  services: readonly T[],
  peers: readonly PairedPeer[],
): { peer: PairedPeer; service: T } | null {
  for (const service of services) {
    if (service.announcement.pairingMode !== 'persistent') {
      continue;
    }
    const peer = findPairedPeer(peers, service.announcement.deviceIdentifier);
    if (peer !== null) {
      return { peer, service };
    }
  }
  return null;
}
