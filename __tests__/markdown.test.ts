import {
  buildMarkdownDocument,
  type MarkdownProblem,
} from '../src/feature/export/markdown';

function buildProblem(
  overrides: Partial<MarkdownProblem> = {},
): MarkdownProblem {
  return {
    identifier: 'problem-1',
    stemText: '求 $x$ 的值',
    stemLatex: 'x + 1 = 2',
    answer: 'x = 1',
    analysis: '移项即可',
    errorCause: '符号写反',
    stepByStepSolution: '第一步：移项',
    knowledgePoints: ['方程'],
    difficulty: 2,
    masteryLevel: 3,
    source: 'camera',
    attachments: [
      {
        relativePath: 'ab/sha256.jpg',
        mimeType: 'image/jpeg',
        boundingBox: null,
      },
    ],
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe('buildMarkdownDocument', () => {
  it('按知识点分组，包含 LaTeX、答案与原图引用', () => {
    const markdown = buildMarkdownDocument([buildProblem()], {
      exportedAt: 1_700_000_000_000,
    });
    expect(markdown).toContain('# 错题集');
    expect(markdown).toContain('## 方程');
    expect(markdown).toContain('### 第 1 题');
    expect(markdown).toContain('```latex\nx + 1 = 2\n```');
    expect(markdown).toContain('**答案**');
    expect(markdown).toContain(
      '![原图 ab_sha256.jpg](attachments/ab/sha256.jpg)',
    );
    expect(markdown).toContain('`problem-1`');
  });

  it('按难度分组时同组题目连续编号', () => {
    const markdown = buildMarkdownDocument(
      [buildProblem(), buildProblem({ identifier: 'problem-2' })],
      { grouping: 'difficulty', exportedAt: 1 },
    );
    expect(markdown).toContain('## 难度 2');
    expect(markdown).toContain('### 第 1 题');
    expect(markdown).toContain('### 第 2 题');
  });

  it('不分组时不生成二级标题', () => {
    const markdown = buildMarkdownDocument([buildProblem()], {
      grouping: 'none',
      exportedAt: 1,
    });
    expect(markdown).not.toMatch(/^## /m);
    expect(markdown).toContain('### 第 1 题');
  });

  it('可以关闭图片与答案', () => {
    const markdown = buildMarkdownDocument([buildProblem()], {
      includeImages: false,
      includeAnswers: false,
      exportedAt: 1,
    });
    expect(markdown).not.toContain('![');
    expect(markdown).not.toContain('**答案**');
    expect(markdown).toContain('求 $x$ 的值');
  });

  it('空题库给出可读说明', () => {
    const markdown = buildMarkdownDocument([], { exportedAt: 1 });
    expect(markdown).toContain('本机暂无可导出的错题');
  });

  it('按学科 / 学生分组，并在题面列出归属', () => {
    const problems = [
      buildProblem({
        subjectName: '数学',
        studentName: '小明',
      }),
      buildProblem({
        identifier: 'problem-2',
        subjectName: '语文',
        studentName: null,
      }),
    ];
    const bySubject = buildMarkdownDocument(problems, {
      grouping: 'subject',
      exportedAt: 1,
    });
    expect(bySubject).toContain('## 数学');
    expect(bySubject).toContain('## 语文');
    expect(bySubject).toContain('- 学科：数学');
    expect(bySubject).toContain('- 学生：小明');
    expect(bySubject).toContain('- 学生：未分配');

    const byStudent = buildMarkdownDocument(problems, {
      grouping: 'student',
      exportedAt: 1,
    });
    expect(byStudent).toContain('## 小明');
    expect(byStudent).toContain('## 未分配学生');
  });

  it('未带归属字段的旧调用方显示未分类 / 未分配', () => {
    const markdown = buildMarkdownDocument([buildProblem()], {
      exportedAt: 1,
    });
    expect(markdown).toContain('- 学科：未分类');
    expect(markdown).toContain('- 学生：未分配');
  });

  it('标题中的换行不会破坏 Markdown 结构', () => {
    const markdown = buildMarkdownDocument([], {
      title: '错题\n# 注入',
      exportedAt: 1,
    });
    expect(markdown.startsWith('# 错题 # 注入\n')).toBe(true);
  });
});
