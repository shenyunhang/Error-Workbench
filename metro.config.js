const path = require('path');
const { getDefaultConfig } = require('@react-native/metro-config');

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const config = getDefaultConfig(__dirname);

// react-native-quick-base64 是 quick-crypto 的 peerDependency，不会被 RN
// autolinking 编进 APK；运行时 getEnforcing('QuickBase64') 抛致命异常导致秒退。
// 重定向到纯 JS 实现，让加密仍走已注册的 Nitro 模块、base64 不依赖原生模块。
const originalResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === 'react-native-quick-base64') {
    return {
      filePath: path.resolve(__dirname, 'src/platform/base64.ts'),
      type: 'sourceFile',
    };
  }
  if (typeof originalResolveRequest === 'function') {
    return originalResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
