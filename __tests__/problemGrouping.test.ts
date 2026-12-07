/* 错题库分组纯逻辑层：按时间、按题型、组默认折叠、搜索命中组自动展开。 */
import {
  PROBLEM_GROUPING_LABELS,
  PROBLEM_GROUPING_MODES,
  buildLibraryRows,
  buildProblemGroups,
  describeDateGroupTitle,
  findMatchingGroupKeys,
  normalizeGroupingMode,
  problemMatchesQuery,
  resolveExpandedGroupKeys,
  toDateGroupKey,
  toggleGroupKey,
  type GroupableProblem,
} from '../src/feature/library/problemGrouping';

const NOW = new Date(2026, 11, 7, 20, 0, 0).getTime();
const TODAY = new Date(2026, 11, 7, 9, 0, 0).getTime();
const YESTERDAY = new Date(2026, 11, 6, 18, 0, 0).getTime();
const LAST_WEEK = new Date(2026, 10, 30, 8, 0, 0).getTime();

function problem(
  id: string,
  overrides: Partial<GroupableProblem> = {},
): GroupableProblem {
  return {
    id,
    updated_at: TODAY,
    question_type: null,
    stem_text: `题干 ${id}`,
    answer: '',
    analysis: '',
    ...overrides,
  };
}

const SAMPLE: GroupableProblem[] = [
  problem('a', { question_type: 'choice', stem_text: '苹果有几个' }),
  problem('b', {
    updated_at: YESTERDAY,
    question_type: 'fill-blank',
    answer: '答案里含苹果',
  }),
  problem('c', {
    updated_at: LAST_WEEK,
    question_type: null,
    analysis: '解析里含苹果',
  }),
  problem('d', { question_type: 'choice' }),
];

describe('分组模式与日期口径', () => {
  test('三种模式都有中文标签，未知值回退到不分组', () => {
    expect(PROBLEM_GROUPING_MODES).toEqual(['none', 'date', 'question-type']);
    expect(PROBLEM_GROUPING_LABELS.date).toBe('按时间');
    expect(PROBLEM_GROUPING_LABELS['question-type']).toBe('按题型');
    expect(normalizeGroupingMode('date')).toBe('date');
    expect(normalizeGroupingMode('question-type')).toBe('question-type');
    expect(normalizeGroupingMode('unknown')).toBe('none');
    expect(normalizeGroupingMode(undefined)).toBe('none');
  });

  test('本地日历日不按 UTC 偏移算', () => {
    expect(toDateGroupKey(TODAY)).toBe('2026-12-07');
    expect(toDateGroupKey(YESTERDAY)).toBe('2026-12-06');
    expect(toDateGroupKey(0)).toBe('unknown');
    expect(toDateGroupKey(null)).toBe('unknown');
    expect(toDateGroupKey(Number.NaN)).toBe('unknown');
  });

  test('组标题用今天 / 昨天 / 具体日期', () => {
    expect(describeDateGroupTitle('2026-12-07', NOW)).toBe('今天');
    expect(describeDateGroupTitle('2026-12-06', NOW)).toBe('昨天');
    expect(describeDateGroupTitle('2026-11-30', NOW)).toBe('2026/11/30');
    expect(describeDateGroupTitle('unknown', NOW)).toBe('未知时间');
  });
});

