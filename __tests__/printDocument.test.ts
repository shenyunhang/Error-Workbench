import {
  DEFAULT_PRINT_OPTIONS,
  MAXIMUM_PRINT_PROBLEM_COUNT,
  buildPrintDocument,
  computeCropStyle,
  encodeRelativePath,
  escapeHtml,
  formatMultilineText,
  selectPrintImage,
  type PrintOptions,
  type PrintProblem,
} from '../src/feature/print/printDocument';

const GENERATED_AT = new Date(2026, 2, 8, 9, 0).getTime();

function makeProblem(overrides: Partial<PrintProblem> = {}): PrintProblem {
  return {
    identifier: 'p1',
    stemText: '计算 12 + 39',
    stemLatex: '',
    answer: '51',
    analysis: '个位满十进一',
    errorCause: '计算失误：进位漏加',
    errorCauseCategory: 'calculation',
    knowledgePoints: ['两位数加法'],
    masteryLevel: 2,
    subjectName: '数学',
    originalImage: {
      relativePath: 'attachments/a b.jpg',
      boundingBox: { x: 0.1, y: 0.2, width: 0.5, height: 0.25 },
      naturalSize: { width: 1000, height: 2000 },
    },
    cleanImage: null,
    ...overrides,
  };
}

function makeOptions(overrides: Partial<PrintOptions> = {}): PrintOptions {
  return { ...DEFAULT_PRINT_OPTIONS, generatedAt: GENERATED_AT, ...overrides };
}

describe('组卷打印 HTML', () => {
  it('转义 HTML 特殊字符，换行保留为 <br>', () => {
    expect(escapeHtml(`<b>"a"&'b'</b>`)).toBe(
      '&lt;b&gt;&quot;a&quot;&amp;&#39;b&#39;&lt;/b&gt;',
    );
    expect(formatMultilineText(' 第一行\n第二行 ')).toBe('第一行<br>第二行');
  });

  it('附件路径逐段编码，不吞掉目录分隔符', () => {
    expect(encodeRelativePath('attachments/a b#1.jpg')).toBe(
      'attachments/a%20b%231.jpg',
    );
    expect(encodeRelativePath('/x//y.png')).toBe('x/y.png');
  });

  it('题界裁切按像素宽高比和百分比偏移计算', () => {
    const crop = computeCropStyle(makeProblem().originalImage!);
    expect(crop).not.toBeNull();
    // 题界 500×500 像素 → 宽高比 1。
    expect(crop!.aspectRatio).toBeCloseTo(1);
    expect(crop!.widthPercent).toBeCloseTo(200);
    expect(crop!.heightPercent).toBeCloseTo(400);
    expect(crop!.leftPercent).toBeCloseTo(-20);
    expect(crop!.topPercent).toBeCloseTo(-80);
  });

  it('题界近似整图或原图尺寸未知时不裁切', () => {
    expect(
      computeCropStyle({
        relativePath: 'x.jpg',
        boundingBox: { x: 0, y: 0, width: 0.99, height: 1 },
        naturalSize: { width: 10, height: 10 },
      }),
    ).toBeNull();
    expect(
      computeCropStyle({
        relativePath: 'x.jpg',
        boundingBox: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
        naturalSize: null,
      }),
    ).toBeNull();
  });

  it('练习卷优先用去手写题图，错题本保留原图', () => {
    const clean = {
      relativePath: 'clean.png',
      boundingBox: null,
      naturalSize: null,
    };
    const problem = makeProblem({ cleanImage: clean });
    expect(
      selectPrintImage(problem, {
        template: 'practice',
        preferCleanImage: true,
      }),
    ).toBe(clean);
    expect(
      selectPrintImage(problem, {
        template: 'practice',
        preferCleanImage: false,
      }),
    ).toBe(problem.originalImage);
    expect(
      selectPrintImage(problem, {
        template: 'notebook',
        preferCleanImage: true,
      }),
    ).toBe(problem.originalImage);
  });

  it('练习卷正文不含答案，答案页另起一页', () => {
    const html = buildPrintDocument([makeProblem()], makeOptions());
    const [body, appendix] = html.split('<section class="appendix">');
    expect(body).toContain('计算 12 + 39');
    expect(body).not.toContain('个位满十进一');
    expect(body).toContain('姓名');
    expect(body).toContain('2026-03-08');
    expect(appendix).toContain('51');
    expect(appendix).toContain('个位满十进一');
  });

  it('练习卷关闭答案页时不输出附页', () => {
    const html = buildPrintDocument(
      [makeProblem()],
      makeOptions({ includeAnswers: false }),
    );
    expect(html).not.toContain('class="appendix"');
  });

  it('错题本带错因分类、知识点和掌握度', () => {
    const html = buildPrintDocument(
      [makeProblem()],
      makeOptions({ template: 'notebook' }),
    );
    expect(html).toContain('计算失误');
    expect(html).toContain('# 两位数加法');
    expect(html).toContain('●●○○○');
  });

  it('关闭附原图时不输出 img', () => {
    const html = buildPrintDocument(
      [makeProblem()],
      makeOptions({ includeImages: false }),
    );
    expect(html).not.toContain('<img');
  });

  it('用户文本里的标签被转义，不会注入页面', () => {
    const html = buildPrintDocument(
      [makeProblem({ stemText: '<script>alert(1)</script>' })],
      makeOptions({ title: '<i>卷</i>' }),
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;i&gt;卷&lt;/i&gt;');
  });

  it(`单次最多排 ${MAXIMUM_PRINT_PROBLEM_COUNT} 题`, () => {
    const problems = Array.from(
      { length: MAXIMUM_PRINT_PROBLEM_COUNT + 5 },
      (_, index) => makeProblem({ identifier: `p${index}` }),
    );
    const html = buildPrintDocument(
      problems,
      makeOptions({ includeAnswers: false }),
    );
    expect(html.split('<section class="problem">').length - 1).toBe(
      MAXIMUM_PRINT_PROBLEM_COUNT,
    );
  });
});
