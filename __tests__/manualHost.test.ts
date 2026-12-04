import {
  buildManualService,
  parseManualHostAddress,
  selectLanAddresses,
} from '../src/feature/synchronization/manualHost';

describe('parseManualHostAddress', () => {
  it('解析标准 IP:端口', () => {
    expect(parseManualHostAddress('192.168.1.23:38517')).toEqual({
      host: '192.168.1.23',
      port: 38517,
    });
  });

  it('容忍空白、http 前缀、结尾斜杠与全角冒号', () => {
    expect(parseManualHostAddress('  http://10.0.0.5：8080/ ')).toEqual({
      host: '10.0.0.5',
      port: 8080,
    });
  });

  it('去掉前导零', () => {
    expect(parseManualHostAddress('192.168.001.023:80')).toEqual({
      host: '192.168.1.23',
      port: 80,
    });
  });

  it.each([
    '',
    '192.168.1.23',
    '192.168.1.23:',
    '192.168.1.256:80',
    '192.168.1.23:0',
    '192.168.1.23:65536',
    'phone.local:80',
    '192.168.1:80',
    '192.168.1.23:80a',
  ])('拒绝非法输入 %p', input => {
    expect(parseManualHostAddress(input)).toBeNull();
  });
});

describe('selectLanAddresses', () => {
  it('WiFi 优先，去掉蜂窝、回环与非 IPv4', () => {
    const result = selectLanAddresses([
      { interfaceName: 'rmnet_data0', address: '10.12.0.1' },
      { interfaceName: 'eth0', address: '192.168.2.9' },
      { interfaceName: 'lo', address: '127.0.0.1' },
      { interfaceName: 'wlan0', address: '192.168.1.23' },
      { interfaceName: 'wlan1', address: 'fe80::1' },
    ]);
    expect(result.map(entry => entry.address)).toEqual([
      '192.168.1.23',
      '192.168.2.9',
    ]);
  });
});

describe('buildManualService', () => {
  it('用对端能力补齐与扫描结果同形的服务对象', () => {
    const service = buildManualService(
      { host: '192.168.1.23', port: 38517 },
      {
        deviceIdentifier: 'device-peer',
        displayName: '平板',
        pairingMode: 'code',
        pairingSalt: 'salt',
        schemaVersion: 6,
      },
    );
    expect(service.baseUrl).toBe('http://192.168.1.23:38517');
    expect(service.name).toBe('manual-192.168.1.23:38517');
    expect(service.announcement).toMatchObject({
      deviceIdentifier: 'device-peer',
      displayName: '平板',
      pairingMode: 'code',
      pairingSalt: 'salt',
      schemaVersion: '6',
    });
  });
});
