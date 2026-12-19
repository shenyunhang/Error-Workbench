import { useEffect, useState } from 'react';

/**
 * 照片就绪后每秒刷新一次已用时。放在录入屏内部而不是 App 根组件：
 * 计时刷新是整棵组件树里频率最高的状态变化，放在根上会让所有页面
 * 在识别等待的每一秒都跟着重渲染。
 */
export function computeCaptureElapsedSeconds(
  startedAt: number | null,
  now: number,
): number {
  if (startedAt === null || !Number.isFinite(startedAt) || now <= startedAt) {
    return 0;
  }
  return Math.floor((now - startedAt) / 1000);
}

export function useCaptureElapsedSeconds(startedAt: number | null): number {
  const [elapsedSeconds, setElapsedSeconds] = useState(() =>
    computeCaptureElapsedSeconds(startedAt, Date.now()),
  );

  useEffect(() => {
    if (startedAt === null) {
      setElapsedSeconds(0);
      return undefined;
    }
    setElapsedSeconds(computeCaptureElapsedSeconds(startedAt, Date.now()));
    const timer = setInterval(() => {
      setElapsedSeconds(computeCaptureElapsedSeconds(startedAt, Date.now()));
    }, 1000);
    return () => clearInterval(timer);
  }, [startedAt]);

  return elapsedSeconds;
}
