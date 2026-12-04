/** 校对页题界交互的纯逻辑层：不依赖 React Native，方便直接做回归。 */

import type { NormalizedBoundingBox } from '../artificial_intelligence/types';

/**
 * 照片上的拖拽默认完全不画框；只有用户显式进入「添加」或「重画」模式时才接管手势。
 * 用单一状态表达三种互斥情况，避免两个开关同时打开时既加框又替换框。
 */
export type BoundingBoxDrawMode =
  | { kind: 'off' }
  | { kind: 'add' }
  | { kind: 'redraw'; targetIdentifier: string };

export const DRAWN_BOX_MINIMUM_WIDTH = 0.03;
export const DRAWN_BOX_MINIMUM_HEIGHT = 0.02;

/** 非编辑态让 ScrollView 正常滚动，编辑态在 touch down 时接管手势。 */
export function isBoundingBoxDrawingEnabled(
  mode: BoundingBoxDrawMode,
): boolean {
  return mode.kind !== 'off';
}

/** 宽高必须同时达标：手指按下后的轻微抖动不会被当成一道新题。 */
export function isDrawnBoxLargeEnough(
  box: NormalizedBoundingBox | null,
): box is NormalizedBoundingBox {
  return (
    box !== null &&
    box.width >= DRAWN_BOX_MINIMUM_WIDTH &&
    box.height >= DRAWN_BOX_MINIMUM_HEIGHT
  );
}

export function describeBoundingBoxDrawMode(
  mode: BoundingBoxDrawMode,
): string | null {
  switch (mode.kind) {
    case 'off':
      return null;
    case 'add':
      return '添加题界中：在上方照片里拖出一道题的矩形框，拖完会自动退出。';
    case 'redraw':
      return '重画题界中：在上方照片里拖出这道题的新矩形框，拖完会自动替换。';
  }
}

export function redrawTargetIdentifierOf(
  mode: BoundingBoxDrawMode,
): string | null {
  return mode.kind === 'redraw' ? mode.targetIdentifier : null;
}

interface CandidateWithParent {
  localIdentifier: string;
  parentLocalIdentifier: string | null;
}

/**
 * 删除一道候选题（连同它在照片上的框）。删掉的是大题时，把挂在它下面的小题
 * 一并解除关联，避免入库时拿一个已经不存在的分组 id 去建大题。
 */
export function removeEditableCandidate<Candidate extends CandidateWithParent>(
  candidates: readonly Candidate[],
  identifier: string,
): Candidate[] {
  return candidates
    .filter(candidate => candidate.localIdentifier !== identifier)
    .map(candidate =>
      candidate.parentLocalIdentifier === identifier
        ? { ...candidate, parentLocalIdentifier: null }
        : candidate,
    );
}
