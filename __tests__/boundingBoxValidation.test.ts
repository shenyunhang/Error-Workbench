/// <reference types="node" />
/* 题界后处理校验：只标记需要复核的框，不丢弃也不改坐标。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MAXIMUM_BOX_OVERLAP_RATIO,
  MAXIMUM_REASONABLE_BOX_AREA,
  findSuspiciousBoundingBoxIndexes,
} from '../src/feature/capture/boundingBoxValidation';
import type { NormalizedBoundingBox } from '../src/feature/artificial_intelligence/types';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

function box(
  x: number,
  y: number,
  width: number,
  height: number,
): NormalizedBoundingBox {
  return { x, y, width, height };
}

describe('可疑题界判定', () => {
  test('四列四行逐格给的密集格子不误伤', () => {
    const boxes: NormalizedBoundingBox[] = [];
    for (let row = 0; row < 4; row += 1) {
      for (let column = 0; column < 4; column += 1) {
        boxes.push(box(column * 0.22, 0.2 + row * 0.12, 0.2, 0.1));
      }
    }
    expect(findSuspiciousBoundingBoxIndexes(boxes).size).toBe(0);
  });

  test('单个框超过面积上限时只标记它', () => {
    const big = box(0.1, 0.2, 0.3, MAXIMUM_REASONABLE_BOX_AREA / 0.3 + 0.001);
    expect(findSuspiciousBoundingBoxIndexes([big, box(0.6, 0.6, 0.1, 0.1)])).toEqual(
      new Set([0]),
    );
  });

  test('面积刚好等于上限不算可疑', () => {
    expect(
      findSuspiciousBoundingBoxIndexes([
        box(0, 0, MAXIMUM_REASONABLE_BOX_AREA, 1),
      ]).size,
    ).toBe(0);
  });

  test('重叠超过较小框的四分之一时两个都标记', () => {
    const first = box(0.1, 0.1, 0.2, 0.2);
    const second = box(0.2, 0.1, 0.2, 0.2);
    expect(findSuspiciousBoundingBoxIndexes([first, second])).toEqual(
      new Set([0, 1]),
    );
    expect(MAXIMUM_BOX_OVERLAP_RATIO).toBe(0.25);
  });

  test('轻微重叠不标记', () => {
    expect(
      findSuspiciousBoundingBoxIndexes([
        box(0.1, 0.1, 0.2, 0.2),
        box(0.29, 0.1, 0.2, 0.2),
      ]).size,
    ).toBe(0);
  });

  test('null 框跳过，不影响其它下标', () => {
    expect(
      findSuspiciousBoundingBoxIndexes([null, box(0, 0, 0.5, 0.5), null]),
    ).toEqual(new Set([1]));
  });

  test('空数组与单个正常框都返回空集合', () => {
    expect(findSuspiciousBoundingBoxIndexes([]).size).toBe(0);
    expect(findSuspiciousBoundingBoxIndexes([box(0.1, 0.1, 0.1, 0.1)]).size).toBe(
      0,
    );
  });
});

describe('识别结果接入', () => {
  const pipelineSource = readSource('src/feature/capture/capturePipeline.ts');
  const reviewSource = readSource('src/app/screens/CaptureReviewScreen.tsx');

  test('拆分之后先补全题界再标记，且复用已有的估算标记', () => {
    expect(pipelineSource).toContain('markSuspiciousBoundingBoxes(');
    expect(pipelineSource).toContain('splitCombinedResults(multiple.problems, scope)');
    expect(pipelineSource).toContain('expandDenseBoundingBoxes(');
    expect(pipelineSource).toContain('boundingBoxIsEstimated:');
    expect(pipelineSource).toContain('findSuspiciousBoundingBoxIndexes');
  });

  test('校对页提示覆盖估算、跨行重叠、丢框与漏题干', () => {
    expect(reviewSource).toContain('自动拆分估算、云端给的框跨行重叠、坐标制式无法识别而丢框，或密集格子里只框到答题格没框到题干');
    expect(reviewSource).toContain('点「重画题界」');
  });
});

describe('题界复核标记在编辑后要清掉', () => {
  const reviewSource = readSource('src/app/screens/CaptureReviewScreen.tsx');
  const cloudSource = readSource(
    'src/feature/artificial_intelligence/cloudClient.ts',
  );
  const applicationSource = readSource('src/app/App.tsx');

  test('云端给了值但归一化后丢框时标记需要复核', () => {
    expect(cloudSource).toContain('item.boundingBox !== null');
    expect(cloudSource).toContain('boundingBox === null');
    expect(cloudSource).toContain('boundingBoxIsEstimated:');
  });

  test('清除、微调、重置整页与补整页框都清标记', () => {
    expect(reviewSource).toContain("'boundingBox' in changes");
    expect(reviewSource).toContain('next.boundingBoxIsEstimated = false');
    expect(reviewSource).toContain('boundingBoxIsEstimated: false');
    expect(reviewSource).toContain('boundingBox: nudgeBoundingBox(');
  });

  test('拖拽坐标夹回照片容器，避免越出后下游 clamp 成整页框', () => {
    expect(reviewSource).toContain('clampPointerCoordinate');
    expect(reviewSource).toContain('Math.min(1, Math.max(0, value / extent))');
  });

  test('识别入口用同步 ref 防重入，finally 不清掉新任务的 controller', () => {
    expect(applicationSource).toContain('captureInFlightRef');
    expect(applicationSource).toContain(
      'captureControllerRef.current === controller',
    );
  });
});
