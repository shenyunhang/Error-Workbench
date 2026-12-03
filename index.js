/**
 * @format
 */

import { AppRegistry } from 'react-native';
import { name as appName } from './app.json';
import { reportFatalError } from './src/app/fatalError';

// release 包里 RN 默认的 fatal handler 会把未捕获 JS 异常交给
// ReactHost.handleHostException 并结束进程（安装后秒退）。改成写入 fatalError
// 并让根组件渲染诊断页：即使某个原生模块或权限状态异常，App 也打得开。
if (
  global.ErrorUtils != null &&
  typeof global.ErrorUtils.setGlobalHandler === 'function'
) {
  global.ErrorUtils.setGlobalHandler((error, isFatal) => {
    reportFatalError(error, Boolean(isFatal));
  });
}

let RootComponent;
try {
  // 延迟 require：确保上面的全局处理器已安装，且 bundle 加载期异常可被捕获。
  RootComponent = require('./App').default;
} catch (error) {
  reportFatalError(error, true);
  // 兜底根组件只依赖 react-native，不碰任何业务模块。
  RootComponent = require('./src/app/FatalErrorScreen').FatalErrorApp;
}

AppRegistry.registerComponent(appName, () => RootComponent);
