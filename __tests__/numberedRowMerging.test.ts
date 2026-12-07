/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MINIMUM_NUMBERED_ROW_FRAGMENTS,
  isNumberedRowAnchorText,
  isSameNumberedRow,
  mergeNumberedRowFragments,
} from '../src/feature/capture/numberedRowMerging';
import type {
  NormalizedBoundingBox,
  ProblemCandidateResult,
} from '../src/feature/artificial_intelligence/types';

function readSource(relativePath: string): string {
  return readFileSync(join(__dirname, '..', relativePath), 'utf8');
}

function fragment(
  overrides: Partial<ProblemCandidateResult> = {},
): ProblemCandidateResult {
  return {
    sectionTitle: '3. 找规律填数',
    stemText: '12',
    stemLatex: '',
    answer: '',
    analysis: '',
    knowledgePoints: [],
    difficulty: 1,
    errorCause: '',
    questionType: 'fill-blank',
    boundingBox: { x: 0.22, y: 0.5, width: 0.05, height: 0.025 },
    boundingBoxIsEstimated: false,
    isIncorrect: true,
    ...overrides,
  };
}

function box(y: number, x: number, width = 0.05): NormalizedBoundingBox {
  return { x, y, width, height: 0.025 };
}

/** 复刻真机截图：四行编号小题，每行一个编号锚和两个只框住数字/空格的碎框。 */
function screenshotResults(): ProblemCandidateResult[] {
  return [0.5, 0.54, 0.58, 0.62].flatMap((y, rowIndex) => [
    fragment({
      stemText: `(${rowIndex + 1}) 8、9、`,
      answer: `第${rowIndex + 1}空`,
      analysis: `规律 ${rowIndex + 1}`,
      knowledgePoints: ['找规律'],
      boundingBox: box(y, 0.08, 0.08),
    }),
    fragment({
      stemText: `${12 + rowIndex}`,
      answer: `${12 + rowIndex}`,
      boundingBox: box(y, 0.22),
    }),
    fragment({
      stemText: '__',
      boundingBox: box(y, 0.38, 0.06),
    }),
  ]);
}

describe('编号行锚与同行判定', () => {
  it('认括号编号与行首数字编号，不认正文中间的数字', () => {
    expect(isNumberedRowAnchorText('(1) 8、9、__')).toBe(true);
    expect(isNumberedRowAnchorText('（4）17、15、__')).toBe(true);
    expect(isNumberedRowAnchorText('1. 2+5=')).toBe(true);
    expect(isNumberedRowAnchorText('3. 找规律填数')).toBe(true);
    expect(isNumberedRowAnchorText('1) 看图列式')).toBe(true);
    // 顿号连接的数列是这一版的真实碎片形态，不能被当成行号。
    expect(isNumberedRowAnchorText('8、9、__、12')).toBe(false);
    expect(
      isNumberedRowAnchorText('请先阅读这段文字，然后回答后面的 (1) 空'),
    ).toBe(false);
  });

  it('同一行且位于锚右侧才判同行，跨行与左侧都不算', () => {
    const anchor = box(0.5, 0.08, 0.08);
    expect(isSameNumberedRow(anchor, box(0.5, 0.22))).toBe(true);
    expect(isSameNumberedRow(anchor, box(0.54, 0.22))).toBe(false);
    expect(isSameNumberedRow(anchor, box(0.5, 0.01))).toBe(false);
    expect(isSameNumberedRow(anchor, box(0.5, 0.96))).toBe(false);
  });

  it('至少要有两个碎片才启动合并，避免动到单格题', () => {
    expect(MINIMUM_NUMBERED_ROW_FRAGMENTS).toBe(2);
  });
});

