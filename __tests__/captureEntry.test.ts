/// <reference types="node" />
/* 录入页：纯逻辑直接断言，识别范围记忆走 mock 的设置表，页面接线用源码静态断言。 */
jest.mock('../src/data/database/repository', () => ({
  getSetting: jest.fn(),
  setSetting: jest.fn(),
}));

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getSetting, setSetting } from '../src/data/database/repository';
import { isLocalOnlySetting } from '../src/data/database/localSettings';
import {
  CAPTURE_ENTRY_METHODS,
  CAPTURE_SCOPE_CHOICES,
  computeCaptureProgress,
  describeCaptureElapsed,
  describeCapturePhase,
  describeCaptureScope,
  findCaptureEntryMethod,
} from '../src/app/captureEntry';
import {
  CAPTURE_METHOD_SETTING_KEY,
  CAPTURE_SCOPE_SETTING_KEY,
  DEFAULT_CAPTURE_METHOD,
  DEFAULT_CAPTURE_SCOPE,
  readLastCaptureMethod,
  readLastCaptureScope,
  saveLastCaptureMethod,
  saveLastCaptureScope,
} from '../src/feature/settings/capturePreferences';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const readSetting = getSetting as jest.Mock;
const writeSetting = setSetting as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('录入方式', () => {
  test('三种方式顺序固定，只有手动录入不走云端', () => {
    expect(CAPTURE_ENTRY_METHODS.map(method => method.key)).toEqual([
      'camera',
      'library',
      'manual',
    ]);
    expect(
      CAPTURE_ENTRY_METHODS.filter(method => method.usesCloudRecognition).map(
        method => method.key,
      ),
    ).toEqual(['camera', 'library']);
  });

  test('默认选中上次用的方式，未保存或非法值回退到拍照', () => {
    readSetting.mockReturnValue(null);
    expect(readLastCaptureMethod()).toBe('camera');
    expect(DEFAULT_CAPTURE_METHOD).toBe('camera');
    readSetting.mockReturnValue('manual');
    expect(readLastCaptureMethod()).toBe('manual');
    readSetting.mockReturnValue('scanner');
    expect(readLastCaptureMethod()).toBe('camera');
  });

  test('切换方式只写本机键', () => {
    saveLastCaptureMethod('library');
    expect(writeSetting).toHaveBeenCalledWith(
      CAPTURE_METHOD_SETTING_KEY,
      'library',
    );
    expect(isLocalOnlySetting(CAPTURE_METHOD_SETTING_KEY)).toBe(true);
  });

  test('开始按钮文案随方式变化', () => {
    expect(findCaptureEntryMethod('camera').startLabel).toBe('开始拍照');
    expect(findCaptureEntryMethod('library').startLabel).toBe('从相册选择');
    expect(findCaptureEntryMethod('manual').startLabel).toBe('拍照后手动填写');
  });
});

describe('识别范围', () => {
  test('两个选项与说明文字', () => {
    expect(CAPTURE_SCOPE_CHOICES.map(choice => choice.label)).toEqual([
      '只收错题',
      '整页全部',
    ]);
    expect(describeCaptureScope('incorrect-only')).toContain('只保存学生答错');
    expect(describeCaptureScope('entire-page')).toContain('答对的也入库');
    expect(
      CAPTURE_SCOPE_CHOICES.every(choice =>
        choice.description.includes('带编号的小题以整行为一道题'),
      ),
    ).toBe(true);
  });

  test('未保存过时默认只收错题', () => {
    readSetting.mockReturnValue(null);
    expect(readLastCaptureScope()).toBe('incorrect-only');
    expect(DEFAULT_CAPTURE_SCOPE).toBe('incorrect-only');
  });

  test('记住上次选择，非法值回退默认', () => {
    readSetting.mockReturnValue('entire-page');
    expect(readLastCaptureScope()).toBe('entire-page');
    readSetting.mockReturnValue('everything');
    expect(readLastCaptureScope()).toBe('incorrect-only');
  });

  test('保存时只写本机键，不参与局域网同步', () => {
    saveLastCaptureScope('entire-page');
    expect(writeSetting).toHaveBeenCalledWith(
      CAPTURE_SCOPE_SETTING_KEY,
      'entire-page',
    );
    expect(isLocalOnlySetting(CAPTURE_SCOPE_SETTING_KEY)).toBe(true);
  });
});

describe('识别进度', () => {
  test('阶段文案：相册与相机分开说，云端阶段说明在识别', () => {
    expect(describeCapturePhase('camera', 'camera')).toBe('正在打开相机…');
    expect(describeCapturePhase('camera', 'manual')).toBe('正在打开相机…');
    expect(describeCapturePhase('camera', 'library')).toBe('正在打开相册…');
    expect(describeCapturePhase('cloud', 'camera')).toBe(
      '正在调用云端模型分割并识别题目…',
    );
    expect(describeCapturePhase('idle', 'camera')).toBe('');
  });

  test('进度条按已用时 / 上限换算，并限制在 0～1', () => {
    expect(computeCaptureProgress(30, 60)).toBe(0.5);
    expect(computeCaptureProgress(90, 60)).toBe(1);
    expect(computeCaptureProgress(-1, 60)).toBe(0);
    expect(computeCaptureProgress(10, 0)).toBe(0);
  });

  test('只有云端阶段显示上限', () => {
    expect(describeCaptureElapsed('cloud', 12, 60)).toBe('已用时 12 秒 · 上限 60 秒');
    expect(describeCaptureElapsed('camera', 3, 60)).toBe('已用时 3 秒');
  });
});

describe('录入页接线', () => {
  const captureSource = readSource('src/app/screens/CaptureScreen.tsx');
  const applicationSource = readSource('src/app/App.tsx');

  test('录入页承载识别范围、开始按钮、进度条与取消', () => {
    expect(captureSource).toContain('CAPTURE_SCOPE_CHOICES.map');
    expect(captureSource).toContain('<ProgressBar');
    expect(captureSource).toContain('onCancelCapture');
    expect(captureSource).toContain('onStart(method, scope)');
    expect(captureSource).toContain('saveLastCaptureScope(next)');
    expect(captureSource).toContain('saveLastCaptureMethod(next)');
    expect(captureSource).toContain('readLastCaptureMethod()');
    expect(captureSource).not.toContain('initialMethod');
  });

  test('手动录入不显示识别范围', () => {
    expect(captureSource).toContain('definition.usesCloudRecognition ? (');
  });

  test('App 渲染录入页，首页只拿到打开录入页的回调', () => {
    expect(applicationSource).toContain('<CaptureScreen');
    expect(applicationSource).toContain("openRoute(current, { kind: 'capture' })");
    expect(applicationSource).toContain('onOpenCapture={handleOpenCapture}');
    expect(applicationSource).not.toContain('onManualCapture={');
  });

  test('离开录入页会中止识别，校对页只叠在录入页之上', () => {
    expect(applicationSource).toContain("action.closed.kind === 'capture'");
    expect(applicationSource).toContain('abortCaptureWhenLeaving(action)');
    expect(applicationSource).toContain(
      'abortCaptureWhenLeaving(resolveBackAction(navigationRef.current))',
    );
    expect(applicationSource).toContain("topRoute(current)?.kind === 'capture'");
  });

  test('识别中的状态不再塞进全局提示条', () => {
    expect(applicationSource).not.toContain(
      "setMessage('正在调用云端模型分割并识别题目…')",
    );
    expect(applicationSource).not.toContain("setMessage('正在打开相机…");
  });
});
