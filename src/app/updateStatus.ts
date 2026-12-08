import type { AutomaticUpdateViewState } from './useAutomaticUpdate';

/** 更新状态文案只属于设置页的「GitHub 自更新」区块，其它 tab 不重复展示。 */
export function describeAutomaticUpdatePhase(
  automaticUpdate: AutomaticUpdateViewState,
): string {
  if (automaticUpdate.phase === 'checking') {
    return '正在检查 GitHub 最新版本…';
  }
  if (automaticUpdate.phase === 'downloading') {
    return automaticUpdate.progressPercent === null
      ? '正在后台下载更新包…'
      : `正在后台下载更新包… ${automaticUpdate.progressPercent}%`;
  }
  if (automaticUpdate.phase === 'awaiting-confirmation') {
    return automaticUpdate.pendingConfirmation === null
      ? '更新包已就绪，等待你确认安装'
      : `${automaticUpdate.pendingConfirmation.release.versionName} 更新包已就绪，等待你确认安装`;
  }
  if (automaticUpdate.phase === 'installing') {
    return '正在校验更新包并唤起系统安装器…';
  }
  if (automaticUpdate.release !== null) {
    return `发现 ${automaticUpdate.release.versionName}（${automaticUpdate.release.tagName}）`;
  }
  if (automaticUpdate.phase === 'installed') {
    return '已唤起系统安装器，升级完成后自动重启';
  }
  if (automaticUpdate.phase === 'failed') {
    return '上次检查或下载失败';
  }
  return '已开启：冷启动 / 回前台自动检查';
}

export function isAutomaticUpdateAvailable(
  automaticUpdate: AutomaticUpdateViewState,
): boolean {
  // 待确认时只显示确认卡，不再同时显示「下载更新包」按钮，避免两条路径并存。
  return (
    automaticUpdate.release !== null &&
    automaticUpdate.pendingConfirmation === null &&
    automaticUpdate.phase !== 'awaiting-confirmation'
  );
}

export type AutomaticUpdateBadgeTone =
  | 'success'
  | 'danger'
  | 'warning'
  | 'neutral';

export interface AutomaticUpdateBadge {
  label: string;
  tone: AutomaticUpdateBadgeTone;
}

/** 徽标与状态文案共用判定，避免检查失败时仍显示「已开启」。 */
export function describeAutomaticUpdateBadge(
  automaticUpdate: AutomaticUpdateViewState,
): AutomaticUpdateBadge {
  if (automaticUpdate.phase === 'awaiting-confirmation') {
    return { label: '待确认安装', tone: 'warning' };
  }
  if (automaticUpdate.release !== null) {
    return { label: '有新版', tone: 'success' };
  }
  if (automaticUpdate.phase === 'failed') {
    return { label: '检查失败', tone: 'danger' };
  }
  if (automaticUpdate.isBusy) {
    return { label: '处理中', tone: 'warning' };
  }
  return { label: '已开启', tone: 'neutral' };
}
