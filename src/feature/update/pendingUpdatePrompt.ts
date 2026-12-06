/**
 * 冷启动时「更新包已下载好，要不要装」的弹窗文案。
 *
 * 与设置页确认卡共用同一条安装链路，文案单独放纯函数层便于回归。
 */
export interface PendingUpdatePrompt {
  title: string;
  message: string;
}

export function describePendingUpdatePrompt(release: {
  versionName: string;
  versionCode: number;
}): PendingUpdatePrompt {
  return {
    title: '更新包已就绪',
    message: `${release.versionName}（versionCode ${release.versionCode}）已下载并通过 SHA-256 校验，是否现在安装？`,
  };
}
