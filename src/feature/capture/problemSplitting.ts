import type {
  NormalizedBoundingBox,
  ProblemCandidateResult,
  ProblemCaptureScope,
} from '../artificial_intelligence/types';

/**
 * 云端把多个词语/小问合并进一道题时的自动拆分兜底。
 *
 * 第四版 Prompt 已经要求「一个 problem 只含一个可独立判分的项目」，但模型仍可能
 * 返回「看词语，写拼音：站立；木头；组词」这种合并结果。这一层在结果转成候选之前
 * 把并列项拆开，并为拆出来的每一项分配估算题界；估算框会在校对页明确标注，
 * 用户仍可手动重框或微调。
 *
 * 纯 TypeScript，不依赖 React Native、SQLite 或网络。
 */

export const MAXIMUM_AUTOMATIC_SPLIT_COUNT = 40;

export interface ProblemItemsExtraction {
  /** 冒号之前的共同题干，拆分后保留在每一道题前面。 */
  prefix: string;
  items: string[];
}

const NUMBERED_ITEM_PREFIX = /^\s*(?:\d+[.、)]|[（(]\d+[)）])\s*/;
const NUMBERED_ITEM_START = /^\s*(?:\d+[.、)]|[（(]\d+[)）])/;

function escapeRegularExpression(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function splitBySeparator(
  text: string,
  separators: readonly string[],
): string[] {
  for (const separator of separators) {
    const parts = text
      .split(separator)
      .map(part => part.trim())
      .filter(part => part.length > 0);
    if (parts.length >= 2) {
      return parts;
    }
  }
  return [];
}

/** 兼容「1. xxx\n2. yyy」与挤在同一行的「1. xxx 2. yyy」。 */
function splitNumberedItems(text: string): string[] {
  const byLine = text
    .split(/\n+/)
    .map(line => line.trim())
    .filter(line => line.length > 0);
  const lines =
    byLine.length > 1
      ? byLine
      : text
          .split(/(?=\b\d+\.\s)/)
          .map(line => line.trim())
          .filter(line => line.length > 0);
  const numbered = lines.filter(line => NUMBERED_ITEM_START.test(line));
  if (numbered.length < 2) {
    return [];
  }
  return numbered.map(line => line.replace(NUMBERED_ITEM_PREFIX, '').trim());
}

export function splitParallelItems(text: string): string[] {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return [];
  }
  const numbered = splitNumberedItems(trimmed);
  if (numbered.length >= 2) {
    return numbered;
  }
  return splitBySeparator(trimmed, ['；', ';', '\n']);
}

/**
 * 从题干里提取并列项。冒号前的部分作为共同前缀保留，
 * 例如「看词语，写拼音（错题）：站立；木头；组词」→ 前缀 + 三个词。
 */
export function extractProblemItems(
  stemText: string,
  allowEnumerationSeparator: boolean = false,
): ProblemItemsExtraction {
  const trimmed = stemText.trim();
  if (trimmed.length === 0) {
    return { prefix: '', items: [] };
  }
  const colonMatch = /^([\s\S]{2,60}?)[：:]\s*([\s\S]+)$/.exec(trimmed);
  const body = colonMatch?.[2] ?? trimmed;
  const prefix = colonMatch !== null ? `${colonMatch[1].trim()}：` : '';

  const numbered = splitNumberedItems(body);
  if (numbered.length >= 2) {
    return { prefix: '', items: numbered };
  }
  // 顿号在中文题干里也可能只是选项或并列成分，自动拆分时一律不认；
  // 只有用户在校对页明确点「拆分此候选」时才允许按顿号切。
  const separators = allowEnumerationSeparator
    ? ['；', ';', '\n', '、']
    : ['；', ';', '\n'];
  const items = splitBySeparator(body, separators);
  return { prefix, items };
}

function clampUnitInterval(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** 原框按项目数纵向等分；无法准确还原版面，因此所有结果都标记为估算。 */
export function distributeBoundingBoxes(
  box: NormalizedBoundingBox | null,
  count: number,
): Array<NormalizedBoundingBox | null> {
  if (box === null) {
    return Array.from({ length: count }, () => null);
  }
  if (count <= 1) {
    return [box];
  }
  const sliceHeight = box.height / count;
  return Array.from({ length: count }, (_, index) => ({
    x: clampUnitInterval(box.x),
    y: clampUnitInterval(box.y + sliceHeight * index),
    width: Math.max(0.01, Math.min(box.width, 1 - box.x)),
    height: Math.max(0.01, sliceHeight),
  }));
}

/** 答案片段常带着词名前缀（「站立：zhàn lì」），与对应题目一致时去掉。 */
function stripItemLabel(part: string, item: string): string {
  const pattern = new RegExp(
    `^["“]?${escapeRegularExpression(item)}["”]?\\s*[：:]\\s*([\\s\\S]+)$`,
  );
  const match = pattern.exec(part.trim());
  return match !== null ? match[1].trim() : part.trim();
}

function pickMatchingPart(
  parts: readonly string[],
  expectedCount: number,
  index: number,
): string {
  return parts.length === expectedCount ? (parts[index] ?? '') : '';
}

export interface EditableCandidateText {
  stemText: string;
  answer: string;
  analysis: string;
  boundingBox: NormalizedBoundingBox | null;
}

/** 拆分一段可编辑的题目文本；拆不出来时返回只含原内容的数组。 */
export function splitEditableCandidateText(
  candidate: EditableCandidateText,
  allowEnumerationSeparator: boolean = false,
): EditableCandidateText[] {
  const { prefix, items } = extractProblemItems(
    candidate.stemText,
    allowEnumerationSeparator,
  );
  if (
    items.length < 2 ||
    items.length > MAXIMUM_AUTOMATIC_SPLIT_COUNT ||
    prefix.length > 120
  ) {
    return [candidate];
  }
  const answerParts = splitParallelItems(candidate.answer);
  const analysisParts = splitParallelItems(candidate.analysis);
  const boxes = distributeBoundingBoxes(candidate.boundingBox, items.length);

  return items.map((item, index) => ({
    stemText: prefix.length > 0 ? `${prefix}${item}` : item,
    answer: stripItemLabel(
      pickMatchingPart(answerParts, items.length, index),
      item,
    ),
    analysis: pickMatchingPart(analysisParts, items.length, index),
    boundingBox: boxes[index] ?? null,
  }));
}

export function splitCombinedProblemResult(
  result: ProblemCandidateResult,
): ProblemCandidateResult[] {
  const split = splitEditableCandidateText({
    stemText: result.stemText,
    answer: result.answer,
    analysis: result.analysis,
    boundingBox: result.boundingBox,
  });
  if (split.length < 2) {
    return [result];
  }
  return split.map(item => ({
    ...result,
    ...item,
    boundingBoxIsEstimated: true,
  }));
}

export function splitCombinedResults(
  results: readonly ProblemCandidateResult[],
  scope: ProblemCaptureScope,
): ProblemCandidateResult[] {
  const flattened: ProblemCandidateResult[] = [];
  for (const result of results) {
    flattened.push(...splitCombinedProblemResult(result));
  }
  if (scope === 'entire-page') {
    return flattened;
  }
  // 只收错题口径下的双保险：明确标记为答对的项目不入库；全是 false 时
  // 说明模型误判了口径，宁可全部保留让用户在校对页自己取消勾选。
  const incorrectOnly = flattened.filter(
    result => result.isIncorrect !== false,
  );
  return incorrectOnly.length > 0 ? incorrectOnly : flattened;
}
