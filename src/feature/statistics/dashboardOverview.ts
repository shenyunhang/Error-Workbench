/** 首页统计区的一行紧凑总览：不依赖 React Native，方便直接做回归。 */

import { formatAccuracy, type DashboardSummary } from './dashboard';

/**
 * 统计并入首页后不再放第二套四格指标卡，改用一行文字，
 * 与首页原有的「累计错题 / 今日待练 / 已掌握 / 今日复习」不重复。
 */
export function describeDashboardOverview(
  dashboard: DashboardSummary | null,
): string {
  if (dashboard === null) {
    return '正在读取本机复习记录…';
  }
  return `累计作答 ${dashboard.totalAttempts} 次 · 答对 ${dashboard.correctAttempts} 次 · 正确率 ${formatAccuracy(
    dashboard.accuracy,
  )} · 涉及 ${dashboard.distinctProblemCount} 道题`;
}
