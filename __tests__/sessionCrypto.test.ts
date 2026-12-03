// 测试替身使用 Node 内置 crypto 提供真实的 AES-GCM 实现，App 代码仍只依赖 quick-crypto。
// 这里用局部接口描述 Buffer，避免把 @types/node 的全局声明带进整个项目。
interface BufferLike {
  readonly length: number;
  [index: number]: number;
  toString(encoding?: string): string;
}

interface BufferConstructorLike {
  from(value: string, encoding?: string): BufferLike;
  alloc(size: number): BufferLike;
  concat(parts: BufferLike[]): BufferLike;
}

const nodeBuffer = (
  jest.requireActual('buffer') as { Buffer: BufferConstructorLike }
).Buffer;

jest.mock('react-native-quick-crypto', () => {
  const nodeCrypto = jest.requireActual('crypto');
  const buffer = (
    jest.requireActual('buffer') as { Buffer: unknown }
  ).Buffer;
  return {
    Buffer: buffer,
    randomBytes: (size: number) => nodeCrypto.randomBytes(size),
    pbkdf2Sync: (
      password: string,
      salt: unknown,
      iterations: number,
      keylen: number,
      digest: string,
    ) => nodeCrypto.pbkdf2Sync(password, salt, iterations, keylen, digest),
    createCipheriv: (algorithm: string, key: unknown, iv: unknown) => {
      const cipher = nodeCrypto.createCipheriv(algorithm, key, iv);
      return {
        setAAD: (aad: unknown) => cipher.setAAD(aad),
        update: (data: unknown) => cipher.update(data),
        final: () => cipher.final(),
        getAuthTag: () => cipher.getAuthTag(),
      };
    },
    createDecipheriv: (algorithm: string, key: unknown, iv: unknown) => {
      const decipher = nodeCrypto.createDecipheriv(algorithm, key, iv);
      return {
        setAAD: (aad: unknown) => decipher.setAAD(aad),
        setAuthTag: (tag: unknown) => decipher.setAuthTag(tag),
        update: (data: unknown) => decipher.update(data),
        final: () => decipher.final(),
      };
    },
    createHash: (algorithm: string) => {
      const hash = nodeCrypto.createHash(algorithm);
      const wrapper = {
        update: (data: string, encoding?: string) => {
          hash.update(data, encoding);
          return wrapper;
        },
        digest: (encoding: string) => hash.digest(encoding),
      };
      return wrapper;
    },
  };
});

import {
  PAIRING_SECRET_BYTE_LENGTH,
  buildKeyFingerprint,
  decryptEnvelope,
  derivePersistentSessionKey,
  deriveSessionKey,
  deriveSessionKeyMaterial,
  encryptEnvelope,
  generatePairingCode,
  generatePairingSecret,
  generateSessionSalt,
  generateSessionToken,
  type EncryptedEnvelope,
} from '../src/feature/synchronization/sessionCrypto';

describe('配对码与会话密钥', () => {
  test('配对码固定为六位数字', () => {
    for (let index = 0; index < 20; index += 1) {
      expect(generatePairingCode()).toMatch(/^\d{6}$/);
    }
  });

  test('同一个配对码与盐派生出同一个密钥，不同配对码得到不同密钥', () => {
    const salt = generateSessionSalt();
    expect(salt).toMatch(/^[0-9a-f]{32}$/);
    const first = deriveSessionKey('123456', salt);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(deriveSessionKey('123456', salt)).toBe(first);
    expect(deriveSessionKey('654321', salt)).not.toBe(first);
    expect(deriveSessionKey('123456', generateSessionSalt())).not.toBe(first);
  });

  test('会话材料包含可复现的盐与密钥', () => {
    const material = deriveSessionKeyMaterial('000001');
    expect(material.sessionKey).toBe(
      deriveSessionKey('000001', material.salt),
    );
  });

  test('会话令牌与密钥指纹是确定长度的十六进制串', () => {
    expect(generateSessionToken()).toMatch(/^[0-9a-f]{48}$/);
    expect(buildKeyFingerprint('abc')).toMatch(/^[0-9a-f]{16}$/);
    expect(buildKeyFingerprint('abc')).toBe(buildKeyFingerprint('abc'));
    expect(buildKeyFingerprint('abc')).not.toBe(buildKeyFingerprint('abd'));
  });
});

