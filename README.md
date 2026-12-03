# 错题工作台

基于 React Native 的 AI 错题工作台。首期交付 Android：拍照录入后由云端多模态模型结构化，题干、答案、解析与复习排程存本地 SQLite；同一 WiFi 下两台设备前台点对点同步；Android 从 GitHub Releases 自更新，iPad 后续通过 TestFlight 分发。

架构、数据模型、同步协议、更新链路、实现偏差与约束见 [docs/architecture-design.md](docs/architecture-design.md)。

## 环境

- Node.js 22 或更高、JDK 17、Android SDK（API 37 / build-tools 37 / NDK 27.1.12297006）
- React Native 0.88.1、React 19.3.0
- Windows 本机构建要求工程放在纯 ASCII 路径。`android.overridePathCheck=true` 只能让 AGP 接受非 ASCII 路径；Nitro Modules、op-sqlite、quick-crypto 的 NDK/CMake 会生成 ninja 批处理，中文路径在 `cmd.exe` 下被按不同代码页解释，导致 `ninja: fatal: chdir ... No such file or directory`。`subst`、目录联接、CMake staging 重定向都无法绕开（Java 会还原真实路径，且 AGP 仍在中文路径下查找 `.so`）。请把仓库克隆到 ASCII 目录后本机编译，或直接使用 CI 生成的 Release APK。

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

`.github/workflows/verify.yml` 在推送与 PR 时跑类型检查、lint 和测试。`release-android.yml` 在 tag `v*` 时构建签名 APK，并把 APK、`version.json` 与 SHA-256 校验文件附到 GitHub Release。4 个 Secrets（`ERROR_WORKBENCH_KEYSTORE_BASE64`、`ERROR_WORKBENCH_KEYSTORE_PASSWORD`、`ERROR_WORKBENCH_KEY_ALIAS`、`ERROR_WORKBENCH_KEY_PASSWORD`）齐备时使用正式 release keystore；未配置时退化到仓库内公开的 `debug.keystore`，同一签名在后续未配置 Secrets 的构建间保持一致，因此覆盖升级仍然成立。**首个版本是在未配置 Secrets 的状态下用该公开密钥签名的**；之后若切换为正式 keystore，已安装的旧版本无法覆盖升级，必须卸载重装且本地数据会丢失。App 内检查 `/releases/latest`，用 ETag 条件请求控制频率，下载后校验哈希并唤起系统安装器。

## 首期功能

| 模块 | 落地内容 |
| --- | --- |
| 录入 | 拍照/相册取图压缩到长边 1600px，云端模型一次返回多道题的题干、公式、答案、解析、知识点、难度、错因与归一化题界；结果先进入校对页，可在原图上拖拽补框、逐题编辑、勾选，确认后才入库 |
| 存储 | SQLite（`app_setting` 表存设置，`attachment` 表按 SHA-256 内容寻址），API Key 只存 `react-native-keychain`，不入库、不同步 |
| 错题库 | 关键词搜索、待复习/待巩固/已掌握筛选、题目详情编辑、原图与题界叠图、云端错因诊断与分步解析 |
| 复习 | SM-2 简化排程 1/2/4/7/15/30 天，答错重置第一档，复习记录 append-only |
| 局域网同步 | `_errorworkbench._tcp` 发现、六位 PIN 配对、PBKDF2 + AES-256-GCM 会话加密、字段级 LWW + 墓碑 + 游标增量、两轮全量收敛、附件按哈希补齐、可选的凭据同步；进后台主动关闭临时服务 |
| 自更新 | 冷启动 / 回前台 / 前台定时自动检查 `GET /releases/latest`（ETag 条件请求 + 12 小时节流，失败 1 小时重试），默认 WiFi 下自动下载、SHA-256 校验、`FileProvider` 唤起系统安装器；可关闭自动下载、配置仅 WiFi、跳过指定版本；已校验的 APK 会复用不重复下载 |
| 备份 | 导出/导入单文件 JSON 归档（记录 + 附件 base64 + 整包 SHA-256），导入按 LWW 合并而非整库覆盖 |

## 权限与启动

启动路径只读取本机 SQLite 和已安装版本信息，不申请任何权限。`INTERNET`、`ACCESS_NETWORK_STATE`、`ACCESS_WIFI_STATE`、`CHANGE_WIFI_MULTICAST_STATE` 是安装即授予的普通权限；拍照通过系统相机 Intent、选图通过系统照片选择器，不需要运行时相机授权。合并后的 Manifest 还包含依赖库声明的 `USE_BIOMETRIC` / `USE_FINGERPRINT`（`react-native-keychain`）与 `READ/WRITE_EXTERNAL_STORAGE`（`react-native-fs`）：App 不请求也不依赖它们，附件只写应用专属目录，且 Android 13 起外部存储读写权限已不再生效。`REQUEST_INSTALL_PACKAGES` 与 Android 17 起的 `ACCESS_LOCAL_NETWORK` 需要在系统设置里开启，分别只影响版本更新与局域网同步。全部权限关闭时仍可打开 App、查看错题库、复习和导出备份。

设置页「权限与系统设置」逐项显示状态、用途与引导，首页在有建议开启项时显示非阻塞提示；只有用户点击时才发起授权或跳转系统设置，从系统设置返回时自动重新检测。录入、安装、同步入口在权限不可用时给出具体引导，不阻塞本地功能。

未捕获的 JS 异常不会结束进程：`index.js` 替换 RN 的 fatal handler，根组件订阅全局异常并由 ErrorBoundary 兜底，统一渲染带错误信息与调用栈的诊断页和「重试启动」按钮。

## 已知边界

- 全部 AI 调用出设备：题目原图会发往用户配置的第三方模型服务；断网时只能查阅与复习已入库内容。
- 局域网同步需要两台设备同时前台、同一 WiFi 且路由器未开启 AP 隔离。明文 HTTP 上的机密性由应用层 AES-GCM 保证，端点路径与流量大小仍可见。
- 附件走加密 JSON 的 base64 通道，单次同步最多补齐 200 个附件；同步前的 SQLite 自动快照尚未实现，请先从设置页导出备份。
- Android 不允许静默安装：自动更新的终点是校验通过后唤起系统安装器，仍需在系统弹窗里确认。更新包须与已装版本使用同一签名；首个版本由仓库内公开的 `debug.keystore` 签名，后续若切换正式 keystore 会导致旧版本无法覆盖升级、必须卸载重装且本地数据丢失。
- `react-native-quick-crypto` 的 base64 依赖由 `src/platform/base64.ts` 纯 JS 实现替代（Metro 与 Jest 同步重定向），加密仍走 Nitro 原生模块；大附件 base64 转换会比 C++ 实现慢。
- 覆盖升级与 iPad 阶段仍需真机验证；设计稿与实现的逐条偏差记录在 6.4.1 节。

许可证待定。