describe('mergeNumberedRowFragments', () => {
  it('把四行编号小题的碎框并回四道整行题', () => {
    const merged = mergeNumberedRowFragments(screenshotResults());
    expect(merged).toHaveLength(4);
    expect(merged.map(item => item.stemText)).toEqual([
      '(1) 8、9、 12 __',
      '(2) 8、9、 13 __',
      '(3) 8、9、 14 __',
      '(4) 8、9、 15 __',
    ]);
    expect(merged.every(item => item.boundingBoxIsEstimated)).toBe(true);
    expect(merged[0].boundingBox?.x).toBe(0.08);
    expect(merged[0].boundingBox?.y).toBe(0.5);
    expect(merged[0].boundingBox?.width).toBeCloseTo(0.36, 5);
    expect(merged[0].boundingBox?.height).toBeCloseTo(0.025, 5);
    expect(merged[3].boundingBox?.y).toBe(0.62);
  });

  it('答案、解析、错因、知识点、题型与答错状态都随整行一起收敛', () => {
    const merged = mergeNumberedRowFragments(screenshotResults());
    expect(merged[0].answer).toContain('第1空');
    expect(merged[0].answer).toContain('12');
    expect(merged[0].analysis).toContain('规律 1');
    expect(merged[0].knowledgePoints).toEqual(['找规律']);
    expect(merged[0].questionType).toBe('fill-blank');
    expect(merged[0].isIncorrect).toBe(true);
    expect(merged[0].sectionTitle).toBe('3. 找规律填数');
  });

  it('锚没给题型时沿用碎片里的题型，答错与答对混合时判为答错', () => {
    const results = [
      fragment({
        stemText: '(1) 8、9、',
        questionType: null,
        isIncorrect: false,
        boundingBox: box(0.5, 0.08),
      }),
      fragment({ stemText: '12', isIncorrect: true, boundingBox: box(0.5, 0.22) }),
      fragment({ stemText: '__', isIncorrect: null, boundingBox: box(0.5, 0.38) }),
    ];
    const merged = mergeNumberedRowFragments(results);
    expect(merged).toHaveLength(1);
    expect(merged[0].questionType).toBe('fill-blank');
    expect(merged[0].isIncorrect).toBe(true);
  });

  it('合并题保留锚在原数组中的位置，没吃到碎片的题原样保留', () => {
    const untouched = fragment({
      sectionTitle: '1. 口算',
      stemText: '2+5=',
      boundingBox: box(0.1, 0.6),
    });
    const merged = mergeNumberedRowFragments([
      untouched,
      ...screenshotResults(),
    ]);
    expect(merged).toHaveLength(5);
    expect(merged[0]).toBe(untouched);
    expect(merged[1].stemText).toBe('(1) 8、9、 12 __');
  });

  it('没有编号锚时完全不动，田字格与口算算式不会被按行合并', () => {
    const results = screenshotResults().map(item =>
      item.stemText.startsWith('(')
        ? { ...item, stemText: '8、9、' }
        : item,
    );
    const merged = mergeNumberedRowFragments(results);
    expect(merged).toEqual(results);
  });

  it('碎片不足、跨行、跨大题、长段落与没有题界都不合并', () => {
    const anchor = fragment({
      stemText: '(1) 8、9、',
      boundingBox: box(0.5, 0.08),
    });
    const nearFragment = fragment({ boundingBox: box(0.5, 0.22) });

    expect(
      mergeNumberedRowFragments([anchor, nearFragment]),
    ).toHaveLength(2);

    const farFragment = fragment({ boundingBox: box(0.7, 0.22) });
    const otherSection = fragment({
      sectionTitle: '4. 看图列式',
      boundingBox: box(0.5, 0.38),
    });
    const merged = mergeNumberedRowFragments([
      anchor,
      nearFragment,
      farFragment,
      otherSection,
    ]);
    expect(merged).toHaveLength(3);
    expect(merged[0].stemText).toBe('(1) 8、9、 12');
    expect(merged[1].boundingBox?.y).toBe(0.7);
    expect(merged[2].sectionTitle).toBe('4. 看图列式');

    const longFragment = fragment({
      stemText:
        '这是一整段阅读题的题干，长度超过碎片上限，不应该被并进编号行里，这一句只是为了确保超过四十个字符的上限而写，不属于编号行',
      boundingBox: box(0.5, 0.38),
    });
    expect(
      mergeNumberedRowFragments([anchor, nearFragment, longFragment]),
    ).toHaveLength(3);

    const nullBoxFragment = fragment({ boundingBox: null });
    expect(
      mergeNumberedRowFragments([anchor, nearFragment, nullBoxFragment]),
    ).toHaveLength(3);
  });

  it('云端响应缺 sectionTitle 等字段时不崩，仍按空标题分组', () => {
    const incomplete = (stemText: string, x: number) =>
      ({
        stemText,
        boundingBox: box(0.5, x),
      } as unknown as ProblemCandidateResult);
    const merged = mergeNumberedRowFragments([
      incomplete('(1) 8、9、', 0.08),
      incomplete('12', 0.22),
      incomplete('__', 0.38),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].stemText).toBe('(1) 8、9、 12 __');
    expect(merged[0].knowledgePoints).toEqual([]);
    expect(merged[0].isIncorrect).toBeNull();
  });

  it('相邻编号行同时命中碎片时归到纵向最近的那一行', () => {
    const firstAnchor = fragment({
      stemText: '(1) 8、9、',
      boundingBox: box(0.5, 0.08),
    });
    const secondAnchor = fragment({
      stemText: '(2) 8、9、',
      boundingBox: box(0.52, 0.08),
    });
    const firstFragment = fragment({
      stemText: '12',
      boundingBox: box(0.5, 0.22),
    });
    // 两行都能命中，但纵向离第一行更近，应归第一行。
    const nearerToFirstRow = fragment({
      stemText: '18',
      boundingBox: box(0.508, 0.38),
    });
    const secondRowFragment = fragment({
      stemText: '24',
      boundingBox: box(0.52, 0.22),
    });
    const merged = mergeNumberedRowFragments([
      firstAnchor,
      secondAnchor,
      firstFragment,
      nearerToFirstRow,
      secondRowFragment,
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0].stemText).toBe('(1) 8、9、 12 18');
    expect(merged[1].stemText).toBe('(2) 8、9、 24');
  });
});

