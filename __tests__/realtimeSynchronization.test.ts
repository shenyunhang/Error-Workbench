import {
  SYNCHRONIZATION_PROTOCOL_VERSION,
} from '../src/feature/synchronization/protocol';
import {
  LOCAL_PAIRED_PEERS_SETTING_KEY,
  LOCAL_PAIRING_CODE_SETTING_KEY,
  LOCAL_PAIRING_SALT_SETTING_KEY,
  LOCAL_PAIRING_SECRET_SETTING_KEY,
  REALTIME_SYNCHRONIZATION_INTERVAL_MILLISECONDS,
  findPairedPeer,
  findPairedPeerService,
  isPairingCodeComplete,
  isPairingSecretValid,
  parsePairedPeers,
  resolvePairingMode,
  serializePairedPeers,
  shouldInitiateSynchronization,
  type PairedPeer,
} from '../src/feature/synchronization/realtimeSynchronization';

const SECRET_A = 'a'.repeat(64);
const SECRET_B = 'b'.repeat(64);
const SALT_A = 'c'.repeat(32);
const SALT_B = 'd'.repeat(32);
const PAIRING_CODE = '482913';

function makePeer(overrides: Partial<PairedPeer> = {}): PairedPeer {
  return {
    deviceIdentifier: 'device-b',
    displayName: '平板',
    pairingSecret: SECRET_A,
    pairingSalt: SALT_A,
    pairingCode: PAIRING_CODE,
    pairedAt: 1_700_000_000_000,
    ...overrides,
  };
}

function makeService(
  deviceIdentifier: string,
  pairingMode: 'code' | 'persistent',
) {
  return {
    name: `error-workbench-${deviceIdentifier}`,
    announcement: { deviceIdentifier, pairingMode },
  };
}

describe('配对一次之后的模式切换', () => {
  test('协议版本升到 2，本机设置键全部带 local_ 前缀', () => {
    expect(SYNCHRONIZATION_PROTOCOL_VERSION).toBe(2);
    for (const key of [
      LOCAL_PAIRING_SECRET_SETTING_KEY,
      LOCAL_PAIRING_SALT_SETTING_KEY,
      LOCAL_PAIRING_CODE_SETTING_KEY,
      LOCAL_PAIRED_PEERS_SETTING_KEY,
    ]) {
      expect(key.startsWith('local_')).toBe(true);
    }
  });

  test('没有已配对设备时用配对码模式，配对后切到长期密钥模式', () => {
    expect(resolvePairingMode(0)).toBe('code');
    expect(resolvePairingMode(1)).toBe('persistent');
    expect(resolvePairingMode(3)).toBe('persistent');
  });

  test('长期密钥格式严格校验，六位配对码必须完整', () => {
    expect(isPairingSecretValid(SECRET_A)).toBe(true);
    expect(isPairingSecretValid(SECRET_B.toUpperCase())).toBe(true);
    expect(isPairingSecretValid('123456')).toBe(false);
    expect(isPairingSecretValid('z'.repeat(64))).toBe(false);
    expect(isPairingSecretValid(null)).toBe(false);
    expect(isPairingCodeComplete('123456')).toBe(true);
    expect(isPairingCodeComplete('12 34 56')).toBe(true);
    expect(isPairingCodeComplete('12345')).toBe(false);
  });
});

describe('已配对设备清单解析', () => {
  test('序列化后可以无损往返', () => {
    const peers = [makePeer(), makePeer({ deviceIdentifier: 'device-c' })];
    expect(parsePairedPeers(serializePairedPeers(peers))).toEqual(peers);
    expect(findPairedPeer(peers, 'device-c')?.deviceIdentifier).toBe('device-c');
    expect(findPairedPeer(peers, 'device-x')).toBeNull();
  });

  test('坏 JSON、非数组、缺密钥或盐不合法时降级为空或跳过该条', () => {
    expect(parsePairedPeers(null)).toEqual([]);
    expect(parsePairedPeers('')).toEqual([]);
    expect(parsePairedPeers('{oops')).toEqual([]);
    expect(parsePairedPeers('{"not":"an array"}')).toEqual([]);
    const raw = JSON.stringify([
      makePeer(),
      { ...makePeer(), pairingSecret: 'short' },
      { ...makePeer(), pairingSalt: 'x' },
      null,
    ]);
    const parsed = parsePairedPeers(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].deviceIdentifier).toBe('device-b');
    expect(parsed[0].pairingCode).toBe(PAIRING_CODE);
  });

  test('缺显示名、配对时间与配对码时补默认值，不丢整条记录', () => {
    const raw = JSON.stringify([
      {
        deviceIdentifier: 'device-d',
        pairingSecret: SECRET_B,
        pairingSalt: SALT_B,
      },
    ]);
    expect(parsePairedPeers(raw)).toEqual([
      {
        deviceIdentifier: 'device-d',
        displayName: 'device-d',
        pairingSecret: SECRET_B,
        pairingSalt: SALT_B,
        pairingCode: '',
        pairedAt: 0,
      },
    ]);
  });
});

describe('前台自动同步循环的决策', () => {
  test('兜底轮询间隔降为 60 秒', () => {
    expect(REALTIME_SYNCHRONIZATION_INTERVAL_MILLISECONDS).toBe(60_000);
  });

  test('只有前台、空闲且本机标识字典序更大的一方主动发起', () => {
    const base = {
      appStateIsActive: true,
      isSynchronizing: false,
      localDeviceIdentifier: 'device-z',
      peerDeviceIdentifier: 'device-b',
    };
    expect(shouldInitiateSynchronization(base)).toBe(true);
    expect(
      shouldInitiateSynchronization({ ...base, appStateIsActive: false }),
    ).toBe(false);
    expect(
      shouldInitiateSynchronization({ ...base, isSynchronizing: true }),
    ).toBe(false);
    expect(
      shouldInitiateSynchronization({
        ...base,
        localDeviceIdentifier: 'device-a',
        peerDeviceIdentifier: 'device-z',
      }),
    ).toBe(false);
    expect(
      shouldInitiateSynchronization({
        ...base,
        localDeviceIdentifier: '',
      }),
    ).toBe(false);
  });

  test('persistent 服务凭长期密钥匹配已配对设备', () => {
    const peers = [makePeer()];
    const services = [
      makeService('device-a', 'persistent'),
      makeService('device-b', 'persistent'),
      makeService('device-c', 'persistent'),
    ];
    const match = findPairedPeerService(services, peers);
    expect(match?.peer.deviceIdentifier).toBe('device-b');
    expect(match?.service).toBe(services[1]);
  });

  test('服务端仍是 code 模式时，凭配对时下发的六位码也能免输入重连', () => {
    const peers = [makePeer()];
    const services = [makeService('device-b', 'code')];
    const match = findPairedPeerService(services, peers);
    expect(match?.peer.deviceIdentifier).toBe('device-b');
    expect(match?.service).toBe(services[0]);
  });

  test('没有配对记录或对应凭据缺失时不自动同步', () => {
    expect(
      findPairedPeerService([makeService('device-b', 'persistent')], []),
    ).toBeNull();
    expect(
      findPairedPeerService([makeService('device-b', 'code')], []),
    ).toBeNull();
    expect(
      findPairedPeerService(
        [makeService('device-b', 'code')],
        [makePeer({ pairingCode: '' })],
      ),
    ).toBeNull();
    expect(
      findPairedPeerService(
        [makeService('device-b', 'persistent')],
        [makePeer({ pairingSecret: 'short' })],
      ),
    ).toBeNull();
  });
});
