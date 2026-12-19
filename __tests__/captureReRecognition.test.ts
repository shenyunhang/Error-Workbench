/// <reference types="node" />
/* 校对页「重新识别」的接线：始终可用、复用照片、成功后换页、失败保留编辑。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const applicationSource = readSource('src/app/App.tsx');
const reviewSource = readSource('src/app/screens/CaptureReviewScreen.tsx');
const pipelineSource = readSource('src/feature/capture/capturePipeline.ts');

describe('重新识别按钮不受识别结果影响', () => {
  const headerToNotice = reviewSource
    .split('<CircularPageHeader')[1]
    .split('{batch.notice !== null ? (')[0];
  const buttonBlock = headerToNotice.split(
    '{/* 不管上次云端识别成功还是失败',
  )[1];

  test('按钮放在失败提示之前，不带任何成功/失败条件', () => {
    expect(buttonBlock).toContain(
      "label={isReRecognizing ? '正在重新识别…' : '重新识别'}",
    );
    expect(buttonBlock).toContain('onPress={handleReRecognize}');
    expect(buttonBlock).toContain('disabled={isReRecognizing || isCommitting}');
    expect(buttonBlock).not.toContain('batch.mode');
    expect(buttonBlock).not.toContain('batch.notice');
  });

  test('写明会替换当前候选题，失败时显示原因', () => {
    expect(headerToNotice).toContain('用同一张照片再调一次云端模型');
    expect(headerToNotice).toContain('还没入库的修改会丢失，失败则保留当前内容');
    expect(headerToNotice).toContain('reRecognizeError');
  });

  test('回调把失败原因留在页内，成功时不做额外状态写入', () => {
    const handler = reviewSource
      .split('const runReRecognize = useCallback')[1]
      .split('const handleReRecognize = useCallback')[0];
    expect(handler).toContain('const failure = await onReRecognize(batch)');
    expect(handler).toContain('setReRecognizeError(');
    expect(handler).toContain('setIsReRecognizing(false)');
    expect(handler).not.toContain('setCandidates(');
    const confirmation = reviewSource
      .split('const handleReRecognize = useCallback')[1]
      .split('const handleCommit = useCallback')[0];
    expect(confirmation).toContain("'重新识别这张照片？'");
    expect(confirmation).toContain('onPress: runReRecognize');
    expect(confirmation).toContain("text: '取消', style: 'cancel'");
  });
});

describe('顶层用新批次替换校对页', () => {
  const handler = applicationSource
    .split('const handleReRecognize = useCallback')[1]
    .split('const handleCaptureCommitted = useCallback')[0];

  test('复用同一张照片并带上识别范围与中止信号', () => {
    expect(handler).toContain('await reRecognizeCapturedImage(batch.asset, {');
    expect(handler).toContain('scope: batch.scope');
    expect(handler).toContain('signal: controller.signal');
    expect(handler).toContain('subjects: dimensions.subjects');
  });

  test('只在栈顶仍是校对页时换批次，失败不动路由', () => {
    expect(handler).toContain("topRoute(current)?.kind === 'capture-review'");
    expect(handler).toContain('replaceTopRoute(current, {');
    expect(handler).toContain('batch: nextBatch');
    expect(handler).toContain('captureInFlightRef.current');
  });

  test('换 key 强制按新批次重新挂载页面', () => {
    expect(applicationSource).toContain('key={captureReviewRevision}');
    expect(applicationSource).toContain('onReRecognize={handleReRecognize}');
    expect(handler).toContain('setCaptureReviewRevision(current => current + 1)');
  });

  test('离开校对页会中止在途的重新识别', () => {
    const abort = applicationSource
      .split('const abortCaptureWhenLeaving = useCallback')[1]
      .split('const goBack = useCallback')[0];
    expect(abort).toContain("action.closed.kind === 'capture-review'");
  });
});

describe('识别管线复用已有照片', () => {
  test('CaptureOptions 带 asset，取图前先复用', () => {
    expect(pipelineSource).toContain('asset?: CapturedImageAsset;');
    expect(pipelineSource).toContain(
      'captureOptions.asset ?? (await pickProblemImage(source))',
    );
  });

  test('重新识别入口关闭手动回退', () => {
    const entry = pipelineSource
      .split('export async function reRecognizeCapturedImage')[1]
      .split('function insertSelectedProblem')[0];
    expect(entry).toContain('asset');
    expect(entry).toContain('allowManualFallback: false');
  });
});
