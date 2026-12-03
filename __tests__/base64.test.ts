import {
  byteLength,
  fromByteArray,
  toByteArray,
  trimBase64Padding,
} from '../src/platform/base64';

/** 期望值来自 Node Buffer.toString('base64')，避免测试依赖 Node 类型定义。 */
const STANDARD_SAMPLES: Array<{ encoded: string; bytes: number[] }> = [
  { encoded: '', bytes: [] },
  { encoded: 'Zg==', bytes: [102] },
  { encoded: 'Zm8=', bytes: [102, 111] },
  { encoded: 'Zm9v', bytes: [102, 111, 111] },
  { encoded: 'Zm9vYg==', bytes: [102, 111, 111, 98] },
  { encoded: 'Zm9vYmE=', bytes: [102, 111, 111, 98, 97] },
  { encoded: 'Zm9vYmFy', bytes: [102, 111, 111, 98, 97, 114] },
  {
    encoded: '6ZSZ6aKY5bel5L2c5Y+w',
    bytes: [233, 148, 153, 233, 162, 152, 229, 183, 165, 228, 189, 156, 229, 143, 176],
  },
];

describe('pure JavaScript base64 replacement', () => {
  it('matches standard base64 for representative byte sequences', () => {
    for (const sample of STANDARD_SAMPLES) {
      expect(fromByteArray(new Uint8Array(sample.bytes))).toBe(sample.encoded);
      expect(Array.from(toByteArray(sample.encoded))).toEqual(sample.bytes);
      expect(byteLength(sample.encoded)).toBe(sample.bytes.length);
    }
  });

  it('round trips every byte value', () => {
    const bytes = new Uint8Array(256);
    for (let index = 0; index < 256; index += 1) {
      bytes[index] = index;
    }
    const encoded = fromByteArray(bytes);
    expect(encoded.slice(0, 20)).toBe('AAECAwQFBgcICQoLDA0O');
    expect(encoded.endsWith('+fr7/P3+/w==')).toBe(true);
    expect(Array.from(toByteArray(encoded))).toEqual(Array.from(bytes));
    expect(byteLength(encoded)).toBe(256);
  });

  it('handles padding, missing padding and linebreaks', () => {
    expect(fromByteArray(new Uint8Array([97]))).toBe('YQ==');
    expect(fromByteArray(new Uint8Array([97, 98]))).toBe('YWI=');
    expect(byteLength('YQ==')).toBe(1);
    expect(byteLength('YWI=')).toBe(2);
    expect(byteLength('YWI')).toBe(2);
    expect(Array.from(toByteArray('YQ=='))).toEqual([97]);
    expect(Array.from(toByteArray('YQ'))).toEqual([97]);
    expect(Array.from(toByteArray('YQ==\n', true))).toEqual([97]);
  });

  it('supports URL-safe output and input', () => {
    const bytes = new Uint8Array([251, 255, 254, 253]);
    const standard = fromByteArray(bytes);
    const urlSafe = fromByteArray(bytes, true);
    expect(standard).toBe('+//+/Q==');
    expect(urlSafe).toBe('-__-_Q');
    expect(Array.from(toByteArray(urlSafe))).toEqual(Array.from(bytes));
    expect(Array.from(toByteArray(standard))).toEqual(Array.from(bytes));
  });

  it('returns an exact-length ArrayBuffer for quick-crypto globals', () => {
    const decoded = toByteArray('YWI=');
    expect(decoded.buffer.byteLength).toBe(2);
    expect(trimBase64Padding('YQ==')).toBe('YQ');
    expect(trimBase64Padding('YWI=')).toBe('YWI');
  });
});
