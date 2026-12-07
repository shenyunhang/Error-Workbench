import type { NormalizedBoundingBox } from '../artificial_intelligence/types';
import {
  MAXIMUM_BOX_OVERLAP_RATIO,
  MAXIMUM_REASONABLE_BOX_AREA,
} from './boundingBoxValidation';

/**
 * 密集格子的题界补全：视觉模型常把框只给到手写答案格，把拼音/词语题干留在框外。
 * 这里不猜题干的文字位置，只利用「同一列相邻框的行距」这一可观测结构：
 * 规则网格里，一题应当占满一行的行距，框高明显小于行距就说明漏了题干；
 * 扩框只吃相邻间隙的一部分，两侧各留余量，扩完再按现有的重叠/面积阈值校验，
 * 校验不过就回退到原框并交给校对页提示重画。
 *
 * 纯逻辑层不依赖中文文案：题干在上还是在下由 describeStemSide() 从 sectionTitle
 * 推断后传进来；无法推断时两侧对称扩。
 */

/** 少于这个数量的框不视为规则密集网格。 */
export const MINIMUM_DENSE_GRID_BOX_COUNT = 6;
/** 框高小于同列行距的这个比例时，认为只框住了答题格。 */
export const DENSE_BOX_HEIGHT_RATIO = 0.72;
/** 每侧最多吃掉相邻间隙的这个比例；两侧相加仍留 10% 空隙。 */
export const DENSE_BOX_GAP_EXPANSION_RATIO = 0.45;
/** 判为网格所需的最少同列上下配对数占框数的比例。 */
export const MINIMUM_COLUMN_PAIR_RATIO = 0.5;
/** 网格里的框不应是整段阅读题那样的高框。 */
export const MAXIMUM_DENSE_GRID_MEDIAN_HEIGHT = 0.12;
/** 另一侧只补很小的容差，避免把下一题的题干带进当前框。 */
export const OPPOSITE_SIDE_EXPANSION_RATIO = 0.15;
/** 小于这个高度变化视为没有扩框。 */
const MINIMUM_EXPANSION = 0.002;

export type StemSide = 'above' | 'below' | 'both';

export interface DenseBoxExpansionResult {
  boxes: (NormalizedBoundingBox | null)[];
  /** 实际扩过的下标。 */
  expandedIndexes: ReadonlySet<number>;
  /** 规则网格里漏了题干、但间隙不足或扩后会重叠而没能扩的下标。 */
  unfixableIndexes: ReadonlySet<number>;
  isDenseGrid: boolean;
}

function horizontalOverlapRatio(
  first: NormalizedBoundingBox,
  second: NormalizedBoundingBox,
): number {
  const overlap = Math.max(
    0,
    Math.min(first.x + first.width, second.x + second.width) -
      Math.max(first.x, second.x),
  );
  const narrower = Math.min(first.width, second.width);
  return narrower > 0 ? overlap / narrower : 0;
}

function overlapArea(
  first: NormalizedBoundingBox,
  second: NormalizedBoundingBox,
): number {
  return (
    Math.max(
      0,
      Math.min(first.x + first.width, second.x + second.width) -
        Math.max(first.x, second.x),
    ) *
    Math.max(
      0,
      Math.min(first.y + first.height, second.y + second.height) -
        Math.max(first.y, second.y),
    )
  );
}

function centerY(box: NormalizedBoundingBox): number {
  return box.y + box.height / 2;
}

function median(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.floor(sorted.length / 2)];
}

/** 同列且垂直不重叠的框才算上下邻居，取最近的中心距作为这一行的行距。 */
function rowPitch(
  index: number,
  boxes: readonly (NormalizedBoundingBox | null)[],
): number | null {
  const box = boxes[index];
  if (box === null) {
    return null;
  }
  const distances: number[] = [];
  boxes.forEach((other, otherIndex) => {
    if (
      other === null ||
      otherIndex === index ||
      horizontalOverlapRatio(box, other) <= 0.5
    ) {
      return;
    }
    const separated =
      other.y + other.height <= box.y || other.y >= box.y + box.height;
    if (separated) {
      distances.push(Math.abs(centerY(box) - centerY(other)));
    }
  });
  return distances.length > 0 ? Math.min(...distances) : null;
}

/** 返回同列上下邻居留出的可用间隙；没有邻居时用框高的一半兜底。 */
function verticalGaps(
  index: number,
  boxes: readonly (NormalizedBoundingBox | null)[],
): { above: number; below: number } {
  const box = boxes[index];
  if (box === null) {
    return { above: 0, below: 0 };
  }
  let nearestAbove = Infinity;
  let nearestBelow = Infinity;
  boxes.forEach((other, otherIndex) => {
    if (
      other === null ||
      otherIndex === index ||
      horizontalOverlapRatio(box, other) <= 0.5
    ) {
      return;
    }
    if (other.y + other.height <= box.y) {
      nearestAbove = Math.min(nearestAbove, box.y - (other.y + other.height));
    }
    if (other.y >= box.y + box.height) {
      nearestBelow = Math.min(nearestBelow, other.y - (box.y + box.height));
    }
  });
  // 边缘行没有上下邻居时用半个框高兜底，不让缺少邻居的行被排除在补全之外。
  const above = Number.isFinite(nearestAbove) ? nearestAbove : box.height / 2;
  const below = Number.isFinite(nearestBelow) ? nearestBelow : box.height / 2;
  return {
    above: Math.max(0, Math.min(above, box.y)),
    below: Math.max(0, Math.min(below, 1 - box.y - box.height)),
  };
}

