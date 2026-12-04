/// <reference types="node" />
/* 纯逻辑 + 静态接线回归：校准页的拖拽模式与框上删除不会再被改回隐式加框。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DRAWN_BOX_MINIMUM_HEIGHT,
  DRAWN_BOX_MINIMUM_WIDTH,
  describeBoundingBoxDrawMode,
  isBoundingBoxDrawingEnabled,
  isDrawnBoxLargeEnough,
  redrawTargetIdentifierOf,
  removeEditableCandidate,
  type BoundingBoxDrawMode,
} from '../src/feature/capture/boundingBoxInteraction';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const reviewSource = readSource('src/app/screens/CaptureReviewScreen.tsx');
const previewSource = readSource('docs/ui-preview.html');

function box(overrides: Partial<{ x: number; y: number; width: number; height: number }> = {}) {
  return { x: 0.1, y: 0.2, width: 0.4, height: 0.3, ...overrides };
}

interface Candidate {
  localIdentifier: string;
  parentLocalIdentifier: string | null;
  stemText: string;
}

function candidate(
  localIdentifier: string,
  parentLocalIdentifier: string | null = null,
): Candidate {
  return { localIdentifier, parentLocalIdentifier, stemText: `题目 ${localIdentifier}` };
}

describe('照片拖拽只在显式模式下生效', () => {
  const off: BoundingBoxDrawMode = { kind: 'off' };
  const add: BoundingBoxDrawMode = { kind: 'add' };
  const redraw: BoundingBoxDrawMode = {
    kind: 'redraw',
    targetIdentifier: 'candidate-2',
  };

  test('只有 add / redraw 接管手势', () => {
    expect(isBoundingBoxDrawingEnabled(off)).toBe(false);
    expect(isBoundingBoxDrawingEnabled(add)).toBe(true);
    expect(isBoundingBoxDrawingEnabled(redraw)).toBe(true);
  });

  test('模式提示只在编辑态出现', () => {
    expect(describeBoundingBoxDrawMode(off)).toBeNull();
    expect(describeBoundingBoxDrawMode(add)).toContain('添加题界中');
    expect(describeBoundingBoxDrawMode(redraw)).toContain('重画题界中');
  });

  test('重画目标只在 redraw 模式下有值', () => {
    expect(redrawTargetIdentifierOf(off)).toBeNull();
    expect(redrawTargetIdentifierOf(add)).toBeNull();
    expect(redrawTargetIdentifierOf(redraw)).toBe('candidate-2');
  });
});

describe('画框阈值', () => {
  test('null 与单边不足都不算一道题', () => {
    expect(isDrawnBoxLargeEnough(null)).toBe(false);
    expect(
      isDrawnBoxLargeEnough(box({ width: DRAWN_BOX_MINIMUM_WIDTH / 2 })),
    ).toBe(false);
    expect(
      isDrawnBoxLargeEnough(box({ height: DRAWN_BOX_MINIMUM_HEIGHT / 2 })),
    ).toBe(false);
  });

  test('宽高同时达标才接受，等于阈值也接受', () => {
    expect(
      isDrawnBoxLargeEnough(
        box({
          width: DRAWN_BOX_MINIMUM_WIDTH,
          height: DRAWN_BOX_MINIMUM_HEIGHT,
        }),
      ),
    ).toBe(true);
    expect(isDrawnBoxLargeEnough(box())).toBe(true);
  });
});

describe('删除整道候选题', () => {
  test('按 localIdentifier 移除，其它候选与字段原样保留', () => {
    const rows = [candidate('a'), candidate('b'), candidate('c')];
    const result = removeEditableCandidate(rows, 'b');
    expect(result.map(row => row.localIdentifier)).toEqual(['a', 'c']);
    expect(result[1]).toEqual(rows[2]);
    expect(rows).toHaveLength(3);
  });

  test('删掉大题时解除挂在它下面的子题关联', () => {
    const rows = [
      candidate('group'),
      candidate('child-1', 'group'),
      candidate('child-2', 'group'),
      candidate('free', null),
    ];
    const result = removeEditableCandidate(rows, 'group');
    expect(result.map(row => row.localIdentifier)).toEqual([
      'child-1',
      'child-2',
      'free',
    ]);
    expect(result.every(row => row.parentLocalIdentifier === null)).toBe(true);
  });

  test('删不存在的 id 不改变任何内容', () => {
    const rows = [candidate('a', 'group'), candidate('b')];
    expect(removeEditableCandidate(rows, 'missing')).toEqual(rows);
  });
});

describe('CaptureReviewScreen 的手势与删除接线', () => {
  test('非编辑态不抢手势，也不会被滚动中途终止', () => {
    expect(reviewSource).toContain(
      'isBoundingBoxDrawingEnabled(drawModeRef.current)',
    );
    expect(reviewSource).toContain(
      'onMoveShouldSetPanResponder: () => false',
    );
    expect(reviewSource).toContain(
      'onPanResponderTerminationRequest: () => false',
    );
    expect(reviewSource).not.toContain(
      'onMoveShouldSetPanResponder: () => true',
    );
  });

  test('off 分支直接返回，add / redraw 完成后自动退出模式', () => {
    expect(reviewSource).toContain("if (mode.kind === 'off') {");
    // 取消、删除重画目标、重画完成、添加完成四条路径都会回到 off。
    expect(reviewSource.match(/setDrawMode\(\{ kind: 'off' \}\)/g)).toHaveLength(
      4,
    );
    expect(reviewSource.match(/createManualCandidate\(box\)/g)).toHaveLength(1);
    expect(reviewSource).toContain('＋ 添加题界');
  });

  test('框角删除按钮在手势层之上，且与卡片按钮共用同一 handler', () => {
    expect(reviewSource).toContain('pointerEvents="box-none"');
    expect(reviewSource).toContain('applicationStyles.boundingBoxDelete');
    expect(reviewSource).toContain(
      'const handleDeleteCandidate = useCallback(',
    );
    // 图片上的 ✕ 与候选卡底部按钮，两个调用点都指向同一个 handler。
    expect(reviewSource.match(/handleDeleteCandidate\(/g)).toHaveLength(2);
    expect(reviewSource).toContain("accessibilityLabel={`删除第 ${index + 1} 题的题界`}");
    expect(reviewSource).not.toContain('移除这个框');
  });

  test('旧的单一重画状态与页面底部反馈已清理', () => {
    expect(reviewSource).not.toContain('setRedrawTargetIdentifier');
    expect(reviewSource).not.toContain('handleCancelRedraw');
    expect(reviewSource.match(/\{message !== null \?/g)).toHaveLength(1);
  });
});

describe('静态预览还原题界交互', () => {
  test('第四屏有添加按钮、框角 ✕ 与默认不画框的说明', () => {
    expect(previewSource).toContain('＋ 添加题界');
    expect(previewSource).toContain('class="box-delete"');
    expect(previewSource).toContain('默认在照片上滑动只会滚动页面');
  });
});
