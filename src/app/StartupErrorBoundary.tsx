import React from 'react';
import { FatalErrorScreen } from './FatalErrorScreen';
import { toFatalErrorRecord, type FatalErrorRecord } from './fatalError';

interface StartupErrorBoundaryProps {
  children: React.ReactNode;
}

interface StartupErrorBoundaryState {
  record: FatalErrorRecord | null;
}

/**
 * 捕获业务组件 render / 生命周期里的异常。effect 里的未捕获异常由
 * index.js 的 ErrorUtils 全局处理器兜底，两者合起来覆盖整个启动链路。
 */
export default class StartupErrorBoundary extends React.Component<
  StartupErrorBoundaryProps,
  StartupErrorBoundaryState
> {
  state: StartupErrorBoundaryState = { record: null };

  static getDerivedStateFromError(error: Error): StartupErrorBoundaryState {
    return { record: toFatalErrorRecord(error, false) };
  }

  render(): React.ReactNode {
    const { record } = this.state;
    const { children } = this.props;
    if (record !== null) {
      return (
        <FatalErrorScreen
          record={record}
          onRetry={() => this.setState({ record: null })}
        />
      );
    }
    return children;
  }
}
