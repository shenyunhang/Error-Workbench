/// <reference types="node" />
/* 组卷按时间筛选、复用错题库筛选与分组：共享纯逻辑层回归 + 两屏静态接线。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_PROBLEM_LIST_CONTROLS,
  ERROR_CAUSE_FILTER_CHOICES,
  LIBRARY_FILTER_CHOICES,
  PROBLEM_SORT_CHOICES,
  PROBLEM_TIME_RANGES,
  PROBLEM_TIME_RANGE_LABELS,
  buildComposerGroups,
  countErrorCauseFilterValues,
  describeTimeRangeBoundary,
  filterComposerProblems,
  matchesTimeRange,
  normalizeProblemTimeRange,
  resolveTimeRangeStart,
  sortComposerProblems,
  toGroupableProblem,
  type ComposerProblemFields,
  type ProblemListControls,
} from '../src/feature/library/problemListControls';
import {
  ERROR_CAUSE_CATEGORIES,
  UNCATEGORIZED_ERROR_CAUSE_LABEL,
} from '../src/feature/error_cause/errorCauseCategory';
import {
  buildLibraryRows,
  buildProblemGroups,
  toDateGroupKey,
} from '../src/feature/library/problemGrouping';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const composerSource = readSource('src/app/screens/PrintComposerScreen.tsx');
const librarySource = readSource('src/app/screens/LibraryScreen.tsx');
const controlsSource = readSource('src/feature/library/problemListControls.ts');
const repositorySource = readSource('src/data/database/repository.ts');
const navigationSource = readSource('src/app/navigationStack.ts');
const readmeSource = readSource('README.md');
const designSource = readSource('docs/architecture-design.md');
const previewSource = readSource('docs/ui-preview.html');

const NOW = new Date(2026, 11, 7, 20, 0, 0).getTime();
const TODAY = new Date(2026, 11, 7, 9, 0, 0).getTime();
const YESTERDAY = new Date(2026, 11, 6, 18, 0, 0).getTime();
const LAST_MONTH = new Date(2026, 10, 30, 8, 0, 0).getTime();
const OLD = new Date(2026, 9, 1, 8, 0, 0).getTime();

function detail(
  identifier: string,
  overrides: Partial<ComposerProblemFields> = {},
): ComposerProblemFields {
  return {
    identifier,
    stemText: `题干 ${identifier}`,
    answer: '',
    analysis: '',
    updatedAt: TODAY,
    dueAt: null,
    masteryLevel: 2,
    errorCauseCategory: null,
    questionType: null,
    ...overrides,
  };
}

const SAMPLE: ComposerProblemFields[] = [
  detail('p1', {
    stemText: '苹果有几个',
    questionType: 'choice',
    errorCauseCategory: 'concept',
    masteryLevel: 0,
    dueAt: YESTERDAY,
  }),
  detail('p2', {
    updatedAt: YESTERDAY,
    answer: 'apple 三个',
    questionType: 'calculation',
    masteryLevel: 5,
  }),
  detail('p3', {
    updatedAt: LAST_MONTH,
    analysis: '解析里写着急需复习',
    errorCauseCategory: 'careless',
  }),
  detail('p4', {
    updatedAt: OLD,
    questionType: 'choice',
    errorCauseCategory: 'concept',
    masteryLevel: 0,
    dueAt: TODAY,
  }),
];

function controls(
  overrides: Partial<ProblemListControls> = {},
): ProblemListControls {
  return { ...DEFAULT_PROBLEM_LIST_CONTROLS, ...overrides };
}

describe('时间范围按本地日历日换算', () => {
  test('chip 选项与文案一一对应，未知值回落到全部时间', () => {
    expect(PROBLEM_TIME_RANGES).toEqual(['all', 'today', '7days', '30days']);
    for (const range of PROBLEM_TIME_RANGES) {
      expect(PROBLEM_TIME_RANGE_LABELS[range]).toBeTruthy();
    }
    expect(normalizeProblemTimeRange('7days')).toBe('7days');
    expect(normalizeProblemTimeRange('unknown')).toBe('all');
    expect(normalizeProblemTimeRange(null)).toBe('all');
    expect(DEFAULT_PROBLEM_LIST_CONTROLS.timeRange).toBe('all');
  });

  test('今天 / 近 7 天 / 近 30 天从本地 0 点起算，含今天', () => {
    expect(resolveTimeRangeStart('all', NOW)).toBeNull();
    expect(resolveTimeRangeStart('today', NOW)).toBe(
      new Date(2026, 11, 7, 0, 0, 0).getTime(),
    );
    expect(resolveTimeRangeStart('7days', NOW)).toBe(
      new Date(2026, 11, 1, 0, 0, 0).getTime(),
    );
    expect(resolveTimeRangeStart('30days', NOW)).toBe(
      new Date(2026, 10, 8, 0, 0, 0).getTime(),
    );
    expect(describeTimeRangeBoundary('7days', NOW)).toBe(
      toDateGroupKey(new Date(2026, 11, 1, 0, 0, 0).getTime()),
    );
    expect(describeTimeRangeBoundary('all', NOW)).toBeNull();
  });

  test('边界值命中，早一毫秒不命中，无效时间戳不命中', () => {
    const start = resolveTimeRangeStart('7days', NOW) as number;
    expect(matchesTimeRange(start, '7days', NOW)).toBe(true);
    expect(matchesTimeRange(start - 1, '7days', NOW)).toBe(false);
    expect(matchesTimeRange(null, '7days', NOW)).toBe(false);
    expect(matchesTimeRange(Number.NaN, '7days', NOW)).toBe(false);
    expect(matchesTimeRange(null, 'all', NOW)).toBe(true);
    expect(matchesTimeRange(TODAY, 'today', NOW)).toBe(true);
    expect(matchesTimeRange(YESTERDAY, 'today', NOW)).toBe(false);
  });
});

describe('组卷页本地筛选与错题库 SQL 同口径', () => {
  test('默认全部，按最近更新倒序', () => {
    expect(filterComposerProblems(SAMPLE, controls(), NOW).map(p => p.identifier))
      .toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(filterComposerProblems([], controls(), NOW)).toEqual([]);
  });

  test('关键词匹配题干、答案、解析且忽略大小写', () => {
    expect(filterComposerProblems(SAMPLE, controls({ query: '苹果' }), NOW)
      .map(p => p.identifier)).toEqual(['p1']);
    expect(filterComposerProblems(SAMPLE, controls({ query: 'APPLE' }), NOW)
      .map(p => p.identifier)).toEqual(['p2']);
    expect(filterComposerProblems(SAMPLE, controls({ query: '急需复习' }), NOW)
      .map(p => p.identifier)).toEqual(['p3']);
    expect(filterComposerProblems(SAMPLE, controls({ query: '没有的内容' }), NOW))
      .toEqual([]);
  });

  test('待复习 / 待巩固 / 已掌握三类筛选', () => {
    expect(filterComposerProblems(SAMPLE, controls({ filter: 'due' }), NOW)
      .map(p => p.identifier)).toEqual(['p1', 'p4']);
    expect(filterComposerProblems(SAMPLE, controls({ filter: 'weak' }), NOW)
      .map(p => p.identifier)).toEqual(['p1', 'p4']);
    expect(filterComposerProblems(SAMPLE, controls({ filter: 'mastered' }), NOW)
      .map(p => p.identifier)).toEqual(['p2']);
  });

  test('错因分类与未归类', () => {
    expect(filterComposerProblems(SAMPLE, controls({ errorCauseFilter: 'concept' }), NOW)
      .map(p => p.identifier)).toEqual(['p1', 'p4']);
    expect(filterComposerProblems(SAMPLE, controls({ errorCauseFilter: 'uncategorized' }), NOW)
      .map(p => p.identifier)).toEqual(['p2']);
  });

  test('时间范围与其余条件叠加，筛掉的不留在结果里', () => {
    expect(filterComposerProblems(SAMPLE, controls({ timeRange: 'today' }), NOW)
      .map(p => p.identifier)).toEqual(['p1']);
    expect(filterComposerProblems(SAMPLE, controls({ timeRange: '7days' }), NOW)
      .map(p => p.identifier)).toEqual(['p1', 'p2']);
    expect(filterComposerProblems(SAMPLE, controls({ timeRange: '30days' }), NOW)
      .map(p => p.identifier)).toEqual(['p1', 'p2', 'p3']);
    expect(filterComposerProblems(
      SAMPLE,
      controls({ timeRange: '30days', filter: 'weak', errorCauseFilter: 'concept' }),
      NOW,
    ).map(p => p.identifier)).toEqual(['p1']);
    expect(filterComposerProblems(
      SAMPLE,
      controls({ timeRange: 'today', query: 'apple' }),
      NOW,
    )).toEqual([]);
  });

  test('四种排序与 SQL 子句同口径', () => {
    expect(sortComposerProblems(SAMPLE, 'updated-desc').map(p => p.identifier))
      .toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(sortComposerProblems(SAMPLE, 'created-desc').map(p => p.identifier))
      .toEqual(['p4', 'p3', 'p2', 'p1']);
    expect(sortComposerProblems(SAMPLE, 'due-asc').map(p => p.identifier))
      .toEqual(['p1', 'p4', 'p2', 'p3']);
    expect(sortComposerProblems(SAMPLE, 'mastery-asc').map(p => p.identifier))
      .toEqual(['p1', 'p4', 'p3', 'p2']);
    expect(filterComposerProblems(SAMPLE, controls({ sortOrder: 'created-desc' }), NOW)
      .map(p => p.identifier)).toEqual(['p4', 'p3', 'p2', 'p1']);
  });

  test('错因计数与 chip 选项覆盖全部枚举', () => {
    const counts = countErrorCauseFilterValues(SAMPLE);
    expect(counts.get('concept')).toBe(2);
    expect(counts.get('uncategorized')).toBe(1);
    expect(counts.get('careless')).toBe(1);
    expect(counts.get('calculation')).toBeUndefined();
    expect(ERROR_CAUSE_FILTER_CHOICES[0].key).toBe('all');
    expect(ERROR_CAUSE_FILTER_CHOICES[ERROR_CAUSE_FILTER_CHOICES.length - 1])
      .toEqual({ key: 'uncategorized', label: UNCATEGORIZED_ERROR_CAUSE_LABEL });
    expect(ERROR_CAUSE_FILTER_CHOICES).toHaveLength(
      ERROR_CAUSE_CATEGORIES.length + 2,
    );
    expect(LIBRARY_FILTER_CHOICES.map(choice => choice.key))
      .toEqual(['all', 'due', 'weak', 'mastered']);
    expect(PROBLEM_SORT_CHOICES.map(choice => choice.key))
      .toEqual(['updated-desc', 'created-desc', 'due-asc', 'mastery-asc']);
  });
});

describe('分组复用与折叠不改入卷集合', () => {
  test('字段适配把详情层换成分组层的 snake_case', () => {
    expect(toGroupableProblem(SAMPLE[0])).toEqual({
      id: 'p1',
      updated_at: TODAY,
      question_type: 'choice',
      stem_text: '苹果有几个',
      answer: '',
      analysis: '',
    });
    expect(toGroupableProblem(detail('p9'))).toEqual({
      id: 'p9',
      updated_at: TODAY,
      question_type: null,
      stem_text: '题干 p9',
      answer: '',
      analysis: '',
    });
  });

  test('按时间分组的组键、标题、数量与顺序和错题库完全一致', () => {
    const composerGroups = buildComposerGroups(SAMPLE, 'date', NOW);
    const libraryGroups = buildProblemGroups(
      SAMPLE.map(toGroupableProblem),
      'date',
      NOW,
    );
    expect(composerGroups.map(group => [group.key, group.title, group.count]))
      .toEqual(libraryGroups.map(group => [group.key, group.title, group.count]));
    expect(composerGroups[0].title).toBe('今天');
    expect(composerGroups[0].problems[0].detail).toBe(SAMPLE[0]);
  });

  test('按题型分组复用固定枚举顺序，包装层仍带原始 detail', () => {
    const groups = buildComposerGroups(SAMPLE, 'question-type', NOW);
    expect(groups.map(group => group.key))
      .toEqual(buildProblemGroups(SAMPLE.map(toGroupableProblem), 'question-type', NOW)
        .map(group => group.key));
    const choice = groups.find(group => group.key === 'type:choice');
    expect(choice?.problems.map(problem => problem.detail.identifier))
      .toEqual(['p1', 'p4']);
    expect(choice?.problems[0].stem_text).toBe('苹果有几个');
  });

  test('不分组时就是筛选后的顺序，折叠只裁剪展示行', () => {
    const groups = buildComposerGroups(SAMPLE, 'none', NOW);
    expect(groups).toHaveLength(1);
    expect(groups[0].problems.map(problem => problem.detail.identifier))
      .toEqual(['p1', 'p2', 'p3', 'p4']);
    const collapsed = buildLibraryRows(
      buildComposerGroups(SAMPLE, 'date', NOW),
      'date',
      [],
    );
    expect(collapsed.every(row => row.kind === 'group')).toBe(true);
    expect(collapsed).toHaveLength(4);
    // 组卷页的 orderedDetails 来自 groups 而不是 rows，收起的组仍在入卷集合里。
    expect(buildComposerGroups(SAMPLE, 'date', NOW)
      .flatMap(group => group.problems.map(problem => problem.detail.identifier)))
      .toEqual(['p1', 'p2', 'p3', 'p4']);
  });
});

describe('两屏静态接线', () => {
  test('数据层补 updatedAfter 条件与题型字段，不改同步协议与 schema', () => {
    expect(repositorySource).toContain('updatedAfter?: number;');
    expect(repositorySource).toContain("conditions.push('p.updated_at >= ?')");
    expect(repositorySource).toContain('parameters.push(filters.updatedAfter)');
    expect(repositorySource).toContain('questionType: string | null;');
    expect(repositorySource).toContain('problem.question_type');
    // dueAt 来自详情查询，必须和 dueOnly 的 SQL 一样排除已软删除的排程。
    expect(repositorySource).toContain('WHERE problem_id = ? AND deleted_at IS NULL');
    expect(repositorySource).toContain("conditions.push('r.deleted_at IS NULL AND r.due_at <= ?')");
    expect(navigationSource).toContain(
      "{ kind: 'print-composer'; problemIdentifiers: readonly string[] }",
    );
  });

  test('共享层不含原生依赖，组卷页本地筛选后才有入卷集合', () => {
    expect(controlsSource).toContain('export function filterComposerProblems<');
    expect(controlsSource).toContain('export function buildComposerGroups<');
    expect(controlsSource).toContain('export interface GroupedComposerProblem');
    expect(controlsSource).toContain('buildProblemGroups(');
    expect(controlsSource).not.toContain("from 'react-native'");
    expect(composerSource).toContain('filterComposerProblems(details, {');
    expect(composerSource).toContain('buildComposerGroups(filteredDetails, groupingMode)');
    expect(composerSource).toContain('groups.flatMap(group => group.problems.map(problem => problem.detail))');
    expect(composerSource).toContain('orderedDetails.filter(detail => !excludedIdentifiers.has(detail.identifier))');
    expect(composerSource).toContain('折叠只裁剪展示行');
  });

  test('组卷页接全套 chip、分组折叠与共享组件', () => {
    for (const token of [
      'ERROR_CAUSE_FILTER_CHOICES',
      'LIBRARY_FILTER_CHOICES',
      'PROBLEM_SORT_CHOICES',
      'PROBLEM_TIME_RANGES',
      'PROBLEM_TIME_RANGE_LABELS',
      'PROBLEM_GROUPING_MODES',
      'PROBLEM_GROUPING_LABELS',
      'countErrorCauseFilterValues(details)',
      'buildLibraryRows(groups, groupingMode, effectiveExpandedKeys)',
      'resolveExpandedGroupKeys(',
      '<GroupHeader',
      '<EmptyState',
      '筛掉的题不入卷',
    ]) {
      expect(composerSource).toContain(token);
    }
    expect(librarySource).toContain('<GroupHeader');
    expect(composerSource).toContain('rows.map(row =>');
    expect(composerSource).toContain('row.kind === \'group\' ? (');
  });

  test('文档与静态预览同步口径', () => {
    expect(readmeSource).toContain('组卷筛选与分组复用');
    expect(readmeSource).toContain('筛掉的题不入卷');
    expect(readmeSource).toContain('只在带入的题目 id 列表');
    expect(designSource).toContain('组卷按时间筛选与分组复用');
    expect(designSource).toContain('buildComposerGroups()');
    expect(designSource).toContain('updatedAfter');
    const libraryPreview = previewSource
      .split('<p class="phone-label">02 / 错题库')[1]
      .split('<p class="phone-label">03 /')[0];
    expect(libraryPreview).toContain('近 30 天');
    const printPreview = previewSource
      .split('<p class="phone-label">12 / 组卷打印')[1]
      .split('<p class="phone-label">13 /')[0];
    expect(printPreview).toContain('近 30 天');
    expect(printPreview).toContain('筛掉的题不入卷');
    expect(printPreview).toContain('group-header');
  });
});
