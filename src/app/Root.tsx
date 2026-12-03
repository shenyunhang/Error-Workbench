import React, { useEffect, useState } from 'react';
import WorkbenchApp from './App';
import { FatalErrorScreen } from './FatalErrorScreen';
import StartupErrorBoundary from './StartupErrorBoundary';
import {
  clearFatalError,
  getLastFatalError,
  subscribeFatalErrors,
  type FatalErrorRecord,
} from './fatalError';

/**
 * 应用根组件。只做两件与启动健壮性有关的事：
 * 1. 订阅全局 JS 异常，出现未捕获异常时渲染诊断页而不是让进程退出；
 * 2. 用 ErrorBoundary 包住业务界面，捕获 render / 生命周期异常。
 *
 * 这里不做任何权限检查、不申请权限、不读取需要权限的原生模块，
 * 保证全部权限关闭时首屏依然能渲染。
 */
export default function Root() {
  const [fatal, setFatal] = useState<FatalErrorRecord | null>(() =>
    getLastFatalError(),
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => subscribeFatalErrors(setFatal), []);

  if (fatal !== null) {
    return (
      <FatalErrorScreen
        record={fatal}
        onRetry={() => {
          clearFatalError();
          setFatal(null);
          setAttempt(current => current + 1);
        }}
      />
    );
  }

  return (
    <StartupErrorBoundary key={attempt}>
      <WorkbenchApp />
    </StartupErrorBoundary>
  );
}
