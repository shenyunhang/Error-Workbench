/// <reference types="node" />
/* 云端已给 sectionTitle，入库前把它补进子题题干的回归。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SECTION_REQUIREMENT_MAXIMUM_LENGTH,
  SECTION_REQUIREMENT_SEPARATOR,
  attachSectionRequirementToStemText,
  attachSectionRequirements,
  resolveSectionRequirement,
} from '../src/feature/capture/sectionRequirement';
import {
  extractProblemItems,
  splitParallelItems,
} from '../src/feature/capture/problemSplitting';
import { formatMultilineText } from '../src/feature/print/printDocument';
import type { ProblemCandidateResult } from '../src/feature/artificial_intelligence/types';

function readSource(relativePath: string): string {
  return readFileSync(join(__dirname, '..', relativePath), 'utf8').replace(
    /\r\n/g,
    '\n',
  );
}

function candidate(
  overrides: Partial<ProblemCandidateResult> = {},
): ProblemCandidateResult {
  return {
    sectionTitle: '3. 找规律填数',
    stemText: '(4) __，17，15，__，__，9，7，__',
    stemLatex: '',
    answer: '',
    analysis: '',
    knowledgePoints: [],
    difficulty: 1,
    errorCause: '',
    questionType: 'fill-blank',
    boundingBox: { x: 0.1, y: 0.4, width: 0.6, height: 0.03 },
    boundingBoxIsEstimated: true,
    isIncorrect: true,
    ...overrides,
  };
}

describe('大题要求的选取', () => {
  test('本题 sectionTitle 优先于整页 groupTitle', () => {
    expect(resolveSectionRequirement('3. 找规律填数', '第一单元')).toBe(
      '3. 找规律填数',
    );
    expect(SECTION_REQUIREMENT_SEPARATOR).toBe('：');
  });

  test('本题没给标题时回落整页标题，两者都空返回 null', () => {
    expect(resolveSectionRequirement('', '看词语，写拼音')).toBe(
      '看词语，写拼音',
    );
    expect(resolveSectionRequirement(null, null)).toBeNull();
    expect(resolveSectionRequirement('   ', '  ')).toBeNull();
    expect(resolveSectionRequirement(undefined, undefined)).toBeNull();
  });

  test('去掉尾随冒号与空白，超长截断到 120 字', () => {
    expect(resolveSectionRequirement('看拼音，写词语：  ', null)).toBe(
      '看拼音，写词语',
    );
    expect(resolveSectionRequirement('数一数，( )个正方体；', null)).toBe(
      '数一数，( )个正方体',
    );
    expect(
      resolveSectionRequirement('题'.repeat(200), null)?.length,
    ).toBe(SECTION_REQUIREMENT_MAXIMUM_LENGTH);
  });
});

describe('题干拼接', () => {
  test('补成「大题要求：子题题干」一行', () => {
    expect(
      attachSectionRequirementToStemText(
        '(4) __，17，15，__',
        '3. 找规律填数',
      ),
    ).toBe('3. 找规律填数：(4) __，17，15，__');
  });

  test('题干已含标题、等于标题或为空时不重复拼', () => {
    expect(
      attachSectionRequirementToStemText('找规律填数 (4) 8、9、__', '找规律填数'),
    ).toBe('找规律填数 (4) 8、9、__');
    expect(
      attachSectionRequirementToStemText('3. 找规律填数', '3. 找规律填数'),
    ).toBe('3. 找规律填数');
    expect(attachSectionRequirementToStemText('  ', '3. 找规律填数')).toBe('');
    expect(attachSectionRequirementToStemText('(1) 8、9', null)).toBe('(1) 8、9');
    expect(attachSectionRequirementToStemText('(1) 8、9', '  ')).toBe('(1) 8、9');
  });

  test('全角冒号不会被校对页当成并列项，换行会', () => {
    const joined = '3. 找规律填数：(4) __，17，15，__';
    expect(splitParallelItems(joined)).toEqual([]);
    expect(extractProblemItems(joined, true).items).toHaveLength(0);
    // 换行不仅按行拆，还会被编号切分逻辑再去掉行号，标题会被当成一道独立题目。
    expect(splitParallelItems('3. 找规律填数\n(4) __，17，15，__')).toEqual([
      '找规律填数',
      '__，17，15，__',
    ]);
    // 冒号前的标题作为共同前缀，真要拆分时仍留在每一项前面。
    expect(extractProblemItems('看拼音写词语：站立；木头', true).prefix).toBe(
      '看拼音写词语：',
    );
  });

  test('出卷把题干按原样写进卷面', () => {
    expect(formatMultilineText('3. 找规律填数：(4) __，17，15，__')).toBe(
      '3. 找规律填数：(4) __，17，15，__',
    );
  });
});

describe('批量补全', () => {
  test('只改 stemText，其它字段一律不动', () => {
    const input = [
      candidate(),
      candidate({
        sectionTitle: '',
        stemText: 'xiǎo niǎo',
        questionType: null,
        isIncorrect: null,
      }),
      candidate({ stemText: '数一数，( )个正方体', sectionTitle: '数一数，( )个正方体' }),
    ];
    const output = attachSectionRequirements(input, '第一单元');
    expect(output.map(result => result.stemText)).toEqual([
      '3. 找规律填数：(4) __，17，15，__，__，9，7，__',
      '第一单元：xiǎo niǎo',
      '数一数，( )个正方体',
    ]);
    expect(output.map(result => ({ ...result, stemText: '' }))).toEqual(
      input.map(result => ({ ...result, stemText: '' })),
    );
    // 不改写传入的结果，后处理链路上游仍可用原数组。
    expect(input[0].stemText).toBe('(4) __，17，15，__，__，9，7，__');
  });

  test('没有大题要求时原样返回题干', () => {
    const input = [candidate({ sectionTitle: '' })];
    expect(attachSectionRequirements(input, null)[0].stemText).toBe(
      '(4) __，17，15，__，__，9，7，__',
    );
  });
});

describe('静态接线', () => {
  test('pipeline 在后处理之后、转成候选之前补全', () => {
    const pipeline = readSource('src/feature/capture/capturePipeline.ts');
    expect(pipeline).toContain("from './sectionRequirement'");
    expect(pipeline).toContain(
      'attachSectionRequirements(results, summary.groupTitle)',
    );
    expect(pipeline).toContain('.map(\n      createEditableCandidate,\n    )');
    expect(pipeline).toContain("stemText: candidate.stemText.trim()");
    expect(pipeline.indexOf('markSuspiciousBoundingBoxes(')).toBeLessThan(
      pipeline.indexOf('return buildCloudBatch('),
    );
  });

  test('校对页、预览与文档写明题干已带大题要求', () => {
    expect(readSource('src/app/screens/CaptureReviewScreen.tsx')).toContain(
      '每道题的题干已补上所属大题的要求',
    );
    const preview = readSource('docs/ui-preview.html');
    expect(preview).toContain('3. 找规律填数：(4)');
    expect(preview.match(/<div\b/g)).toHaveLength(
      preview.match(/<\/div>/g)?.length ?? -1,
    );
    expect(preview.match(/<div class="circular-back">‹<\/div>/g)).toHaveLength(9);
    expect(preview.match(/class="phone-label"/g)).toHaveLength(15);
    for (const path of ['README.md', 'docs/architecture-design.md']) {
      const source = readSource(path);
      expect(source).toContain('sectionRequirement.ts');
      expect(source).toContain('sectionTitle');
    }
    expect(readSource('README.md')).toContain('大题要求补进题干');
    expect(readSource('docs/architecture-design.md')).toContain(
      '**大题要求补进题干**',
    );
    expect(readSource('src/feature/artificial_intelligence/prompts.ts')).toContain(
      "export const PROMPT_VERSION = '12'",
    );
  });
});
