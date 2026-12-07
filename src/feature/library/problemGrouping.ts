/**
 * 错题库分组的纯逻辑层：把已筛选、已排序的题目切成组，再把组与展开的题目
 * 拍平成虚拟列表的行。不依赖 React Native、SQLite 或网络，便于单测。
 *
 * 分组只影响展示：题目数组本身不裁剪、不重排，因此筛选、分页、多选、组卷
 * 仍然拿到完整的 problems。按时间分组用 problem.updated_at 的本地日历日，
 * 按题型分组用云端录入时打的 question_type，未标注单独成组。
 */
import {
  QUESTION_TYPES,
  QUESTION_TYPE_LABELS,
  UNLABELED_QUESTION_TYPE_LABEL,
  normalizeQuestionType,
} from '../artificial_intelligence/questionType';

export const PROBLEM_GROUPING_MODES = ['none', 'date', 'question-type'] as const;

export type ProblemGroupingMode = (typeof PROBLEM_GROUPING_MODES)[number];

export const PROBLEM_GROUPING_LABELS: Record<ProblemGroupingMode, string> = {
  none: '不分组',
  date: '按时间',
  'question-type': '按题型',
};

/** 分组只需要这几列；ProblemRecord 天然满足，测试里也能用最小对象。 */
export interface GroupableProblem {
  id: string;
  updated_at?: number | null;
  question_type?: string | null;
  stem_text?: string | null;
  answer?: string | null;
  analysis?: string | null;
}

export interface ProblemGroup<T extends GroupableProblem = GroupableProblem> {
  key: string;
  title: string;
  count: number;
  problems: T[];
}

export type LibraryListRow<T extends GroupableProblem = GroupableProblem> =
  | {
      kind: 'group';
      key: string;
      title: string;
      count: number;
      isExpanded: boolean;
    }
  | { kind: 'problem'; key: string; problem: T };

const UNKNOWN_DATE_GROUP_KEY = 'date:unknown';
const UNKNOWN_DATE_GROUP_TITLE = '未知时间';
const UNLABELED_TYPE_GROUP_KEY = 'type:unlabeled';

export function normalizeGroupingMode(value: unknown): ProblemGroupingMode {
  return PROBLEM_GROUPING_MODES.find(mode => mode === value) ?? 'none';
}

