/**
 * 错题库与组卷页共用的筛选口径。
 *
 * 错题库的筛选走 searchProblems() 的 SQL，组卷页手里已经是 ProblemDetail 数组，
 * 因此这里把常量、时间范围判定、本地筛选与排序收敛成纯逻辑层：两屏用同一组
 * chip 文案与同一套判定规则，不各写一份 UI 状态。分组仍由 problemGrouping.ts
 * 负责，toGroupableProblem() 只做字段名适配。不依赖 React Native、SQLite 或网络。
 */
import type { ProblemSortOrder } from '../../data/database/repository';
import {
  ERROR_CAUSE_CATEGORIES,
  UNCATEGORIZED_ERROR_CAUSE_LABEL,
  type ErrorCauseCategory,
} from '../error_cause/errorCauseCategory';
import {
  buildProblemGroups,
  problemMatchesQuery,
  toDateGroupKey,
  type GroupableProblem,
  type ProblemGroup,
  type ProblemGroupingMode,
} from './problemGrouping';

export type LibraryFilter = 'all' | 'due' | 'weak' | 'mastered';
export type ErrorCauseFilter = 'all' | ErrorCauseCategory | 'uncategorized';

export const LIBRARY_FILTER_CHOICES: ReadonlyArray<{
  key: LibraryFilter;
  label: string;
}> = [
  { key: 'all', label: '全部' },
  { key: 'due', label: '待复习' },
  { key: 'weak', label: '待巩固' },
  { key: 'mastered', label: '已掌握' },
];

export const PROBLEM_SORT_CHOICES: ReadonlyArray<{
  key: ProblemSortOrder;
  label: string;
}> = [
  { key: 'updated-desc', label: '最近更新' },
  { key: 'created-desc', label: '最近录入' },
  { key: 'due-asc', label: '最早到期' },
  { key: 'mastery-asc', label: '掌握度低' },
];

/**
 * 时间范围按 updated_at 判定。近 7 天 / 近 30 天以本地日历日 0 点为起点，
 * 与 problemGrouping.ts 的「今天 / 昨天 / 日期」分组同一口径，不用 UTC 偏移。
 */
export const PROBLEM_TIME_RANGES = ['all', 'today', '7days', '30days'] as const;
export type ProblemTimeRange = (typeof PROBLEM_TIME_RANGES)[number];

export const PROBLEM_TIME_RANGE_LABELS: Record<ProblemTimeRange, string> = {
  all: '全部时间',
  today: '今天',
  '7days': '近 7 天',
  '30days': '近 30 天',
};

export function normalizeProblemTimeRange(value: unknown): ProblemTimeRange {
  return PROBLEM_TIME_RANGES.find(range => range === value) ?? 'all';
}

/** 本地日历日 0 点；全部时间返回 null。近 7 天含今天共 7 个日历日。 */
export function resolveTimeRangeStart(
  range: ProblemTimeRange,
  now: number = Date.now(),
): number | null {
  if (range === 'all') {
    return null;
  }
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const daysBack = range === 'today' ? 0 : range === '7days' ? 6 : 29;
  start.setDate(start.getDate() - daysBack);
  return start.getTime();
}

export function matchesTimeRange(
  updatedAt: number | null | undefined,
  range: ProblemTimeRange,
  now: number = Date.now(),
): boolean {
  const start = resolveTimeRangeStart(range, now);
  if (start === null) {
    return true;
  }
  return (
    typeof updatedAt === 'number' &&
    Number.isFinite(updatedAt) &&
    updatedAt >= start
  );
}

/** 组卷页本地筛选所需字段；ProblemDetail 天然满足。 */
export interface ComposerProblemFields {
  identifier: string;
  stemText: string;
  answer: string;
  analysis: string;
  updatedAt: number;
  dueAt: number | null;
  masteryLevel: number;
  errorCauseCategory: ErrorCauseCategory | null;
  questionType?: string | null;
}

export interface ProblemListControls {
  query: string;
  filter: LibraryFilter;
  errorCauseFilter: ErrorCauseFilter;
  timeRange: ProblemTimeRange;
  sortOrder: ProblemSortOrder;
}

export const DEFAULT_PROBLEM_LIST_CONTROLS: ProblemListControls = {
  query: '',
  filter: 'all',
  errorCauseFilter: 'all',
  timeRange: 'all',
  sortOrder: 'updated-desc',
};

/** 把详情字段名换成 problemGrouping.ts 吃的 snake_case，分组与关键词共用一层。 */
export function toGroupableProblem<T extends ComposerProblemFields>(
  detail: T,
): GroupableProblem {
  return {
    id: detail.identifier,
    updated_at: detail.updatedAt,
    question_type: detail.questionType ?? null,
    stem_text: detail.stemText,
    answer: detail.answer,
    analysis: detail.analysis,
  };
}

