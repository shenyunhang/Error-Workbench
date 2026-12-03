jest.mock('../src/data/database/repository', () => ({
  getSetting: jest.fn(),
  setSetting: jest.fn(),
}));

import { getSetting, setSetting } from '../src/data/database/repository';
import {
  CAPTURE_TIMEOUT_SECONDS_OPTIONS,
  CAPTURE_TIMEOUT_SETTING_KEY,
  DEFAULT_CAPTURE_TIMEOUT_SECONDS,
  readCaptureTimeoutMilliseconds,
  readCaptureTimeoutSeconds,
  saveCaptureTimeoutSeconds,
} from '../src/feature/settings/capturePreferences';

const readSetting = getSetting as jest.Mock;
const writeSetting = setSetting as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('识别超时设置', () => {
  it('未设置时使用默认值 60 秒', () => {
    readSetting.mockReturnValue(null);
    expect(readCaptureTimeoutSeconds()).toBe(DEFAULT_CAPTURE_TIMEOUT_SECONDS);
    expect(readCaptureTimeoutMilliseconds()).toBe(60_000);
  });

  it('读取合法档位并换算成毫秒', () => {
    readSetting.mockReturnValue('120');
    expect(readCaptureTimeoutMilliseconds()).toBe(120_000);
  });

  it('非法值回退到默认值，不让超时变成 NaN', () => {
    readSetting.mockReturnValue('not-a-number');
    expect(readCaptureTimeoutSeconds()).toBe(DEFAULT_CAPTURE_TIMEOUT_SECONDS);
    readSetting.mockReturnValue('999');
    expect(readCaptureTimeoutSeconds()).toBe(DEFAULT_CAPTURE_TIMEOUT_SECONDS);
  });

  it('只保存预设档位，且 key 带 local_ 前缀不参与同步', () => {
    saveCaptureTimeoutSeconds(30);
    expect(writeSetting).toHaveBeenCalledWith(
      CAPTURE_TIMEOUT_SETTING_KEY,
      '30',
    );
    expect(CAPTURE_TIMEOUT_SETTING_KEY.startsWith('local_')).toBe(true);
    writeSetting.mockClear();
    saveCaptureTimeoutSeconds(45);
    expect(writeSetting).toHaveBeenCalledWith(
      CAPTURE_TIMEOUT_SETTING_KEY,
      String(DEFAULT_CAPTURE_TIMEOUT_SECONDS),
    );
  });

  it('所有预设档位都是正整数', () => {
    expect(CAPTURE_TIMEOUT_SECONDS_OPTIONS.every(seconds => seconds > 0)).toBe(
      true,
    );
  });
});