describe('AES-256-GCM 加密信封', () => {
  const pairingCode = '482913';
  const salt = generateSessionSalt();
  const sessionKey = deriveSessionKey(pairingCode, salt);

  test('加密后可以还原原始 JSON 载荷', () => {
    const payload = {
      records: [{ identifier: 'problem-1', stemText: '求极限' }],
      serverTime: 1730000000000,
    };
    const envelope = encryptEnvelope(payload, sessionKey);
    expect(envelope.algorithm).toBe('aes-256-gcm');
    expect(nodeBuffer.from(envelope.nonce, 'base64')).toHaveLength(12);
    expect(nodeBuffer.from(envelope.authTag, 'base64')).toHaveLength(16);
    expect(decryptEnvelope<typeof payload>(envelope, sessionKey)).toEqual(
      payload,
    );
  });

  test('配对码错误时解密失败', () => {
    const envelope = encryptEnvelope({ secret: 'value' }, sessionKey);
    const wrongKey = deriveSessionKey('482914', salt);
    expect(decryptEnvelope(envelope, wrongKey)).toBeNull();
  });

  test('认证标签或密文被篡改时解密失败', () => {
    const envelope = encryptEnvelope({ secret: 'value' }, sessionKey);
    const tamperedTag = nodeBuffer.from(envelope.authTag, 'base64');
    tamperedTag[0] = (tamperedTag[0] + 1) % 256;
    expect(
      decryptEnvelope({ ...envelope, authTag: tamperedTag.toString('base64') }, sessionKey),
    ).toBeNull();

    const tamperedCiphertext = nodeBuffer.from(envelope.ciphertext, 'base64');
    tamperedCiphertext[0] = (tamperedCiphertext[0] + 1) % 256;
    expect(
      decryptEnvelope(
        { ...envelope, ciphertext: tamperedCiphertext.toString('base64') },
        sessionKey,
      ),
    ).toBeNull();
  });

  test('信封结构不合法时返回 null', () => {
    expect(decryptEnvelope(null, sessionKey)).toBeNull();
    expect(decryptEnvelope('not-an-object', sessionKey)).toBeNull();
    expect(decryptEnvelope({ algorithm: 'aes-128-cbc' }, sessionKey)).toBeNull();
    const malformed: EncryptedEnvelope = {
      algorithm: 'aes-256-gcm',
      nonce: nodeBuffer.alloc(8).toString('base64'),
      ciphertext: '',
      authTag: '',
    };
    expect(decryptEnvelope(malformed, sessionKey)).toBeNull();
  });
});

describe('一次配对之后的长期密钥', () => {
  test('长期密钥是 256 位随机十六进制串', () => {
    expect(PAIRING_SECRET_BYTE_LENGTH).toBe(32);
    const first = generatePairingSecret();
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(first).not.toBe(generatePairingSecret());
  });

  test('长期密钥派生稳定，且与一次性配对码派生的密钥不同', () => {
    const salt = generateSessionSalt();
    const secret = generatePairingSecret();
    const first = derivePersistentSessionKey(secret, salt);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(derivePersistentSessionKey(secret, salt)).toBe(first);
    expect(derivePersistentSessionKey(generatePairingSecret(), salt)).not.toBe(
      first,
    );
    expect(derivePersistentSessionKey(secret, generateSessionSalt())).not.toBe(
      first,
    );
    expect(deriveSessionKey('123456', salt)).not.toBe(first);
  });

  test('长期密钥派生的会话密钥可直接用于加密信封', () => {
    const salt = generateSessionSalt();
    const sessionKey = derivePersistentSessionKey(
      generatePairingSecret(),
      salt,
    );
    const payload = { credentials: [{ providerIdentifier: 'p', apiKey: 'x' }] };
    const envelope = encryptEnvelope(payload, sessionKey);
    expect(decryptEnvelope<typeof payload>(envelope, sessionKey)).toEqual(
      payload,
    );
    expect(
      decryptEnvelope(envelope, deriveSessionKey('123456', salt)),
    ).toBeNull();
  });
});
