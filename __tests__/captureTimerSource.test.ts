/// <reference types="node" />
/* 录入页计时从照片就绪起算、上限与本次云端调用同源的静态接线回归。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  computeCaptureProgress,
  describeCaptureElapsed,
} from '../src/app/captureEntry';
import { computeCaptureElapsedSeconds } from '../src/app/useCaptureElapsedSeconds';

function readSource(relativePath: string): string {
  return readFileSync(join(__dirname, '..', relativePath), 'utf8').replace(
    /\r\n/g,
    '\n',
  );
}

const pipeline = readSource('src/feature/capture/capturePipeline.ts');
const app = readSource('src/app/App.tsx');
const screen = readSource('src/app/screens/CaptureScreen.tsx');
const timerHook = readSource('src/app/useCaptureElapsedSeconds.ts');

describe('照片就绪后才启动计时', () => {
  test('识别入口在 picker 返回之后、云端请求之前回传实际超时', () => {
    expect(pipeline).toContain(
      'onImageReady?: (details: { timeoutMilliseconds: number }) => void;',
    );
    expect(pipeline).toContain('captureOptions.onImageReady?.({');
    expect(pipeline).toContain('timeoutMilliseconds: options.timeoutMilliseconds,');
    expect(pipeline.indexOf('const asset = captureOptions.asset ?? (await pickProblemImage(source))'))
      .toBeLessThan(pipeline.indexOf('captureOptions.onImageReady?.({'));
    expect(pipeline.indexOf('captureOptions.onImageReady?.({')).toBeLessThan(
      pipeline.indexOf('const multiple = await cloudClient.structureMultipleProblems('),
    );
    expect(pipeline.indexOf("throw new CaptureError('cancelled', '已取消识别，未写入任何题目')"))
      .toBeLessThan(pipeline.indexOf('captureOptions.onImageReady?.({'));
  });

  test('App 计时器由启动时间驱动，不再跟着 isCapturing 从点开始按钮起算', () => {
    expect(app).toContain('useState<number | null>(');
    expect(app).toContain('captureTimerStartedAt');
    expect(app).not.toContain('}, [isCapturing]);');
    expect(app).not.toContain('setCaptureElapsedSeconds');
    expect(app).toContain('onImageReady: ({ timeoutMilliseconds }) => {');
    expect(app).toContain(
      'setCaptureTimeoutSeconds(Math.round(timeoutMilliseconds / 1000))',
    );
    expect(app).toContain('setCaptureTimerStartedAt(Date.now())');
    // 云端识别与手动录入两条 finally 都清状态，异常路径不留计时残留。
    expect(app.match(/setCaptureTimerStartedAt\(null\)/g)).toHaveLength(2);
    expect(app).toContain('captureTimeoutSeconds={captureTimeoutSeconds}');
    expect(app).toContain('captureTimerStartedAt={captureTimerStartedAt}');
    expect(timerHook).toContain('}, [startedAt]);');
    expect(timerHook).toContain('return () => clearInterval(timer);');
  });

  test('拍照 / 选图阶段仍是 camera 文案，cloud 文案只在回调里切换', () => {
    const callback = app.split('onImageReady: ({ timeoutMilliseconds }) => {')[1].split('},')[0];
    expect(callback).toContain("setCapturePhase('cloud')");
    expect(callback).toContain('setCaptureTimerStartedAt(Date.now())');
    expect(app.indexOf("setCapturePhase('camera')")).toBeLessThan(
      app.indexOf('onImageReady: ({ timeoutMilliseconds }) => {'),
    );
  });
});

describe('上限与本次云端调用同源', () => {
  test('录入页不再自己读设置快照，改由 props 拿上限与启动标记', () => {
    expect(screen).not.toContain('readCaptureTimeoutSeconds');
    expect(screen).toContain('captureTimeoutSeconds: number;');
    expect(screen).toContain('captureTimerStartedAt: number | null;');
    expect(screen).toContain('  captureTimerStartedAt,\n  captureTimeoutSeconds,');
    expect(screen).toContain(
      'const captureElapsedSeconds = useCaptureElapsedSeconds(captureTimerStartedAt);',
    );
    expect(screen).toContain(
      'const captureTimerStarted = captureTimerStartedAt !== null;',
    );
    expect(screen).toContain('describeCaptureElapsed(\n                  capturePhase,\n                  captureElapsedSeconds,\n                  captureTimeoutSeconds,\n                )');
    expect(screen).toContain(
      'computeCaptureProgress(\n                  captureElapsedSeconds,\n                  captureTimeoutSeconds,\n                )',
    );
  });

  test('计时未启动时只显示阶段文案，不显示已用时与进度', () => {
    expect(screen).toContain('{captureTimerStarted ? (');
    expect(screen).toContain('{describeCapturePhase(capturePhase, method)}');
    const card = screen.split('{captureTimerStarted ? (')[1];
    expect(card).toContain('<ProgressBar');
    expect(card.split(') : null}')[0]).toContain('describeCaptureElapsed(');
  });

  test('秒数由启动时间戳换算，计时未启动或时钟回拨都不出现负数', () => {
    expect(computeCaptureElapsedSeconds(null, 10_000)).toBe(0);
    expect(computeCaptureElapsedSeconds(1_000, 1_000)).toBe(0);
    expect(computeCaptureElapsedSeconds(1_000, 13_900)).toBe(12);
    expect(computeCaptureElapsedSeconds(10_000, 1_000)).toBe(0);
    expect(computeCaptureElapsedSeconds(Number.NaN, 10_000)).toBe(0);
  });

  test('进度与文案仍按同一个秒数换算', () => {
    expect(computeCaptureProgress(30, 60)).toBe(0.5);
    expect(describeCaptureElapsed('cloud', 12, 60)).toBe('已用时 12 秒 · 上限 60 秒');
    expect(describeCaptureElapsed('cloud', 12, 120)).toBe('已用时 12 秒 · 上限 120 秒');
  });
});

describe('文案与文档口径', () => {
  test('录入页、设置页与预览各自说明界面计时和云端两阶段超时', () => {
    const notice = '计时从照片拍完或选完后开始，上限与本次云端调用的识别超时相同';
    expect(screen).toContain(notice);
    expect(screen).toContain('进度到 100% 后可能仍在等待');
    expect(readSource('src/app/screens/settings/AiSettings.tsx')).toContain(
      '识别超时从照片上传完成后开始计时',
    );
    expect(readSource('docs/ui-preview.html')).toContain(notice);
  });

  test('README 与架构文档同步起点、同源上限与两阶段口径', () => {
    const readme = readSource('README.md');
    expect(readme).toContain('onImageReady');
    expect(readme).toContain('照片拍完或从相册选完之后才启动计时');
    expect(readme).toContain('上传阶段与模型识别阶段各按这个上限单独计时');
    const architecture = readSource('docs/architecture-design.md');
    expect(architecture).toContain('captureTimerStartedAt');
    expect(architecture).toContain('captureTimeoutSeconds');
    expect(architecture).toContain('不再由 `CaptureScreen` 挂载时另读设置快照');
    expect(architecture).toContain('计时从照片就绪起算且上限与云端调用同源');
  });
});
