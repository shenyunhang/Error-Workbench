module.exports = {
  preset: '@react-native/jest-preset',
  transformIgnorePatterns: [
    'node_modules/(?!(jest-)?react-native|@react-native(-community)?|react-native-quick-crypto|react-native-quick-base64|@craftzdog/react-native-buffer|@op-engineering/op-sqlite|react-native-nitro-http-server)',
  ],
};
