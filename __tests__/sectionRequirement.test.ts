/// <reference types="node" />
/* 云端已给 sectionTitle，入库前把它补进子题题干的回归。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SECTION_REQUIREMENT_MAXIMUM_LENGTH,
  SECTION_REQUIREMENT_SEPARATOR,
  attachSectionRequirementToStemText,
  attachSectionRequirements,
  cleanLegacyStemText,
  resolveSectionRequirement,
  separateSectionRequirementLine,
  stripSectionTitleNumber,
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
  test('本题 sectionTitle 优先于整页 groupTitle，并去掉大题编号', () => {
    expect(resolveSectionRequirement('3. 找规律填数', '第一单元')).toBe(
      '找规律填数',
    );
    expect(SECTION_REQUIREMENT_SEPARATOR).toBe('\n');
  });

  test('题号去掉括号编号、中文编号与顿号编号，只留要求文字', () => {
    expect(stripSectionTitleNumber('1.口算。')).toBe('口算。');
    expect(stripSectionTitleNumber(' 3. 找规律填数')).toBe('找规律填数');
    expect(stripSectionTitleNumber('一、看拼音写词语')).toBe('看拼音写词语');
    expect(stripSectionTitleNumber('(1) 数一数')).toBe('数一数');
    expect(stripSectionTitleNumber('（二）读一读')).toBe('读一读');
    expect(stripSectionTitleNumber('看词语，写拼音')).toBe('看词语，写拼音');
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
  test('补成「大题要求换行子题题干」两行', () => {
    expect(
      attachSectionRequirementToStemText(
        '(4) __，17，15，__',
        '3. 找规律填数',
      ),
    ).toBe('找规律填数\n(4) __，17，15，__');
    expect(
      attachSectionRequirementToStemText('1+5=', '1.口算。'),
    ).toBe('口算。\n1+5=');
  });

  test('题干已含标题、等于标题或为空时不重复拼', () => {
    expect(
      attachSectionRequirementToStemText('找规律填数 (4) 8、9、__', '找规律填数'),
    ).toBe('找规律填数 (4) 8、9、__');
    expect(
      attachSectionRequirementToStemText('找规律填数', '3. 找规律填数'),
    ).toBe('找规律填数');
    expect(attachSectionRequirementToStemText('  ', '3. 找规律填数')).toBe('');
    expect(attachSectionRequirementToStemText('(1) 8、9', null)).toBe('(1) 8、9');
    expect(attachSectionRequirementToStemText('(1) 8、9', '  ')).toBe('(1) 8、9');
  });

  test('换行会被校对页当并列项，所以由 separateSectionRequirementLine 先剥掉要求行', () => {
    const joined = '找规律填数\n(4) __，17，15，__';
    // 不剥离时确实会按换行拆成两项，编号切分还会去掉行号。
    expect(splitParallelItems(joined)).toEqual([
      '找规律填数',
      '(4) __，17，15，__',
    ]);
    const separated = separateSectionRequirementLine(joined);
    expect(separated).toEqual({
      requirement: '找规律填数',
      body: '(4) __，17，15，__',
    });
    expect(extractProblemItems(separated.body, true).items).toHaveLength(0);
    // 真正并列的题干仍可拆，冒号前缀仍作为共同前缀保留。
    expect(extractProblemItems('看拼音写词语：站立；木头', true).prefix).toBe(
      '看拼音写词语：',
    );
    expect(extractProblemItems('看拼音写词语：站立；木头', true).items).toEqual([
      '站立',
      '木头',
    ]);
  });

  test('要求行的判定：第一行含分号、超长、空或只有一行时不剥离', () => {
    // 顿号不排除：「看一看、写一写」这类大题标题本身带顿号。
    expect(separateSectionRequirementLine('看一看、写一写\nxiǎo niǎo')).toEqual({
      requirement: '看一看、写一写',
      body: 'xiǎo niǎo',
    });
    expect(separateSectionRequirementLine('站立；木头\n组词')).toEqual({
      requirement: null,
      body: '站立；木头\n组词',
    });
    expect(
      separateSectionRequirementLine(`${'题'.repeat(121)}\n1+5=`),
    ).toEqual({ requirement: null, body: `${'题'.repeat(121)}\n1+5=` });
    expect(separateSectionRequirementLine('口算。\n')).toEqual({
      requirement: null,
      body: '口算。\n',
    });
    expect(separateSectionRequirementLine('口算。')).toEqual({
      requirement: null,
      body: '口算。',
    });
  });

  test('出卷把换行渲染成 <br>，两行都不丢', () => {
    expect(formatMultilineText('找规律填数\n(4) __，17，15，__')).toBe(
      '找规律填数<br>(4) __，17，15，__',
    );
  });
});

describe('历史题干清洗', () => {
  test('把「带编号大题要求：子题题干」改成去编号的换行两行', () => {
    expect(cleanLegacyStemText('1.口算。：1+5=')).toBe('口算。\n1+5=');
    expect(cleanLegacyStemText('3. 找规律填数：(4) __，17，15，__')).toBe(
      '找规律填数\n(4) __，17，15，__',
    );
    expect(cleanLegacyStemText('看拼音，写词语：xiǎo niǎo')).toBe(
      '看拼音，写词语\nxiǎo niǎo',
    );
    expect(cleanLegacyStemText('看一看、写一写：xiǎo niǎo')).toBe(
      '看一看、写一写\nxiǎo niǎo',
    );
  });

  test('清洗幂等：已经是两行、没有冒号或冒号后为空时不动', () => {
    const cleaned = cleanLegacyStemText('1.口算。：1+5=');
    expect(cleanLegacyStemText(cleaned)).toBe(cleaned);
    expect(cleanLegacyStemText('1+5=')).toBe('1+5=');
    expect(cleanLegacyStemText('口算。：')).toBe('口算。：');
    expect(cleanLegacyStemText('  ')).toBe('');
    expect(cleanLegacyStemText('看拼音写词语: xi')).toBe('看拼音写词语: xi');
    expect(cleanLegacyStemText(`${'题'.repeat(121)}：1+5=`)).toBe(
      `${'题'.repeat(121)}：1+5=`,
    );
    expect(cleanLegacyStemText('站立；木头：xiǎo niǎo')).toBe(
      '站立；木头：xiǎo niǎo',
    );
    // 原本就有换行的题干不被改写成三行。
    expect(cleanLegacyStemText('口算。\n1+5=：6')).toBe('口算。\n1+5=：6');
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
      '找规律填数\n(4) __，17，15，__，__，9，7，__',
      '第一单元\nxiǎo niǎo',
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
  test('pipeline 在后处理之后、转成候选之前补全，拆分时保留要求行', () => {
    const pipeline = readSource('src/feature/capture/capturePipeline.ts');
    expect(pipeline).toContain("from './sectionRequirement'");
    expect(pipeline).toContain(
      'attachSectionRequirements(results, summary.groupTitle)',
    );
    expect(pipeline).toContain('separateSectionRequirementLine(');
    expect(pipeline).toContain('`${requirement}\\n${item.stemText}`');
    expect(pipeline).toContain('.map(\n      createEditableCandidate,\n    )');
    expect(pipeline).toContain("stemText: candidate.stemText.trim()");
    expect(pipeline.indexOf('markSuspiciousBoundingBoxes(')).toBeLessThan(
      pipeline.indexOf('return buildCloudBatch('),
    );
  });

  test('校对页按剥离后的题干判断可否拆分', () => {
    expect(readSource('src/app/screens/CaptureReviewScreen.tsx')).toContain(
      'separateSectionRequirementLine(candidate.stemText).body',
    );
  });

  test('校对页、预览与文档写明题干已带大题要求', () => {
    expect(readSource('src/app/screens/CaptureReviewScreen.tsx')).toContain(
      '每道题的题干已补上所属大题的要求',
    );
    const preview = readSource('docs/ui-preview.html');
    expect(preview).toContain('找规律填数<br>(4)');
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
      "export const PROMPT_VERSION = '13'",
    );
  });
});
