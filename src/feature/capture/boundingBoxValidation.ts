import type { NormalizedBoundingBox } from '../artificial_intelligence/types';

/**
 * 题界精度的纯逻辑兜底：模型给的框跨行、过大或互相重叠时，把它们标成
 * 「需要复核」，让校对页提示重画，而不是静静地画一个错的框。
 *
 * 只标记不丢弃、也不改坐标：启发式阈值可能误伤整段阅读题这类天然较大的框，
 * 保留原框并给出提示，用户点一次「重画题界」就能修。
 */

/** 单个框占整页面积的上限；密集田字格逐格给框时远低于这个值。 */
export const MAXIMUM_REASONABLE_BOX_AREA = 0.06;
/** 两框重叠面积占较小框的比例上限；超过说明其中一个框跨到了另一个区域。 */
export const MAXIMUM_BOX_OVERLAP_RATIO = 0.25;

function boxArea(box: NormalizedBoundingBox): number {
  return box.width * box.height;
}

function overlapArea(
  first: NormalizedBoundingBox,
  second: NormalizedBoundingBox,
): number {
  const width = Math.max(
    0,
    Math.min(first.x + first.width, second.x + second.width) -
      Math.max(first.x, second.x),
  );
  const height = Math.max(
    0,
    Math.min(first.y + first.height, second.y + second.height) -
      Math.max(first.y, second.y),
  );
  return width * height;
}

/** 返回需要复核的下标；null 框与正常框都不在里面。 */
export function findSuspiciousBoundingBoxIndexes(
  boxes: readonly (NormalizedBoundingBox | null)[],
): ReadonlySet<number> {
  const suspicious = new Set<number>();
  boxes.forEach((box, index) => {
    if (box !== null && boxArea(box) > MAXIMUM_REASONABLE_BOX_AREA) {
      suspicious.add(index);
    }
  });
  for (let firstIndex = 0; firstIndex < boxes.length; firstIndex += 1) {
    const first = boxes[firstIndex];
    if (first === null) {
      continue;
    }
    for (
      let secondIndex = firstIndex + 1;
      secondIndex < boxes.length;
      secondIndex += 1
    ) {
      const second = boxes[secondIndex];
      if (second === null) {
        continue;
      }
      const smallerArea = Math.min(boxArea(first), boxArea(second));
      if (
        smallerArea > 0 &&
        overlapArea(first, second) / smallerArea >
          MAXIMUM_BOX_OVERLAP_RATIO
      ) {
        suspicious.add(firstIndex);
        suspicious.add(secondIndex);
      }
    }
  }
  return suspicious;
}