/** 本地日历日的 YYYY-MM-DD，避免 toISOString 的 UTC 偏移把当天题目算到前一天。 */
export function toDateGroupKey(timestamp: number | null | undefined): string {
  if (
    typeof timestamp !== 'number' ||
    !Number.isFinite(timestamp) ||
    timestamp <= 0
  ) {
    return 'unknown';
  }
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** 组标题：今天 / 昨天 / 2026/12/7。now 只用来判断相对日期。 */
export function describeDateGroupTitle(
  dateKey: string,
  now: number = Date.now(),
): string {
  if (dateKey === 'unknown') {
    return UNKNOWN_DATE_GROUP_TITLE;
  }
  const today = toDateGroupKey(now);
  const yesterday = toDateGroupKey(new Date(now).setDate(new Date(now).getDate() - 1));
  if (dateKey === today) {
    return '今天';
  }
  if (dateKey === yesterday) {
    return '昨天';
  }
  const [year, month, day] = dateKey.split('-');
  return `${year}/${Number(month)}/${Number(day)}`;
}

/** 与 searchProblems 的 SQL 口径一致：题干、答案或解析包含关键词。 */
export function problemMatchesQuery(
  problem: GroupableProblem,
  query: string,
): boolean {
  const keyword = query.trim().toLowerCase();
  if (keyword.length === 0) {
    return true;
  }
  return [problem.stem_text, problem.answer, problem.analysis].some(field =>
    typeof field === 'string' ? field.toLowerCase().includes(keyword) : false,
  );
}

export function findMatchingGroupKeys<T extends GroupableProblem>(
  groups: readonly ProblemGroup<T>[],
  query: string,
): string[] {
  return groups
    .filter(group => group.problems.some(problem => problemMatchesQuery(problem, query)))
    .map(group => group.key);
}

/**
 * 折叠状态合并：搜索时把命中组自动展开，但用户在搜索期间手动收起的组仍保持收起；
 * 清空搜索后回到用户原本的展开状态。组消失时清掉无效 key，避免状态无限累积。
 */
export function resolveExpandedGroupKeys<T extends GroupableProblem>(
  groups: readonly ProblemGroup<T>[],
  expandedKeys: readonly string[],
  query: string,
  searchCollapsedKeys: readonly string[] = [],
): string[] {
  const validKeys = new Set(groups.map(group => group.key));
  const resolved = new Set(expandedKeys.filter(key => validKeys.has(key)));
  if (query.trim().length > 0) {
    for (const key of findMatchingGroupKeys(groups, query)) {
      resolved.add(key);
    }
    for (const key of searchCollapsedKeys) {
      resolved.delete(key);
    }
  }
  return [...resolved];
}

export function toggleGroupKey(
  expandedKeys: readonly string[],
  key: string,
): string[] {
  return expandedKeys.includes(key)
    ? expandedKeys.filter(current => current !== key)
    : [...expandedKeys, key];
}

/** 组默认折叠：expandedKeys 为空时只渲染组标题行。 */
export function buildProblemGroups<T extends GroupableProblem>(
  problems: readonly T[],
  mode: ProblemGroupingMode,
  now: number = Date.now(),
): ProblemGroup<T>[] {
  if (mode === 'none') {
    return [
      {
        key: 'all',
        title: '全部',
        count: problems.length,
        problems: [...problems],
      },
    ];
  }

  const buckets = new Map<string, T[]>();
  for (const problem of problems) {
    const key =
      mode === 'date'
        ? `date:${toDateGroupKey(problem.updated_at)}`
        : `type:${normalizeQuestionType(problem.question_type) ?? 'unlabeled'}`;
    const bucket = buckets.get(key);
    if (bucket === undefined) {
      buckets.set(key, [problem]);
    } else {
      bucket.push(problem);
    }
  }

  const keys = [...buckets.keys()].sort((left, right) => {
    if (mode === 'date') {
      // 日期倒序，未知时间排最后。
      if (left === UNKNOWN_DATE_GROUP_KEY) {
        return 1;
      }
      if (right === UNKNOWN_DATE_GROUP_KEY) {
        return -1;
      }
      return right.localeCompare(left);
    }
    // 题型按固定枚举顺序，未标注排最后，避免组顺序随数据量跳动。
    const leftIndex =
      left === UNLABELED_TYPE_GROUP_KEY
        ? QUESTION_TYPES.length
        : QUESTION_TYPES.indexOf(left.slice('type:'.length) as (typeof QUESTION_TYPES)[number]);
    const rightIndex =
      right === UNLABELED_TYPE_GROUP_KEY
        ? QUESTION_TYPES.length
        : QUESTION_TYPES.indexOf(right.slice('type:'.length) as (typeof QUESTION_TYPES)[number]);
    return leftIndex - rightIndex;
  });

  return keys.map(key => {
    const bucket = buckets.get(key) ?? [];
    const title =
      mode === 'date'
        ? describeDateGroupTitle(key.slice('date:'.length), now)
        : key === UNLABELED_TYPE_GROUP_KEY
          ? UNLABELED_QUESTION_TYPE_LABEL
          : QUESTION_TYPE_LABELS[
              key.slice('type:'.length) as (typeof QUESTION_TYPES)[number]
            ];
    return { key, title, count: bucket.length, problems: bucket };
  });
}

/** 拍平成 FlatList 的行：不分组时就是题目平铺，分组时组标题 + 展开组的题目。 */
export function buildLibraryRows<T extends GroupableProblem>(
  groups: readonly ProblemGroup<T>[],
  mode: ProblemGroupingMode,
  expandedKeys: readonly string[],
): LibraryListRow<T>[] {
  if (mode === 'none') {
    return (groups[0]?.problems ?? []).map(problem => ({
      kind: 'problem',
      key: problem.id,
      problem,
    }));
  }
  const expanded = new Set(expandedKeys);
  const rows: LibraryListRow<T>[] = [];
  for (const group of groups) {
    const isExpanded = expanded.has(group.key);
    rows.push({
      kind: 'group',
      key: group.key,
      title: group.title,
      count: group.count,
      isExpanded,
    });
    if (isExpanded) {
      for (const problem of group.problems) {
        rows.push({ kind: 'problem', key: problem.id, problem });
      }
    }
  }
  return rows;
}
