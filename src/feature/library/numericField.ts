/** 手输的难度 / 掌握度守住 0-5 的整数区间，避免 NaN、负数或超大值写进数据库。 */
export const MINIMUM_PROBLEM_LEVEL = 0;
export const MAXIMUM_PROBLEM_LEVEL = 5;

export function clampProblemLevel(value: string): number {
  // 只认开头连续的数字：把 "3.7" 当 3，而不是去掉点号后误读成 37。
  const matched = value.trim().match(/^\d+/);
  const parsed = matched === null ? 0 : Number(matched[0]);
  if (!Number.isFinite(parsed)) {
    return MINIMUM_PROBLEM_LEVEL;
  }
  return Math.max(
    MINIMUM_PROBLEM_LEVEL,
    Math.min(MAXIMUM_PROBLEM_LEVEL, Math.round(parsed)),
  );
}
