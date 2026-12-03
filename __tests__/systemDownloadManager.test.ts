import {
  normalizeSystemDownloadState,
  SystemDownloadManagerUnavailableError,
} from '../src/platform/systemDownloadManager';

describe('系统下载状态归一化', () => {
  test('原生层返回的六种状态原样保留', () => {
    for (const state of [
      'pending',
      'running',
      'paused',
      'successful',
      'failed',
      'unknown',
    ] as const) {
      expect(normalizeSystemDownloadState(state)).toBe(state);
    }
  });

  test('缺失、未知类型与未知字符串一律降级为 unknown', () => {
    for (const value of [null, undefined, 42, {}, 'finished', '']) {
      expect(normalizeSystemDownloadState(value)).toBe('unknown');
    }
  });

  test('原生模块缺失时抛出可识别的错误', () => {
    expect(new SystemDownloadManagerUnavailableError().name).toBe(
      'SystemDownloadManagerUnavailableError',
    );
  });
});
