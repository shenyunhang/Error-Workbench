import { getSetting, setSetting } from '../../data/database/repository';
import {
  generatePairingCode,
  generatePairingSecret,
  generateSessionSalt,
} from './sessionCrypto';
import {
  LOCAL_DEVICE_DISPLAY_NAME_SETTING_KEY,
  LOCAL_PAIRED_PEERS_SETTING_KEY,
  LOCAL_PAIRING_CODE_SETTING_KEY,
  LOCAL_PAIRING_SALT_SETTING_KEY,
  LOCAL_PAIRING_SECRET_SETTING_KEY,
  findPairedPeer,
  isPairingSecretValid,
  parsePairedPeers,
  serializePairedPeers,
  type PairedPeer,
} from './realtimeSynchronization';

export interface LocalPairingIdentity {
  pairingSecret: string;
  pairingSalt: string;
  pairingCode: string;
}

/**
 * 本机身份只在首次使用时生成一次，之后重启保持一致：
 * 这是「配对一次、后续免码自动同步」的前提。
 */
export function getOrCreateLocalPairingIdentity(): LocalPairingIdentity {
  let pairingSecret = getSetting(LOCAL_PAIRING_SECRET_SETTING_KEY);
  if (!isPairingSecretValid(pairingSecret)) {
    pairingSecret = generatePairingSecret();
    setSetting(LOCAL_PAIRING_SECRET_SETTING_KEY, pairingSecret);
  }

  let pairingSalt = getSetting(LOCAL_PAIRING_SALT_SETTING_KEY);
  if (pairingSalt === null || pairingSalt.length < 16) {
    pairingSalt = generateSessionSalt();
    setSetting(LOCAL_PAIRING_SALT_SETTING_KEY, pairingSalt);
  }

  let pairingCode = getSetting(LOCAL_PAIRING_CODE_SETTING_KEY);
  if (pairingCode === null || !/^\d{6}$/.test(pairingCode)) {
    pairingCode = generatePairingCode();
    setSetting(LOCAL_PAIRING_CODE_SETTING_KEY, pairingCode);
  }

  return { pairingSecret, pairingSalt, pairingCode };
}

export function listPairedPeers(): PairedPeer[] {
  return parsePairedPeers(getSetting(LOCAL_PAIRED_PEERS_SETTING_KEY));
}

export function getPairedPeer(deviceIdentifier: string): PairedPeer | null {
  return findPairedPeer(listPairedPeers(), deviceIdentifier);
}

/** 同一台设备重复配对只保留一条记录，避免清单无限增长。 */
export function savePairedPeer(peer: PairedPeer): void {
  if (!isPairingSecretValid(peer.pairingSecret)) {
    return;
  }
  const peers = listPairedPeers().filter(
    existing => existing.deviceIdentifier !== peer.deviceIdentifier,
  );
  peers.push(peer);
  setSetting(LOCAL_PAIRED_PEERS_SETTING_KEY, serializePairedPeers(peers));
}

export function removePairedPeer(deviceIdentifier: string): void {
  const peers = listPairedPeers().filter(
    existing => existing.deviceIdentifier !== deviceIdentifier,
  );
  setSetting(LOCAL_PAIRED_PEERS_SETTING_KEY, serializePairedPeers(peers));
}

/** 清除配对时同时更换首次配对码，避免旧码继续可用于建立新会话。 */
export function clearPairedPeers(): void {
  setSetting(LOCAL_PAIRED_PEERS_SETTING_KEY, '[]');
  setSetting(LOCAL_PAIRING_CODE_SETTING_KEY, generatePairingCode());
}

export function getLocalDeviceDisplayName(): string {
  return getSetting(LOCAL_DEVICE_DISPLAY_NAME_SETTING_KEY) ?? 'Android 设备';
}

export function setLocalDeviceDisplayName(displayName: string): void {
  const trimmed = displayName.trim();
  setSetting(
    LOCAL_DEVICE_DISPLAY_NAME_SETTING_KEY,
    trimmed.length > 0 ? trimmed : 'Android 设备',
  );
}
