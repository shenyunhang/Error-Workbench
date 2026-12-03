/**
 * react-native-quick-base64 的纯 JS 替身。
 *
 * 背景：react-native-quick-crypto@1.1.10 只把 react-native-quick-base64 声明为
 * peerDependency，npm 会自动装到 node_modules，但 React Native autolinking 只遍历
 * dependencies，导致这个 C++ TurboModule 不会被编进 APK。运行时
 * `TurboModuleRegistry.getEnforcing('QuickBase64')` 抛致命异常，release 包会直接
 * 被 ReactHost.handleHostException 升级为进程崩溃（安装后秒退）。
 *
 * metro.config.js 把 'react-native-quick-base64' 重定向到本文件，这样加密能力仍由
 * 已正确注册的 Nitro 模块提供，而 base64 转换不依赖任何原生模块。实现与官方
 * 导出对齐：byteLength / toByteArray / fromByteArray / trimBase64Padding。
 */

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const DECODE_TABLE: readonly number[] = (() => {
  const table = new Array<number>(256).fill(-1);
  for (let index = 0; index < BASE64_ALPHABET.length; index += 1) {
    table[BASE64_ALPHABET.charCodeAt(index)] = index;
  }
  return table;
})();

const PADDING_CHARACTER_CODE = 61; // '='

/** 兼容标准 base64、URL-safe base64、无 padding 与换行。 */
function normalizeBase64(input: string): string {
  return input
    .replace(/[\r\n\t ]/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
}

function stripPadding(input: string): string {
  let end = input.length;
  while (end > 0 && input.charCodeAt(end - 1) === PADDING_CHARACTER_CODE) {
    end -= 1;
  }
  return end === input.length ? input : input.slice(0, end);
}

export function byteLength(b64: string): number {
  const normalized = stripPadding(normalizeBase64(b64));
  return Math.floor((normalized.length * 3) / 4);
}

export function toByteArray(
  b64: string,
  removeLinebreaks: boolean = false,
): Uint8Array {
  // 原生实现只在 removeLinebreaks=true 时移除换行；这里统一清理所有空白，
  // 对合法输入结果相同，对带换行的输入更宽容。
  const cleaned = removeLinebreaks ? b64.replace(/[\r\n]/g, '') : b64;
  const normalized = stripPadding(normalizeBase64(cleaned));
  const output = new Uint8Array(Math.floor((normalized.length * 3) / 4));
  let accumulator = 0;
  let accumulatedBits = 0;
  let writeIndex = 0;

  for (let index = 0; index < normalized.length; index += 1) {
    const value = DECODE_TABLE[normalized.charCodeAt(index)] ?? -1;
    if (value < 0) {
      continue;
    }
    accumulator = accumulator * 64 + value;
    accumulatedBits += 6;
    if (accumulatedBits >= 8) {
      accumulatedBits -= 8;
      const divisor = Math.pow(2, accumulatedBits);
      output[writeIndex] = Math.floor(accumulator / divisor) % 256;
      writeIndex += 1;
      accumulator = accumulator % divisor;
    }
  }

  return writeIndex === output.length ? output : output.subarray(0, writeIndex);
}

export function fromByteArray(
  uint8: Uint8Array,
  urlSafe: boolean = false,
): string {
  const bytes = uint8 instanceof Uint8Array ? uint8 : new Uint8Array(uint8);
  let result = '';

  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const second = bytes[index + 1] ?? 0;
    const third = bytes[index + 2] ?? 0;
    const remaining = bytes.length - index;
    // 用算术代替位运算：64 进制逐段取位，避免 Hermes 上的 32 位有符号边界问题。
    const triple = first * 65_536 + second * 256 + third;

    result += BASE64_ALPHABET[Math.floor(triple / 262_144) % 64];
    result += BASE64_ALPHABET[Math.floor(triple / 4_096) % 64];
    result += remaining > 1 ? BASE64_ALPHABET[Math.floor(triple / 64) % 64] : '=';
    result += remaining > 2 ? BASE64_ALPHABET[triple % 64] : '=';
  }

  if (urlSafe) {
    return stripPadding(result)
      .replace(/\+/g, '-')
      .split('/')
      .join('_');
  }
  return result;
}

export const trimBase64Padding = (str: string): string =>
  str.replace(/[.=]{1,2}$/, '');
