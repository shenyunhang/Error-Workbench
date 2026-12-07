/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DENSE_BOX_GAP_EXPANSION_RATIO,
  DENSE_BOX_HEIGHT_RATIO,
  MINIMUM_DENSE_GRID_BOX_COUNT,
  expandDenseBoundingBoxes,
} from '../src/feature/capture/boundingBoxExpansion';
import { findSuspiciousBoundingBoxIndexes } from '../src/feature/capture/boundingBoxValidation';
import type { NormalizedBoundingBox } from '../src/feature/artificial_intelligence/types';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const ROW_PITCH = 0.075;
const BOX_HEIGHT = 0.04;

function grid(rows: number, columns: number): NormalizedBoundingBox[] {
  const boxes: NormalizedBoundingBox[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      boxes.push({
        x: 0.05 + column * 0.22,
        y: 0.1 + row * ROW_PITCH,
        width: 0.17,
        height: BOX_HEIGHT,
      });
    }
  }
  return boxes;
}

describe('密集格子题界补全', () => {
  test('阈值常量与提示词口径一起固定', () => {
    expect(MINIMUM_DENSE_GRID_BOX_COUNT).toBe(6);
    expect(DENSE_BOX_HEIGHT_RATIO).toBe(0.72);
    expect(DENSE_BOX_GAP_EXPANSION_RATIO).toBe(0.45);
    expect(BOX_HEIGHT / ROW_PITCH).toBeLessThan(DENSE_BOX_HEIGHT_RATIO);
  });

  test('框太少、没有同列上下邻居或框过高都不当网格处理', () => {
    const tooFew = grid(1, 4);
    expect(expandDenseBoundingBoxes(tooFew).isDenseGrid).toBe(false);
    const singleRow = grid(1, 8);
    expect(expandDenseBoundingBoxes(singleRow).isDenseGrid).toBe(false);
    const tall = grid(4, 4).map(box => ({ ...box, height: 0.2 }));
    expect(expandDenseBoundingBoxes(tall).isDenseGrid).toBe(false);
    expect(expandDenseBoundingBoxes(tooFew).boxes).toEqual(tooFew);
  });

  test('题干在上方时向上扩到行距，不带入下一行题干', () => {
    const boxes = grid(4, 4);
    const outcome = expandDenseBoundingBoxes(boxes, 'above');
    expect(outcome.isDenseGrid).toBe(true);
    expect(outcome.expandedIndexes.size).toBe(16);
    expect(outcome.unfixableIndexes.size).toBe(0);
    // 第一行：向上扩，下侧只留 15% 容差。
    expect(outcome.boxes[0]!.y).toBeLessThan(boxes[0].y);
    expect(outcome.boxes[0]!.height).toBeGreaterThan(boxes[0].height);
    expect(outcome.boxes[0]!.height).toBeLessThan(ROW_PITCH * DENSE_BOX_HEIGHT_RATIO + 0.01);
    // 扩完不跨行、不超面积阈值。
    expect(findSuspiciousBoundingBoxIndexes(outcome.boxes).size).toBe(0);
    const first = outcome.boxes[0]!;
    const below = outcome.boxes[4]!;
    expect(first.y + first.height).toBeLessThan(below.y);
  });

  test('题干在下方时向下扩，两侧对称时上下都扩', () => {
    const boxes = grid(4, 4);
    const below = expandDenseBoundingBoxes(boxes, 'below');
    const upperExpansion = boxes[0].y - below.boxes[0]!.y;
    const lowerExpansion =
      below.boxes[0]!.y +
      below.boxes[0]!.height -
      (boxes[0].y + boxes[0].height);
    expect(lowerExpansion).toBeGreaterThan(0.01);
    expect(upperExpansion).toBeLessThan(lowerExpansion / 5);
    const both = expandDenseBoundingBoxes(boxes, 'both');
    expect(both.boxes[0]!.y).toBeLessThan(boxes[0].y);
    expect(both.boxes[0]!.y + both.boxes[0]!.height).toBeGreaterThan(
      boxes[0].y + boxes[0].height,
    );
    expect(findSuspiciousBoundingBoxIndexes(both.boxes).size).toBe(0);
  });

  test('已经占满行距的整题框不再扩，null 框不影响其它框', () => {
    const full = grid(4, 4).map(box => ({
      ...box,
      height: ROW_PITCH * DENSE_BOX_HEIGHT_RATIO + 0.005,
    }));
    const outcome = expandDenseBoundingBoxes(full, 'above');
    expect(outcome.isDenseGrid).toBe(true);
    expect(outcome.expandedIndexes.size).toBe(0);
    expect(outcome.boxes).toEqual(full);

    const withNull: (NormalizedBoundingBox | null)[] = grid(4, 4);
    withNull[5] = null;
    const mixed = expandDenseBoundingBoxes(withNull, 'above');
    expect(mixed.boxes[5]).toBeNull();
    expect(mixed.expandedIndexes.has(5)).toBe(false);
    expect(mixed.expandedIndexes.size).toBe(15);
  });
});

describe('识别结果接入', () => {
  const pipelineSource = readSource('src/feature/capture/capturePipeline.ts');

  test('先按大题补全题界，再标可疑框，并保留估算标记', () => {
    expect(pipelineSource).toContain('expandDenseBoundingBoxes(');
    expect(pipelineSource).toContain('describeStemSide(');
    expect(pipelineSource).toContain("title.includes('看拼音')");
    expect(pipelineSource).toContain("title.includes('写拼音')");
    expect(pipelineSource).toContain('sectionTitle ?? ');
    expect(pipelineSource).toContain('unfixableIndexes');
    expect(pipelineSource).toContain('findSuspiciousBoundingBoxIndexes(boxes)');
    expect(pipelineSource).toContain('result.boundingBoxIsEstimated ||');
  });

  test('删除按钮缩到框角点，不再盖住手写答案', () => {
    const stylesSource = readSource('src/app/styles.ts');
    expect(stylesSource).toContain('删除按钮的中心落在橙框右上角角点');
    expect(stylesSource).toContain('marginLeft: -9');
    expect(stylesSource).toContain('marginTop: -9');
    expect(stylesSource).toContain('borderRadius: 9');
  });
});
