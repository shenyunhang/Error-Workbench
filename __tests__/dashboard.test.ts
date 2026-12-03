import {
  DASHBOARD_DAY_COUNT,
  UNCLASSIFIED_KNOWLEDGE_POINT,
  buildDashboard,
  buildWeakPointStatisticsText,
  formatAccuracy,
  type DashboardAttemptRow,
} from '../src/feature/statistics/dashboard';

const NOW = new Date('2026-12-03T12:00:00').getTime();

function buildRow(
  overrides: Partial<DashboardAttemptRow> = {},
): DashboardAttemptRow {
  return {
    problemIdentifier: 'problem-1',
    isCorrect: true,
    answeredAt: NOW,
    knowledgePoints: ['方程'],
    difficulty: 2,
    ...overrides,
  };
}

describe('buildDashboard', () => {
  it('空数据返回稳定的零值结构', () => {
    const summary = buildDashboard([], NOW);
    expect(summary.totalAttempts).toBe(0);
    expect(summary.accuracy).toBe(0);
    expect(summary.byKnowledgePoint).toEqual([]);
    expect(summary.byDay).toHaveLength(DASHBOARD_DAY_COUNT);
    expect(summary.byDay.every(day => day.totalAttempts === 0)).toBe(true);
  });

  it('按知识点、难度、日期三个维度聚合正确率', () => {
    const rows = [
      buildRow(),
      buildRow({ problemIdentifier: 'problem-2', isCorrect: false }),
      buildRow({
        problemIdentifier: 'problem-3',
        isCorrect: true,
        knowledgePoints: ['几何'],
        difficulty: 4,
        answeredAt: NOW - 24 * 60 * 60 * 1000,
      }),
    ];
    const summary = buildDashboard(rows, NOW);
    expect(summary.totalAttempts).toBe(3);
    expect(summary.correctAttempts).toBe(2);
    expect(summary.accuracy).toBeCloseTo(2 / 3);
    expect(summary.distinctProblemCount).toBe(3);

    const equation = summary.byKnowledgePoint.find(
      bucket => bucket.label === '方程',
    );
    expect(equation?.totalAttempts).toBe(2);
    expect(equation?.accuracy).toBe(0.5);
    expect(summary.byDifficulty.map(bucket => bucket.label)).toEqual([
      '难度 2',
      '难度 4',
    ]);

    const today = summary.byDay[summary.byDay.length - 1];
    const yesterday = summary.byDay[summary.byDay.length - 2];
    expect(today.totalAttempts).toBe(2);
    expect(yesterday.totalAttempts).toBe(1);
  });

  it('一道题有多个知识点时每个知识点各记一次', () => {
    const summary = buildDashboard(
      [buildRow({ knowledgePoints: ['方程', '代数'] })],
      NOW,
    );
    expect(summary.totalAttempts).toBe(1);
    expect(summary.byKnowledgePoint).toHaveLength(2);
    expect(summary.byKnowledgePoint.every(bucket => bucket.accuracy === 1)).toBe(
      true,
    );
  });

  it('未标注知识点单独归类', () => {
    const summary = buildDashboard(
      [buildRow({ knowledgePoints: [] })],
      NOW,
    );
    expect(summary.byKnowledgePoint[0].label).toBe(
      UNCLASSIFIED_KNOWLEDGE_POINT,
    );
  });

  it('超出时间窗口的作答不进入按日统计，但计入总体', () => {
    const summary = buildDashboard(
      [buildRow({ answeredAt: NOW - 40 * 24 * 60 * 60 * 1000 })],
      NOW,
    );
    expect(summary.totalAttempts).toBe(1);
    expect(summary.byDay.every(day => day.totalAttempts === 0)).toBe(true);
  });
});

describe('buildWeakPointStatisticsText', () => {
  it('按正确率从低到高列出知识点，且不含题目原文', () => {
    const summary = buildDashboard(
      [
        buildRow({ knowledgePoints: ['方程'], isCorrect: false }),
        buildRow({ knowledgePoints: ['几何'], isCorrect: true }),
      ],
      NOW,
    );
    const text = buildWeakPointStatisticsText(summary);
    expect(text).toContain('累计作答 2 次');
    expect(text.indexOf('方程')).toBeLessThan(text.indexOf('几何'));
    expect(text).toContain('按难度');
    expect(text).not.toContain('求 x');
  });
});

describe('按学科与学生分组', () => {
  it('复习记录同时计入学科与学生，缺省标签落到未分类 / 未分配', () => {
    const summary = buildDashboard(
      [
        buildRow({
          problemIdentifier: 'problem-1',
          subjectLabel: '数学',
          studentLabel: '小明',
          isCorrect: true,
        }),
        buildRow({
          problemIdentifier: 'problem-2',
          subjectLabel: '数学',
          studentLabel: '小红',
          isCorrect: false,
        }),
        buildRow({ problemIdentifier: 'problem-3' }),
      ],
      NOW,
    );
    expect(summary.bySubject).toEqual([
      { label: '数学', totalAttempts: 2, correctAttempts: 1, accuracy: 0.5 },
      {
        label: '未分类学科',
        totalAttempts: 1,
        correctAttempts: 1,
        accuracy: 1,
      },
    ]);
    expect(summary.byStudent.map(bucket => bucket.label).sort()).toEqual([
      '小明',
      '小红',
      '未分配学生',
    ]);
    expect(summary.totalAttempts).toBe(3);
    expect(summary.distinctProblemCount).toBe(3);
  });

  it('薄弱点摘要包含按学科与按学生两段', () => {
    const summary = buildDashboard(
      [
        buildRow({ subjectLabel: '物理', studentLabel: '小明' }),
      ],
      NOW,
    );
    const text = buildWeakPointStatisticsText(summary);
    expect(text).toContain('按学科（正确率从低到高）：');
    expect(text).toContain('- 物理：1/1');
    expect(text).toContain('按学生：');
    expect(text).toContain('- 小明：1/1');
  });
});

describe('formatAccuracy', () => {
  it('按百分比四舍五入', () => {
    expect(formatAccuracy(0)).toBe('0%');
    expect(formatAccuracy(0.6666)).toBe('67%');
    expect(formatAccuracy(1)).toBe('100%');
  });
});
