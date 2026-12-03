import {
  Buffer,
  createCipheriv,
  createDecipheriv,
  createHash,
  pbkdf2Sync,
  randomBytes,
} from 'react-native-quick-crypto';

export const PAIRING_CODE_LENGTH = 6;
export const PAIRING_CODE_MAXIMUM_VALUE = 1_000_000;
export const SESSION_SALT_BYTE_LENGTH = 16;
/** 长期配对密钥为 256 位随机值，只在首次配对成功后通过加密信封下发给对端。 */
export const PAIRING_SECRET_BYTE_LENGTH = 32;
export const SESSION_KEY_BYTE_LENGTH = 32;
export const SESSION_NONCE_BYTE_LENGTH = 12;
export const SESSION_AUTH_TAG_BYTE_LENGTH = 16;
export const SESSION_TOKEN_BYTE_LENGTH = 24;
export const PBKDF2_ITERATION_COUNT = 120_000;
export const SESSION_LIFETIME_MILLISECONDS = 10 * 60 * 1000;
export const SESSION_CIPHER_ALGORITHM = 'aes-256-gcm';
export const SESSION_ADDITIONAL_AUTHENTICATED_DATA =
  'error-workbench-synchronization-protocol-v2';

export interface EncryptedEnvelope {
  algorithm: typeof SESSION_CIPHER_ALGORITHM;
  nonce: string;
  ciphertext: string;
  authTag: string;
}

export interface SessionKeyMaterial {
  salt: string;
  sessionKey: string;
}

function normalizePairingCode(pairingCode: string): string {
  return pairingCode.replace(/\D/g, '').slice(0, PAIRING_CODE_LENGTH);
}

/** 六位数字配对码，展示在「开始同步」一端，由另一端手动输入。 */
export function generatePairingCode(): string {
  const randomValue = randomBytes(4).readUInt32BE(0);
  return String(randomValue % PAIRING_CODE_MAXIMUM_VALUE).padStart(
    PAIRING_CODE_LENGTH,
    '0',
  );
}

export function generateSessionSalt(): string {
  return randomBytes(SESSION_SALT_BYTE_LENGTH).toString('hex');
}

/** 长期配对密钥：本机生成一次并持久化，配对成功后下发给对端。 */
export function generatePairingSecret(): string {
  return randomBytes(PAIRING_SECRET_BYTE_LENGTH).toString('hex');
}

export function generateSessionToken(): string {
  return randomBytes(SESSION_TOKEN_BYTE_LENGTH).toString('hex');
}

/**
 * 首次配对用的会话密钥：六位配对码 + 服务端广播的随机盐。
 * 盐放在 NSD/Bonjour TXT 记录里，配对码只由两台设备的用户面对面交换。
 */
export function deriveSessionKey(
  pairingCode: string,
  salt: string,
): string {
  const saltBytes = Buffer.from(salt, 'hex');
  return pbkdf2Sync(
    normalizePairingCode(pairingCode),
    saltBytes,
    PBKDF2_ITERATION_COUNT,
    SESSION_KEY_BYTE_LENGTH,
    'sha256',
  ).toString('hex');
}

/**
 * 一次配对之后使用的会话密钥：256 位长期密钥 + 持久化的会话盐。
 * 两端分别保存「自己的密钥」和「对方的密钥」，任意一端作为服务端都能派生同一把密钥。
 */
export function derivePersistentSessionKey(
  pairingSecret: string,
  salt: string,
): string {
  const saltBytes = Buffer.from(salt, 'hex');
  return pbkdf2Sync(
    pairingSecret,
    saltBytes,
    PBKDF2_ITERATION_COUNT,
    SESSION_KEY_BYTE_LENGTH,
    'sha256',
  ).toString('hex');
}

export function deriveSessionKeyMaterial(
  pairingCode: string,
): SessionKeyMaterial {
  const salt = generateSessionSalt();
  return { salt, sessionKey: deriveSessionKey(pairingCode, salt) };
}

export function encryptEnvelope(
  payload: unknown,
  sessionKey: string,
): EncryptedEnvelope {
  const nonce = randomBytes(SESSION_NONCE_BYTE_LENGTH);
  const cipher = createCipheriv(
    SESSION_CIPHER_ALGORITHM,
    Buffer.from(sessionKey, 'hex'),
    nonce,
  );
  cipher.setAAD(Buffer.from(SESSION_ADDITIONAL_AUTHENTICATED_DATA, 'utf8'));
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.from(JSON.stringify(payload), 'utf8')),
    cipher.final(),
  ]);

  return {
    algorithm: SESSION_CIPHER_ALGORITHM,
    nonce: nonce.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
  };
}

/** 解密失败、认证标签不匹配、消息体不是合法 JSON 时统一返回 null，不泄漏原因。 */
export function decryptEnvelope<T>(
  envelope: unknown,
  sessionKey: string,
): T | null {
  if (envelope === null || typeof envelope !== 'object') {
    return null;
  }
  const candidate = envelope as Record<string, unknown>;
  if (
    candidate.algorithm !== SESSION_CIPHER_ALGORITHM ||
    typeof candidate.nonce !== 'string' ||
    typeof candidate.ciphertext !== 'string' ||
    typeof candidate.authTag !== 'string'
  ) {
    return null;
  }

  const nonce = Buffer.from(candidate.nonce, 'base64');
  const authTag = Buffer.from(candidate.authTag, 'base64');
  if (
    nonce.length !== SESSION_NONCE_BYTE_LENGTH ||
    authTag.length !== SESSION_AUTH_TAG_BYTE_LENGTH
  ) {
    return null;
  }

  try {
    const decipher = createDecipheriv(
      SESSION_CIPHER_ALGORITHM,
      Buffer.from(sessionKey, 'hex'),
      nonce,
    );
    decipher.setAAD(
      Buffer.from(SESSION_ADDITIONAL_AUTHENTICATED_DATA, 'utf8'),
    );
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(candidate.ciphertext, 'base64')),
      decipher.final(),
    ]);
    return JSON.parse(plaintext.toString('utf8')) as T;
  } catch {
    return null;
  }
}

/** 配对设备的指纹只用于本机展示，不参与加密。 */
export function buildKeyFingerprint(sessionKey: string): string {
  const hash = createHash('sha256');
  hash.update(sessionKey, 'utf8');
  return hash.digest('hex').slice(0, 16);
}