describe('识别结果与提示词接线', () => {
  const pipelineSource = readSource('src/feature/capture/capturePipeline.ts');
  const promptSource = readSource(
    'src/feature/artificial_intelligence/prompts.ts',
  );

  test('自动拆分之后、可疑框标记之前做整行合并', () => {
    expect(pipelineSource).toContain(
      "import { mergeNumberedRowFragments } from './numberedRowMerging'",
    );
    const outerCall = 'results = markSuspiciousBoundingBoxes(';
    const mergeCall =
      'mergeNumberedRowFragments(splitCombinedResults(multiple.problems, scope))';
    expect(pipelineSource).toContain(outerCall);
    expect(pipelineSource).toContain(mergeCall);
    expect(pipelineSource.indexOf(outerCall)).toBeLessThan(
      pipelineSource.indexOf(mergeCall),
    );
    expect(pipelineSource).toContain('findSuspiciousBoundingBoxIndexes(boxes)');
  });

  test('录入页、校对页与静态预览的口径说明都写明编号行整行一道题', () => {
    expect(
      readSource('src/app/captureEntry.ts'),
    ).toContain('带编号的小题以整行为一道题');
    expect(
      readSource('src/app/screens/CaptureReviewScreen.tsx'),
    ).toContain('带编号的小题整行算一道');
    expect(
      readSource('docs/ui-preview.html'),
    ).toContain('带编号的小题以整行为一道题');
  });

  test('第十二版提示词要求编号行整行一道题并给整行框', () => {
    expect(promptSource).toContain("export const PROMPT_VERSION = '12'");
    expect(promptSource).toContain('带编号的小题以「一整行」为一道题');
    expect(promptSource).toContain('绝对不要按数字或按空格逐个拆成碎题');
    expect(promptSource).toContain('编号小题的框要左右贴住该行外沿');
  });
});
