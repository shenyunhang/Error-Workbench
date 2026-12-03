/**
 * 启动期异常的全局记录。不依赖 React Native、SQLite 或任何原生模块，
 * 因此可以在 bundle 加载阶段就安全地 import。
 *
 * index.js 用 ErrorUtils.setGlobalHandler 替换 RN 默认的 fatal handler：
 * release 包里默认 handler 会把未捕获 JS 异常交给
 * ReactHost.handleHostException 并结束进程（表现就是「秒退」）。
 * 改成写这里 + 通知 Root 渲染诊断页，App 就还能打开。
 */

export interface FatalErrorRecord {
  message: string;
  stack: string;
  isFatal: boolean;
  occurredAt: number;
}

export type FatalErrorListener = (record: FatalErrorRecord | null) => void;

let lastRecord: FatalErrorRecord | null = null;
const listeners = new Set<FatalErrorListener>();

function describeError(error: unknown): { message: string; stack: string } {
  if (error instanceof Error) {
    return {
      message: error.message,
      stack: error.stack ?? error.message,
    };
  }
  if (typeof error === 'string') {
    return { message: error, stack: error };
  }
  let serialized = '未知错误';
  try {
    serialized = JSON.stringify(error) ?? serialized;
  } catch {
    // 循环引用等无法序列化时保留默认文案。
  }
  return { message: serialized, stack: serialized };
}

export function toFatalErrorRecord(
  error: unknown,
  isFatal: boolean = false,
): FatalErrorRecord {
  return {
    ...describeError(error),
    isFatal,
    occurredAt: Date.now(),
  };
}

export function reportFatalError(
  error: unknown,
  isFatal: boolean = false,
): void {
  const record = toFatalErrorRecord(error, isFatal);
  lastRecord = record;
  for (const listener of listeners) {
    listener(record);
  }
}

export function getLastFatalError(): FatalErrorRecord | null {
  return lastRecord;
}

export function clearFatalError(): void {
  lastRecord = null;
  for (const listener of listeners) {
    listener(null);
  }
}

export function subscribeFatalErrors(
  listener: FatalErrorListener,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
