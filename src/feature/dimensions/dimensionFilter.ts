import {
  ALL_DIMENSIONS_SELECTION,
  UNCLASSIFIED_DIMENSION_SELECTION,
} from './dimensionConstants';

/**
 * 当前生效的划分范围。null 与 ALL_DIMENSIONS_SELECTION 都表示「全部」，
 * UNCLASSIFIED_DIMENSION_SELECTION 表示只取尚未归属的记录。
 */
export interface DimensionSelection {
  studentId: string | null;
  subjectId: string | null;
}

export interface DimensionConditions {
  conditions: string[];
  parameters: Array<string | number | boolean | null>;
}

export const ALL_DIMENSIONS: DimensionSelection = {
  studentId: null,
  subjectId: null,
};

function appendDimensionCondition(
  result: DimensionConditions,
  columnExpression: string,
  value: string | null,
): void {
  if (value === null || value === ALL_DIMENSIONS_SELECTION) {
    return;
  }
  if (value === UNCLASSIFIED_DIMENSION_SELECTION) {
    result.conditions.push(`${columnExpression} IS NULL`);
    return;
  }
  result.conditions.push(`${columnExpression} = ?`);
  result.parameters.push(value);
}

/**
 * 把「当前学生 / 当前学科」翻译成 SQL 条件。所有需要按划分过滤的查询共用此函数，
 * 避免每条 SQL 各自维护一遍「全部 / 未分类 / 具体档案」三种口径。
 *
 * tableAlias 指向已经 JOIN 进来的 problem 表，例如 'p'。
 */
export function buildDimensionConditions(
  selection: DimensionSelection | undefined,
  tableAlias = 'p',
): DimensionConditions {
  const result: DimensionConditions = { conditions: [], parameters: [] };
  if (selection === undefined) {
    return result;
  }
  appendDimensionCondition(
    result,
    `${tableAlias}.student_id`,
    selection.studentId,
  );
  appendDimensionCondition(
    result,
    `${tableAlias}.subject_id`,
    selection.subjectId,
  );
  return result;
}

/** 判断一条记录的归属是否落在当前筛选范围内，供纯 JS 侧（统计明细）复用。 */
export function matchesDimensionSelection(
  selection: DimensionSelection | undefined,
  studentId: string | null,
  subjectId: string | null,
): boolean {
  if (selection === undefined) {
    return true;
  }
  return (
    matchesOneDimension(selection.studentId, studentId) &&
    matchesOneDimension(selection.subjectId, subjectId)
  );
}

function matchesOneDimension(
  selected: string | null,
  actual: string | null,
): boolean {
  if (selected === null || selected === ALL_DIMENSIONS_SELECTION) {
    return true;
  }
  if (selected === UNCLASSIFIED_DIMENSION_SELECTION) {
    return actual === null;
  }
  return actual === selected;
}
