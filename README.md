# 错题工作台

基于 React Native 的 AI 错题工作台。首期交付 Android：拍照录入后由云端多模态模型结构化，题干、答案、解析与复习排程存本地 SQLite；同一 WiFi 下两台设备前台点对点同步；Android 从 GitHub Releases 自更新，iPad 后续通过 TestFlight 分发。

架构、数据模型、同步协议、更新链路与约束见 [docs/architecture-design.md](docs/architecture-design.md)。

## 环境

- Node.js 22 或更高、JDK 17、Android SDK
- React Native 0.88.1、React 19.3.0

## 本地校验

```sh
npm ci
npm run typecheck
npm run lint
npm test -- --runInBand
```

## 运行与发布

```sh
npm run android
```

`.github/workflows/verify.yml` 在推送与 PR 时跑类型检查、lint 和测试。`release-android.yml` 在 tag `v*` 时构建签名 APK，并把 APK、`version.json` 与 SHA-256 校验文件附到 GitHub Release；签名材料通过仓库 Secrets 注入。App 内检查 `/releases/latest`，用 ETag 条件请求控制频率，下载后校验哈希并唤起系统安装器。

## 当前状态

已落地：数据层、云端识别与录入流水线、复习排程、同步协议与冲突合并、同步服务端封装、版本检查与 APK 安装、Android 原生安装模块、CI。

未完成：局域网发现配对与 pull/push 端点、AES-GCM 会话加密、多题框选与校对界面、错题库与复习界面、备份导出导入、Gradle 真机构建验证、iPad 阶段。

许可证待定。
