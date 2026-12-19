import React, { useEffect, useState } from 'react';
import {
  initialWindowMetrics,
  SafeAreaProvider,
} from 'react-native-safe-area-context';
import WorkbenchApp from './App';
import { DimensionProvider } from './DimensionContext';
import { applicationStyles } from './styles';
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

  // 只有 RN 判定为 fatal 的未捕获异常才整屏替换：非致命的软异常（例如某个
  // 模块上报后业务仍可继续）不该把用户正在看的页面换成诊断页。render 期异常
  // 由 StartupErrorBoundary 自己兜底，不走这条分支。
  if (fatal !== null && fatal.isFatal) {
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

  // SafeAreaProvider 放在 ErrorBoundary 内：它若加载失败仍会落到诊断页。
  // fatal 分支不经过 Provider，保证诊断页在任何原生组件异常下都零依赖可渲染。
  return (
    <StartupErrorBoundary key={attempt}>
      <SafeAreaProvider
        initialMetrics={initialWindowMetrics}
        style={applicationStyles.container}>
        <DimensionProvider>
          <WorkbenchApp />
        </DimensionProvider>
      </SafeAreaProvider>
    </StartupErrorBoundary>
  );
}
