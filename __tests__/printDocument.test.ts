import {
  AUTOMATIC_FIGURE_MAXIMUM_LIMITS_MM,
  AUTOMATIC_FIGURE_MINIMUM_LIMITS_MM,
  DEFAULT_PRINT_OPTIONS,
  FIGURE_SIZE_LIMITS_MM,
  MAXIMUM_PRINT_PROBLEM_COUNT,
  buildPrintDocument,
  computeAutomaticFigureLimitsMm,
  computeCropStyle,
  computeFigureWidthMm,
  countFigureSizingCharacters,
  resolveFigureLimits,
  resolveFigureSize,
  renderImageHtml,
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

  it('题图默认自动档，固定档最大宽高按题界比例取更紧的一条', () => {
    expect(DEFAULT_PRINT_OPTIONS.figureSize).toBe('auto');
    expect(resolveFigureSize('medium')).toBe('medium');
    expect(resolveFigureSize('auto')).toBe('auto');
    expect(resolveFigureSize(undefined)).toBe('auto');
    // 正方形题界：受高度上限约束，宽度不会超过 maxHeight × ratio。
    expect(computeFigureWidthMm(1, 'small')).toBe(30);
    expect(computeFigureWidthMm(1, 'medium')).toBe(46);
    expect(computeFigureWidthMm(1, 'large')).toBe(70);
    // 宽扁题界：受宽度上限约束。
    expect(computeFigureWidthMm(2, 'small')).toBe(55);
    expect(computeFigureWidthMm(2, 'large')).toBe(120);
    // 竖高题界：高度仍不超上限，且不会被拉伸。
    for (const key of ['small', 'medium', 'large'] as const) {
      const ratio = 0.4;
      const width = computeFigureWidthMm(ratio, key);
      const limits = FIGURE_SIZE_LIMITS_MM[key];
      expect(width).toBeLessThanOrEqual(limits.maxWidth);
      expect(width / ratio).toBeLessThanOrEqual(limits.maxHeight + 1e-9);
    }
    expect(computeFigureWidthMm(0, 'small')).toBe(30);
  });

  it('生成的题图带 mm 尺寸，不再铺满 A4 页宽', () => {
    const html = buildPrintDocument([makeProblem()], makeOptions());
    expect(html).not.toContain('max-width: 170mm');
    // 题干与答案共 9 字，短文本自动档给到中档上限，正方形题界受高度约束。
    expect(html).toContain('width:46mm;aspect-ratio:1');
    expect(html).toContain('width:200%;height:400%');
    const large = buildPrintDocument(
      [makeProblem()],
      makeOptions({ figureSize: 'large' }),
    );
    expect(large).toContain('width:70mm;aspect-ratio:1');
  });

  it('无题界整图按档位等比缩小', () => {
    const image = {
      relativePath: 'attachments/whole.jpg',
      boundingBox: null,
      naturalSize: null,
    };
    expect(renderImageHtml(image, 'small')).toContain(
      'max-width:55mm;max-height:30mm',
    );
    expect(renderImageHtml(image, 'large')).toContain(
      'max-width:120mm;max-height:70mm',
    );
  });

  it('自动档只按题干与答案的非空白字符数统计', () => {
    expect(
      countFigureSizingCharacters({
        stemText: '计算 12 + 39',
        stemLatex: '  a+b \n',
        answer: '51',
      }),
    ).toBe(12);
    expect(
      countFigureSizingCharacters({
        stemText: '',
        stemLatex: '',
        answer: '',
      }),
    ).toBe(0);
  });

  it('自动档文字越多图越小，锁在中档上限与最小预算之间', () => {
    const shortText = computeAutomaticFigureLimitsMm({
      stemText: 'dà xiǎo',
      stemLatex: '',
      answer: '',
    });
    expect(shortText).toEqual(AUTOMATIC_FIGURE_MAXIMUM_LIMITS_MM);
    expect(AUTOMATIC_FIGURE_MAXIMUM_LIMITS_MM).toEqual(FIGURE_SIZE_LIMITS_MM.medium);
    const longText = computeAutomaticFigureLimitsMm({
      stemText: '一'.repeat(200),
      stemLatex: '',
      answer: '',
    });
    expect(longText).toEqual(AUTOMATIC_FIGURE_MINIMUM_LIMITS_MM);
    const middle = computeAutomaticFigureLimitsMm({
      stemText: '一'.repeat(86),
      stemLatex: '',
      answer: '',
    });
    expect(middle.maxWidth).toBeLessThan(shortText.maxWidth);
    expect(middle.maxHeight).toBeLessThan(shortText.maxHeight);
    expect(middle.maxWidth).toBeGreaterThan(longText.maxWidth);
    expect(middle.maxHeight).toBeGreaterThan(longText.maxHeight);
  });

  it('逐题算预算并保持题界比例，原图与空白题图一视同仁', () => {
    const shortProblem = makeProblem({ stemText: '短', answer: '' });
    const longProblem = makeProblem({
      identifier: 'p2',
      stemText: '一'.repeat(200),
      answer: '',
    });
    const html = buildPrintDocument(
      [shortProblem, longProblem],
      makeOptions({ includeAnswers: false }),
    );
    expect(html).toContain('width:46mm;aspect-ratio:1');
    expect(html).toContain('width:22mm;aspect-ratio:1');
    // 同一比例下仍是等比缩放，百分比定位不受档位影响。
    expect(html).toContain('width:200%;height:400%');
    expect(resolveFigureLimits('auto')).toEqual(AUTOMATIC_FIGURE_MAXIMUM_LIMITS_MM);
    expect(resolveFigureLimits('auto', longProblem)).toEqual(
      AUTOMATIC_FIGURE_MINIMUM_LIMITS_MM,
    );
    expect(resolveFigureLimits({ maxWidth: 61, maxHeight: 33 })).toEqual({
      maxWidth: 61,
      maxHeight: 33,
    });
    const clean = {
      relativePath: 'clean.png',
      boundingBox: { x: 0.1, y: 0.2, width: 0.5, height: 0.25 },
      naturalSize: { width: 1000, height: 2000 },
    };
    const cleanHtml = buildPrintDocument(
      [makeProblem({ cleanImage: clean })],
      makeOptions({ includeAnswers: false }),
    );
    expect(cleanHtml).toContain('src="clean.png"');
    expect(cleanHtml).toContain('width:46mm;aspect-ratio:1');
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
