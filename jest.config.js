module.exports = {
  preset: '@react-native/jest-preset',
  transformIgnorePatterns: [
    'node_modules/(?!(jest-)?react-native|@react-native(-community)?|react-native-quick-crypto|react-native-quick-base64|@craftzdog/react-native-buffer|@op-engineering/op-sqlite|react-native-nitro-http-server)',
  ],
  // 与 metro.config.js 保持一致：测试里 quick-crypto 也走纯 JS base64 替身。
  moduleNameMapper: {
    '^react-native-quick-base64$': '<rootDir>/src/platform/base64.ts',
  },
};
