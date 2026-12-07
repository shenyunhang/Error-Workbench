import {
  MAXIMUM_AUTOMATIC_SPLIT_COUNT,
  distributeBoundingBoxes,
  extractProblemItems,
  splitCombinedProblemResult,
  splitCombinedResults,
  splitEditableCandidateText,
  splitParallelItems,
} from '../src/feature/capture/problemSplitting';
import type { ProblemCandidateResult } from '../src/feature/artificial_intelligence/types';

/** 用户截图里云端把三个错词合并成一道题的真实形态。 */
const COMBINED_RESULT: ProblemCandidateResult = {
  sectionTitle: '看词语，写拼音',
  stemText: '看词语，写拼音（错题）：站立；木头；组词',
  stemLatex: '',
  answer: '站立：zhàn lì；木头：mù tou；组词：zǔ cí',
  analysis:
    '1. “站立”：“站”读 zhàn，第四声。\n2. “木头”：“头”读轻声 tou。\n3. “组词”：“组”是平舌音 zǔ。',
  knowledgePoints: ['拼音'],
  difficulty: 2,
  errorCause: '',
  questionType: 'fill-blank',
  boundingBox: { x: 0, y: 0, width: 1, height: 0.9 },
  boundingBoxIsEstimated: false,
  isIncorrect: true,
};

function singleResult(
  overrides: Partial<ProblemCandidateResult> = {},
): ProblemCandidateResult {
  return {
    ...COMBINED_RESULT,
    stemText: '看词语，写拼音：站立',
    answer: 'zhàn lì',
    analysis: '“站”读 zhàn。',
    ...overrides,
  };
}

describe('extractProblemItems', () => {
  it('从冒号后的分号并列项里提取词语并保留共同题干', () => {
    expect(extractProblemItems(COMBINED_RESULT.stemText)).toEqual({
      prefix: '看词语，写拼音（错题）：',
      items: ['站立', '木头', '组词'],
    });
  });

  it('自动路径不按顿号拆，避免误切选择题选项', () => {
    expect(extractProblemItems('下列词语：苹果、香蕉、梨').items).toEqual([]);
  });

  it('用户主动拆分时允许按顿号切', () => {
    expect(
      extractProblemItems('下列词语：苹果、香蕉、梨', true).items,
    ).toEqual(['苹果', '香蕉', '梨']);
  });

  it('兼容编号行与挤在同一行的编号', () => {
    expect(extractProblemItems('1. 第一题 2. 第二题').items).toEqual([
      '第一题',
      '第二题',
    ]);
    expect(extractProblemItems('1. 第一题\n2. 第二题').items).toEqual([
      '第一题',
      '第二题',
    ]);
  });

  it('只有一个待答项目时返回空 items', () => {
    expect(extractProblemItems('看词语，写拼音：站立').items).toEqual([]);
    expect(extractProblemItems('').items).toEqual([]);
  });
});

describe('splitParallelItems', () => {
  it('按分号拆答案', () => {
    expect(splitParallelItems('站立：a；木头：b；组词：c')).toEqual([
      '站立：a',
      '木头：b',
      '组词：c',
    ]);
  });

  it('按编号拆解析', () => {
    expect(splitParallelItems('1. 第一步\n2. 第二步')).toEqual([
      '第一步',
      '第二步',
    ]);
  });

  it('没有并列结构时返回空数组', () => {
    expect(splitParallelItems('只有一项')).toEqual([]);
    expect(splitParallelItems('  ')).toEqual([]);
  });
});

describe('distributeBoundingBoxes', () => {
  it('把整页框纵向等分且不越界', () => {
    expect(
      distributeBoundingBoxes({ x: 0, y: 0, width: 1, height: 0.9 }, 3),
    ).toEqual([
      { x: 0, y: 0, width: 1, height: 0.3 },
      { x: 0, y: 0.3, width: 1, height: 0.3 },
      { x: 0, y: 0.6, width: 1, height: 0.3 },
    ]);
  });

  it('没有题界时为每项返回 null，单项时原样返回', () => {
    expect(distributeBoundingBoxes(null, 2)).toEqual([null, null]);
    const box = { x: 0.1, y: 0.2, width: 0.3, height: 0.4 };
    expect(distributeBoundingBoxes(box, 1)).toEqual([box]);
  });
});