function compareIdentifiers(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** 与 PROBLEM_SORT_CLAUSES 同口径：id 是 UUIDv7，字典序即录入时间序。 */
export function sortComposerProblems<T extends ComposerProblemFields>(
  details: readonly T[],
  sortOrder: ProblemSortOrder,
): T[] {
  const sorted = [...details];
  sorted.sort((left, right) => {
    switch (sortOrder) {
      case 'created-desc':
        return (
          compareIdentifiers(right.identifier, left.identifier) ||
          right.updatedAt - left.updatedAt
        );
      case 'due-asc': {
        const leftDue = left.dueAt;
        const rightDue = right.dueAt;
        if (leftDue === null || leftDue === undefined) {
          return rightDue === null || rightDue === undefined
            ? right.updatedAt - left.updatedAt
            : 1;
        }
        if (rightDue === null || rightDue === undefined) {
          return -1;
        }
        return (
          leftDue - rightDue ||
          right.updatedAt - left.updatedAt ||
          compareIdentifiers(left.identifier, right.identifier)
        );
      }
      case 'mastery-asc':
        return (
          left.masteryLevel - right.masteryLevel ||
          right.updatedAt - left.updatedAt ||
          compareIdentifiers(left.identifier, right.identifier)
        );
      default:
        return (
          right.updatedAt - left.updatedAt ||
          compareIdentifiers(left.identifier, right.identifier)
        );
    }
  });
  return sorted;
}

/**
 * 组卷页的本地筛选：关键词、四类筛选、错因、时间范围，最后按当前排序重排。
 * 与错题库的 SQL 判定一一对应：待复习 due_at <= now，待巩固掌握度 0，
 * 已掌握掌握度 5，未归类错因为 NULL，关键词匹配题干/答案/解析。
 */
export function filterComposerProblems<T extends ComposerProblemFields>(
  details: readonly T[],
  controls: ProblemListControls,
  now: number = Date.now(),
): T[] {
  const matched = details.filter(detail => {
    const groupable = toGroupableProblem(detail);
    if (!problemMatchesQuery(groupable, controls.query)) {
      return false;
    }
    if (controls.filter === 'due' && !(detail.dueAt !== null && detail.dueAt <= now)) {
      return false;
    }
    if (controls.filter === 'weak' && detail.masteryLevel !== 0) {
      return false;
    }
    if (controls.filter === 'mastered' && detail.masteryLevel !== 5) {
      return false;
    }
    if (controls.errorCauseFilter === 'uncategorized') {
      if (detail.errorCauseCategory !== null) {
        return false;
      }
    } else if (
      controls.errorCauseFilter !== 'all' &&
      detail.errorCauseCategory !== controls.errorCauseFilter
    ) {
      return false;
    }
    return matchesTimeRange(detail.updatedAt, controls.timeRange, now);
  });
  return sortComposerProblems(matched, controls.sortOrder);
}

/**
 * 分组行里带原始题目对象：分组层的泛型要求 id / snake_case 字段，而详情层用
 * identifier / camelCase。包装一层而不是改分组层约束，就能让组键、组标题、组顺序
 * 与搜索命中组的判定全走 problemGrouping.ts，组卷页仍能拿到完整 ProblemDetail。
 */
export interface GroupedComposerProblem<T extends ComposerProblemFields>
  extends GroupableProblem {
  detail: T;
}

export function buildComposerGroups<T extends ComposerProblemFields>(
  details: readonly T[],
  mode: ProblemGroupingMode,
  now: number = Date.now(),
): ProblemGroup<GroupedComposerProblem<T>>[] {
  return buildProblemGroups(
    details.map(detail => ({ ...toGroupableProblem(detail), detail })),
    mode,
    now,
  );
}

/** 组卷页错因 chip 的计数：只数当前清单里的题，不查全库。 */
export function countErrorCauseFilterValues<T extends ComposerProblemFields>(
  details: readonly T[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const detail of details) {
    const key = detail.errorCauseCategory ?? 'uncategorized';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export const ERROR_CAUSE_FILTER_CHOICES: ReadonlyArray<{
  key: ErrorCauseFilter;
  label: string;
}> = [
  { key: 'all', label: '全部错因' },
  ...ERROR_CAUSE_CATEGORIES.map(definition => ({
    key: definition.key as ErrorCauseFilter,
    label: definition.label,
  })),
  { key: 'uncategorized' as ErrorCauseFilter, label: UNCATEGORIZED_ERROR_CAUSE_LABEL },
];

/** 日期分组键与时间范围的边界必须来自同一套本地日历日换算。 */
export function describeTimeRangeBoundary(
  range: ProblemTimeRange,
  now: number = Date.now(),
): string | null {
  const start = resolveTimeRangeStart(range, now);
  return start === null ? null : toDateGroupKey(start);
}
