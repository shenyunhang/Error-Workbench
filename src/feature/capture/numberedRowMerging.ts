import type {
  NormalizedBoundingBox,
  ProblemCandidateResult,
} from '../artificial_intelligence/types';

/**
 * 云端把带编号小题整行里的空格逐个拆成碎题时的本地合并兜底。
 *
 * 第十二版提示词已要求「(1)(2)(3)(4) 这样的编号行，一整行只给一道题」，
 * 但小模型仍可能像真机截图那样，把「找规律填数」一行里的每个数字、每个
 * 空格各给一个 problem 与一个碎框。这一层在云端结果转成候选之前，把同一
 * 编号行水平相邻的短碎片并回它所属的编号行：题干拼回整行、题界取并集，
 * 并标记题界需要复核；田字格、方格、词语格等没有编号锚的题目一律不动。
 *
 * 只按几何与文本判定，不依赖 React Native、SQLite 或网络。
 */

/**
 * 编号标记：括号编号「(1)」「（1）」或行首「1.」「1)」。
 * 行首编号刻意不认「1、」：数列题干「8、9、__、12」以顿号连接数字，
 * 极易被当成编号行，宁可少认这一种写法也不误把碎片当锚。
 */
const NUMBERED_ROW_MARKER = /[（(]\s*\d{1,2}\s*[)）]|^\s*\d{1,2}\s*[.)]/;
/** 只在题干开头一小段里找编号，避免把正文里出现的编号当成行号。 */
const NUMBERED_ROW_MARKER_SCAN_LENGTH = 16;

/** 同行判定：两框中心纵向差不超过较高框高度的比例。 */
export const NUMBERED_ROW_VERTICAL_TOLERANCE_RATIO = 0.6;
/** 碎片最多离锚多远才允许并回来（相对整页宽度）。 */
export const NUMBERED_ROW_HORIZONTAL_SPAN = 0.85;
/** 碎片题干长度上限；长段落更像另一道完整的题，不合并。 */
export const NUMBERED_ROW_FRAGMENT_MAXIMUM_LENGTH = 40;
/** 一个分组里至少要有一个编号锚，才认为这一组值得做整行合并。 */
export const MINIMUM_NUMBERED_ROW_FRAGMENTS = 2;

/** 旧模型响应与测试 mock 可能缺字段，文本一律按空串兜底。 */
function safeText(value: string | null | undefined): string {
  return typeof value === 'string' ? value : '';
}

function safeKnowledgePoints(
  value: readonly string[] | null | undefined,
): readonly string[] {
  return Array.isArray(value) ? value : [];
}

export function isNumberedRowAnchorText(stemText: string): boolean {
  return NUMBERED_ROW_MARKER.test(
    safeText(stemText).slice(0, NUMBERED_ROW_MARKER_SCAN_LENGTH),
  );
}

function boxCenterY(box: NormalizedBoundingBox): number {
  return box.y + box.height / 2;
}

function clampUnitInterval(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** 两个框是否在版面的同一行、且碎片位于锚的右侧附近。 */
export function isSameNumberedRow(
  anchorBox: NormalizedBoundingBox,
  fragmentBox: NormalizedBoundingBox,
): boolean {
  const verticalDistance = Math.abs(
    boxCenterY(anchorBox) - boxCenterY(fragmentBox),
  );
  const heightScale = Math.max(anchorBox.height, fragmentBox.height);
  if (verticalDistance > heightScale * NUMBERED_ROW_VERTICAL_TOLERANCE_RATIO) {
    return false;
  }
  const centerX = fragmentBox.x + fragmentBox.width / 2;
  return (
    centerX >= anchorBox.x - 0.02 &&
    fragmentBox.x <= anchorBox.x + NUMBERED_ROW_HORIZONTAL_SPAN
  );
}

function unionBoundingBox(
  boxes: readonly NormalizedBoundingBox[],
): NormalizedBoundingBox {
  const left = Math.min(...boxes.map(box => box.x));
  const top = Math.min(...boxes.map(box => box.y));
  const right = Math.max(...boxes.map(box => box.x + box.width));
  const bottom = Math.max(...boxes.map(box => box.y + box.height));
  return {
    x: clampUnitInterval(left),
    y: clampUnitInterval(top),
    width: Math.max(0.01, clampUnitInterval(right) - clampUnitInterval(left)),
    height: Math.max(0.01, clampUnitInterval(bottom) - clampUnitInterval(top)),
  };
}

function joinUniqueParts(parts: readonly string[], separator: string): string {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const part of parts) {
    const trimmed = safeText(part).trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    unique.push(trimmed);
  }
  return unique.join(separator);
}

function mergeIsIncorrect(
  results: readonly ProblemCandidateResult[],
): boolean | null {
  if (results.some(result => result.isIncorrect === true)) {
    return true;
  }
  if (results.every(result => result.isIncorrect === false)) {
    return false;
  }
  return null;
}