function isDenseGrid(
  boxes: readonly (NormalizedBoundingBox | null)[],
): boolean {
  if (boxes.length < MINIMUM_DENSE_GRID_BOX_COUNT) {
    return false;
  }
  const present = boxes.filter(
    (box): box is NormalizedBoundingBox => box !== null,
  );
  if (median(present.map(box => box.height)) > MAXIMUM_DENSE_GRID_MEDIAN_HEIGHT) {
    return false;
  }
  const paired = boxes.filter((_, index) => rowPitch(index, boxes) !== null);
  return paired.length >= boxes.length * MINIMUM_COLUMN_PAIR_RATIO;
}

function sharesTooMuchOverlap(
  index: number,
  candidate: NormalizedBoundingBox,
  boxes: readonly (NormalizedBoundingBox | null)[],
): boolean {
  if (candidate.width * candidate.height > MAXIMUM_REASONABLE_BOX_AREA) {
    return true;
  }
  return boxes.some((other, otherIndex) => {
    if (otherIndex === index || other === null) {
      return false;
    }
    const smaller = Math.min(
      candidate.width * candidate.height,
      other.width * other.height,
    );
    return (
      smaller > 0 &&
      overlapArea(candidate, other) / smaller > MAXIMUM_BOX_OVERLAP_RATIO
    );
  });
}

export function expandDenseBoundingBoxes(
  input: readonly (NormalizedBoundingBox | null)[],
  stemSide: StemSide = 'both',
): DenseBoxExpansionResult {
  const grid = isDenseGrid(input);
  if (!grid) {
    return {
      boxes: [...input],
      expandedIndexes: new Set<number>(),
      unfixableIndexes: new Set<number>(),
      isDenseGrid: false,
    };
  }

  // 间隙从原框计算，避免先扩的框吃掉后扩框的可用空间。
  const originals = input.map(box => (box === null ? null : { ...box }));
  const pitches = new Map<number, number>();
  const gaps = new Map<number, { above: number; below: number }>();
  originals.forEach((box, index) => {
    if (box === null) {
      return;
    }
    const pitch = rowPitch(index, originals);
    if (pitch !== null) {
      pitches.set(index, pitch);
    }
    gaps.set(index, verticalGaps(index, originals));
  });

  const candidates: (NormalizedBoundingBox | null)[] = [...originals];
  const requested = new Map<number, { above: number; below: number }>();
  input.forEach((box, index) => {
    if (box === null) {
      return;
    }
    const pitch = pitches.get(index);
    if (pitch === undefined || box.height >= pitch * DENSE_BOX_HEIGHT_RATIO) {
      return;
    }
    const gap = gaps.get(index) ?? { above: 0, below: 0 };
    const needed = pitch * DENSE_BOX_HEIGHT_RATIO - box.height;
    let above: number;
    let below: number;
    if (stemSide === 'above') {
      above = needed;
      below = needed * OPPOSITE_SIDE_EXPANSION_RATIO;
    } else if (stemSide === 'below') {
      below = needed;
      above = needed * OPPOSITE_SIDE_EXPANSION_RATIO;
    } else {
      above = below = needed / 2;
    }
    above = Math.min(
      above,
      gap.above * DENSE_BOX_GAP_EXPANSION_RATIO,
      box.y,
    );
    below = Math.min(
      below,
      gap.below * DENSE_BOX_GAP_EXPANSION_RATIO,
      1 - box.y - box.height,
    );
    if (above + below <= MINIMUM_EXPANSION) {
      return;
    }
    requested.set(index, { above, below });
    candidates[index] = {
      x: box.x,
      y: Math.max(0, box.y - above),
      width: box.width,
      height: Math.min(1, box.height + above + below),
    };
  });

  const expanded = new Set<number>();
  const unfixable = new Set<number>();
  requested.forEach((amount, index) => {
    const candidate = candidates[index];
    const original = originals[index];
    if (candidate === null || original === null) {
      return;
    }
    // 校验按已扩过的候选集合做；回退只会缩小框，不会新增重叠。
    if (sharesTooMuchOverlap(index, candidate, candidates)) {
      candidates[index] = original;
      unfixable.add(index);
      return;
    }
    if (candidate.height - original.height > MINIMUM_EXPANSION) {
      expanded.add(index);
    }
  });

  return {
    boxes: candidates,
    expandedIndexes: expanded,
    unfixableIndexes: unfixable,
    isDenseGrid: true,
  };
}