describe('按时间与按题型分组', () => {
  test('不分组时只有一个隐含组，题目顺序与传入一致', () => {
    const groups = buildProblemGroups(SAMPLE, 'none', NOW);
    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe('all');
    expect(groups[0].count).toBe(4);
    expect(groups[0].problems.map(item => item.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  test('按时间分组：日期倒序，未知时间最后，组标题与数量正确', () => {
    const groups = buildProblemGroups(
      [...SAMPLE, problem('e', { updated_at: undefined })],
      'date',
      NOW,
    );
    expect(groups.map(group => [group.title, group.count])).toEqual([
      ['今天', 2],
      ['昨天', 1],
      ['2026/11/30', 1],
      ['未知时间', 1],
    ]);
    expect(groups[0].problems.map(item => item.id)).toEqual(['a', 'd']);
    expect(groups.map(group => group.key)).toEqual([
      'date:2026-12-07',
      'date:2026-12-06',
      'date:2026-11-30',
      'date:unknown',
    ]);
    expect(groups.reduce((sum, group) => sum + group.count, 0)).toBe(5);
  });

  test('按题型分组：固定枚举顺序，未标注与未知值都进最后一组', () => {
    const groups = buildProblemGroups(
      [...SAMPLE, problem('e', { question_type: '论述题' })],
      'question-type',
      NOW,
    );
    expect(groups.map(group => [group.title, group.count])).toEqual([
      ['选择题', 2],
      ['填空题', 1],
      ['未标注题型', 2],
    ]);
    expect(groups[0].key).toBe('type:choice');
    expect(groups[2].key).toBe('type:unlabeled');
    expect(groups[0].problems.map(item => item.id)).toEqual(['a', 'd']);
    expect(groups.reduce((sum, group) => sum + group.count, 0)).toBe(5);
  });

  test('组内顺序保持数据库返回的顺序，不二次排序', () => {
    const groups = buildProblemGroups(SAMPLE, 'date', NOW);
    expect(groups[0].problems.map(item => item.id)).toEqual(['a', 'd']);
  });
});

describe('搜索命中的组自动展开', () => {
  const groups = buildProblemGroups(SAMPLE, 'question-type', NOW);

  test('搜索口径与 SQL 一致：题干、答案或解析', () => {
    expect(problemMatchesQuery(SAMPLE[0], '苹果')).toBe(true);
    expect(problemMatchesQuery(SAMPLE[1], '苹果')).toBe(true);
    expect(problemMatchesQuery(SAMPLE[2], '苹果')).toBe(true);
    expect(problemMatchesQuery(SAMPLE[0], '香蕉')).toBe(false);
    expect(problemMatchesQuery(SAMPLE[0], ' ')).toBe(true);
    expect(findMatchingGroupKeys(groups, '苹果')).toEqual([
      'type:choice',
      'type:fill-blank',
      'type:unlabeled',
    ]);
  });

  test('搜索时命中组自动展开，未命中的组不动', () => {
    const dateGroups = buildProblemGroups(SAMPLE, 'date', NOW);
    expect(resolveExpandedGroupKeys(dateGroups, [], '解析里含苹果')).toEqual([
      'date:2026-11-30',
    ]);
    expect(
      resolveExpandedGroupKeys(dateGroups, ['date:2026-12-07'], '苹果'),
    ).toEqual([
      'date:2026-12-07',
      'date:2026-12-06',
      'date:2026-11-30',
    ]);
  });

  test('搜索期间手动收起的组不再被自动展开，清空搜索后回到原状态', () => {
    const expanded = ['type:choice'];
    expect(resolveExpandedGroupKeys(groups, expanded, '苹果', ['type:choice'])).toEqual([
      'type:fill-blank',
      'type:unlabeled',
    ]);
    expect(resolveExpandedGroupKeys(groups, expanded, '', ['type:choice'])).toEqual([
      'type:choice',
    ]);
  });

  test('组消失时清掉无效展开标识', () => {
    expect(
      resolveExpandedGroupKeys(groups, ['type:choice', 'type:old-group'], ''),
    ).toEqual(['type:choice']);
  });

  test('切换组只影响自己的展开状态', () => {
    expect(toggleGroupKey([], 'type:choice')).toEqual(['type:choice']);
    expect(toggleGroupKey(['type:choice', 'type:fill-blank'], 'type:choice')).toEqual([
      'type:fill-blank',
    ]);
  });
});

describe('拍平成虚拟列表的行', () => {
  test('不分组时题目全平铺', () => {
    const rows = buildLibraryRows(buildProblemGroups(SAMPLE, 'none', NOW), 'none', []);
    expect(rows.map(row => row.key)).toEqual(['a', 'b', 'c', 'd']);
    expect(rows.every(row => row.kind === 'problem')).toBe(true);
  });

  test('分组时组默认折叠，只渲染组标题行', () => {
    const groups = buildProblemGroups(SAMPLE, 'question-type', NOW);
    const rows = buildLibraryRows(groups, 'question-type', []);
    expect(rows).toHaveLength(3);
    expect(rows.every(row => row.kind === 'group')).toBe(true);
    expect(rows.map(row => (row.kind === 'group' ? row.isExpanded : null))).toEqual([
      false,
      false,
      false,
    ]);
  });

  test('展开的组在组标题后跟上自己的题目', () => {
    const groups = buildProblemGroups(SAMPLE, 'question-type', NOW);
    const rows = buildLibraryRows(groups, 'question-type', ['type:choice']);
    expect(rows.map(row => `${row.kind}:${row.key}`)).toEqual([
      'group:type:choice',
      'problem:a',
      'problem:d',
      'group:type:fill-blank',
      'group:type:unlabeled',
    ]);
  });

  test('折叠只裁剪展示行，题目总数不变', () => {
    const groups = buildProblemGroups(SAMPLE, 'date', NOW);
    const collapsed = buildLibraryRows(groups, 'date', []);
    const expanded = buildLibraryRows(
      groups,
      'date',
      resolveExpandedGroupKeys(groups, [], '苹果'),
    );
    expect(collapsed.filter(row => row.kind === 'problem')).toHaveLength(0);
    expect(expanded.filter(row => row.kind === 'problem')).toHaveLength(4);
    expect(groups.reduce((sum, group) => sum + group.problems.length, 0)).toBe(4);
  });
});
