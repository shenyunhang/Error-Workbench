/**
 * 后台下载器的进度回调可能每几十毫秒就来一次，但界面只显示整百分比。
 * 相同百分比不上报、中间百分比按最短间隔节流，首次与 100% 立即上报，
 * 避免下载期间把整棵界面树反复唤醒。
 */
export const MINIMUM_PROGRESS_REPORT_INTERVAL_MILLISECONDS = 250;

export function shouldReportPercentProgress(
  nextPercent: number,
  previousPercent: number | null,
  now: number,
  previousReportedAt: number | null,
  minimumIntervalMilliseconds: number = MINIMUM_PROGRESS_REPORT_INTERVAL_MILLISECONDS,
): boolean {
  if (nextPercent === previousPercent) {
    return false;
  }
  // 下载起点与完成点必须立刻可见，不能被节流吞掉。
  if (previousPercent === null || nextPercent >= 100) {
    return true;
  }
  if (previousReportedAt === null) {
    return true;
  }
  return now - previousReportedAt >= minimumIntervalMilliseconds;
}