/** 按版面从左到右、从上到下拼回一整行，题界取并集并标成需要复核。 */
function mergeRow(
  anchor: ProblemCandidateResult,
  fragments: readonly ProblemCandidateResult[],
): ProblemCandidateResult {
  const row = [anchor, ...fragments].sort(
    (first, second) =>
      (first.boundingBox?.x ?? 0) - (second.boundingBox?.x ?? 0) ||
      (first.boundingBox?.y ?? 0) - (second.boundingBox?.y ?? 0),
  );
  const boxes = row.flatMap(result =>
    result.boundingBox === null ? [] : [result.boundingBox],
  );
  const knowledgePoints = [
    ...new Set(row.flatMap(result => safeKnowledgePoints(result.knowledgePoints))),
  ];
  return {
    ...anchor,
    stemText: joinUniqueParts(
      row.map(result => safeText(result.stemText)),
      ' ',
    ),
    stemLatex: joinUniqueParts(
      row.map(result => safeText(result.stemLatex)),
      ' ',
    ),
    answer: joinUniqueParts(
      row.map(result => safeText(result.answer)),
      '；',
    ),
    analysis: joinUniqueParts(
      row.map(result => safeText(result.analysis)),
      ' ',
    ),
    errorCause: joinUniqueParts(
      row.map(result => safeText(result.errorCause)),
      ' ',
    ),
    knowledgePoints,
    questionType:
      anchor.questionType ??
      row.find(result => result.questionType !== null)?.questionType ??
      null,
    isIncorrect: mergeIsIncorrect(row),
    boundingBox: boxes.length > 0 ? unionBoundingBox(boxes) : null,
    boundingBoxIsEstimated: true,
  };
}

interface NumberedRowGroup {
  anchorIndexes: number[];
  fragmentIndexes: number[];
}

/** 按大题标题分组，避免把两个不同大题里同一水平位置的碎片并到一起。 */
function groupBySection(
  results: readonly ProblemCandidateResult[],
): Map<string, NumberedRowGroup> {
  const groups = new Map<string, NumberedRowGroup>();
  results.forEach((result, index) => {
    // 没有题界就没法判断同不同行，既不作为锚也不作为碎片。
    if (result.boundingBox === null) {
      return;
    }
    const key = safeText(result.sectionTitle).trim();
    const stemText = safeText(result.stemText).trim();
    const group = groups.get(key) ?? { anchorIndexes: [], fragmentIndexes: [] };
    if (isNumberedRowAnchorText(stemText)) {
      group.anchorIndexes.push(index);
    } else if (
      stemText.length > 0 &&
      stemText.length <= NUMBERED_ROW_FRAGMENT_MAXIMUM_LENGTH
    ) {
      group.fragmentIndexes.push(index);
    }
    groups.set(key, group);
  });
  return groups;
}

/**
 * 把同一编号行内的碎框并回编号行。没有编号锚、没有同行碎片或碎片太少时
 * 原样返回，保证田字格、口算算式与整段阅读题不会被误合并。
 */
export function mergeNumberedRowFragments(
  results: readonly ProblemCandidateResult[],
): ProblemCandidateResult[] {
  const absorbed = new Map<number, number[]>();
  groupBySection(results).forEach(group => {
    if (
      group.anchorIndexes.length === 0 ||
      group.fragmentIndexes.length < MINIMUM_NUMBERED_ROW_FRAGMENTS
    ) {
      return;
    }
    const anchors = group.anchorIndexes.map(index => ({
      index,
      box: results[index].boundingBox as NormalizedBoundingBox,
    }));
    for (const fragmentIndex of group.fragmentIndexes) {
      const fragmentBox = results[fragmentIndex]
        .boundingBox as NormalizedBoundingBox;
      const candidates = anchors.filter(anchor =>
        isSameNumberedRow(anchor.box, fragmentBox),
      );
      if (candidates.length === 0) {
        continue;
      }
      // 多个编号行同时命中时，取纵向最近、再取水平最近的那一行。
      candidates.sort(
        (first, second) =>
          Math.abs(boxCenterY(first.box) - boxCenterY(fragmentBox)) -
            Math.abs(boxCenterY(second.box) - boxCenterY(fragmentBox)) ||
          Math.abs(first.box.x - fragmentBox.x) -
            Math.abs(second.box.x - fragmentBox.x),
      );
      const target = candidates[0].index;
      const fragments = absorbed.get(target) ?? [];
      fragments.push(fragmentIndex);
      absorbed.set(target, fragments);
    }
  });

  if (absorbed.size === 0) {
    return [...results];
  }
  const absorbedIndexes = new Set([...absorbed.values()].flat());
  return results.flatMap((result, index) => {
    if (absorbedIndexes.has(index)) {
      return [];
    }
    const fragmentIndexes = absorbed.get(index);
    return fragmentIndexes === undefined
      ? [result]
      : [mergeRow(result, fragmentIndexes.map(i => results[i]))];
  });
}