describe('splitCombinedProblemResult', () => {
  it('把合并的三个错词拆成三道独立题，答案去掉词名前缀', () => {
    const split = splitCombinedProblemResult(COMBINED_RESULT);
    expect(split).toHaveLength(3);
    expect(split.map(item => item.stemText)).toEqual([
      '看词语，写拼音（错题）：站立',
      '看词语，写拼音（错题）：木头',
      '看词语，写拼音（错题）：组词',
    ]);
    expect(split.map(item => item.answer)).toEqual([
      'zhàn lì',
      'mù tou',
      'zǔ cí',
    ]);
    expect(split[1].analysis).toContain('轻声');
    expect(split.every(item => item.boundingBoxIsEstimated)).toBe(true);
    expect(split.map(item => item.boundingBox?.y)).toEqual([0, 0.3, 0.6]);
    expect(split[0].knowledgePoints).toEqual(['拼音']);
  });

  it('答案与解析数量对不上时不把整段重复分配给每一题', () => {
    const split = splitCombinedProblemResult(
      singleResult({
        stemText: '题目：甲；乙',
        answer: '只给了一个答案',
        analysis: '只给了一段解析',
      }),
    );
    expect(split).toHaveLength(2);
    expect(split.map(item => item.answer)).toEqual(['', '']);
    expect(split.map(item => item.analysis)).toEqual(['', '']);
  });

  it('单项与超长并列项都不拆', () => {
    expect(splitCombinedProblemResult(singleResult())).toHaveLength(1);
    const tooMany = Array.from(
      { length: MAXIMUM_AUTOMATIC_SPLIT_COUNT + 1 },
      (_, index) => `词${index}`,
    ).join('；');
    expect(
      splitCombinedProblemResult(singleResult({ stemText: `题目：${tooMany}` })),
    ).toHaveLength(1);
  });

  it('顿号并列项不会被自动拆开', () => {
    expect(
      splitCombinedProblemResult(
        singleResult({ stemText: '题目：站立、木头、组词' }),
      ),
    ).toHaveLength(1);
  });
});

describe('splitEditableCandidateText', () => {
  it('用户主动拆分时按顿号切', () => {
    const split = splitEditableCandidateText(
      {
        stemText: '题目：站立、木头、组词',
        answer: 'a、b、c',
        analysis: '',
        boundingBox: { x: 0, y: 0, width: 1, height: 0.6 },
      },
      true,
    );
    expect(split.map(item => item.stemText)).toEqual([
      '题目：站立',
      '题目：木头',
      '题目：组词',
    ]);
  });
});

describe('splitCombinedResults', () => {
  const incorrect = singleResult({ isIncorrect: true });
  const correct = singleResult({
    stemText: '看词语，写拼音：上山',
    isIncorrect: false,
  });
  const unknown = singleResult({
    stemText: '看词语，写拼音：水火',
    isIncorrect: null,
  });

  it('只收错题口径过滤掉明确答对的项目', () => {
    const result = splitCombinedResults(
      [incorrect, correct, unknown],
      'incorrect-only',
    );
    expect(result).toHaveLength(2);
    expect(result.map(item => item.isIncorrect)).toEqual([true, null]);
  });

  it('全是答对时宁可保留，让用户在校对页取消勾选', () => {
    expect(
      splitCombinedResults([correct], 'incorrect-only'),
    ).toHaveLength(1);
  });

  it('整页口径保留所有项目，并对合并结果继续拆分', () => {
    const result = splitCombinedResults(
      [COMBINED_RESULT, correct],
      'entire-page',
    );
    expect(result).toHaveLength(4);
    expect(result[3].isIncorrect).toBe(false);
  });
});
