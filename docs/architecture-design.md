# 错题工作台 · 架构与功能设计

状态：设计已确认，进入实现阶段。首期只交付 Android，iPad 链路保留接口与配置占位。

## 1. 约束与已确认决策

| 原始要求 | 工程约束 | 验收方式 |
| --- | --- | --- |
| 安卓手机 + 苹果 iPad，同一套代码 | 单一 TypeScript 代码库产出 Android APK 与 iPadOS IPA；iPad 需适配大屏分栏、横竖屏、Apple Pencil；Android 手机需适配窄屏 | 两台真机安装同一 commit 构建的包，核心流程一致 |
| 数据放本地，同 WiFi 同步数据与 AI 配置 | 无云端数据库、无账号体系；每台设备持有完整数据副本；局域网内点对点同步；API Key 属于敏感配置，需单独处理 | 断网可查阅、练习、复习；两台设备同一 WiFi 下前台同步后数据一致 |
| 项目在 GitHub，安卓下载已编译包更新，iPad 走 TestFlight | 公开仓库 + Releases 承载 APK；App 内实现 Android 自更新；iOS 构建上传 App Store Connect；CI 收敛到 GitHub Actions | 打 tag 后自动产出 APK；Android 端在 App 内完成升级 |
| 先设计架构和功能，确认后实现 | 本文档为设计基线，代码与之保持一致 | 目录、模块名、协议端点按第 5、6 节落地 |

已确认的四项决策：

| 决策项 | 结论 |
| --- | --- |
| 跨平台框架 | React Native |
| AI 调用 | 全部调用云端，不做端上识别与本地模型 |
| 同步拓扑 | 对等临时服务，不做固定主机 |
| 交付顺序 | 先做 Android；iPad 的 TestFlight 链路、Bonjour、权限配置只留接口与占位 |

「原生」在需求中有两种读法，此处按 React Native 的实际语义定稿：

| 读法 | 含义 | React Native 是否满足 |
| --- | --- | --- |
| 原生编译（非 WebView 套壳） | 应用本体编译为平台原生机器码 | RN 的 UI 与原生模块是机器码，但业务代码由 Hermes 执行 JS bundle，不是 AOT 编译为机器码 |
| 原生 UI 控件 | 按钮、列表、滚动由 Android View / UIKit 提供 | 满足。Fabric 渲染器把组件映射为真实原生视图 |

因此本项目的「原生」指**原生控件与原生能力**，不是「业务代码编译成机器码」。RN 不是 WebView 套壳，也不是自绘引擎；这一点与 Flutter 的取舍不同。

## 2. 参考产品功能对照

参考来源：

- 智卷（智能错题本生成系统）：<https://github.com/xiaozhejiya/error_correction>，Flask + Vue 3 + SQLite + PaddleOCR + LangChain Agent，AGPL-3.0
- 错题台：<https://cuotitai.com/>，拍照整理错题、AI 讲错因、按遗忘曲线复习

| 功能 | 智卷 | 错题台 | 本设计取舍 |
| --- | --- | --- | --- |
| 试卷/PDF 上传、多题框选、智能分割 | 有，LLM Agent 识别题界、批次并行、跨页去重 | 有，拍照后一次框选多道题 | Android 首期做单题与手动框选多题；自动题界识别放 P1 |
| OCR 纠错、bbox 叠图预览 | 有 | 识别后可人工改 | 全部云端：多模态模型直接读图输出结构化结果，人工校对；bbox 叠图 P1 |
| 手写擦除（EnsExam） | 有 | 无 | 实验版：OpenAI 兼容 `images/edits` 生成空白题图，见 6.15 |
| 答案与逐步解析 | AI 解题 Agent、AI 教学 Agent | 逐步解析，讲清每一步 | Android 首期 |
| 知识点自动归档 | 有（题型/知识点筛选） | 章节 + 知识点 | Android 首期 |
| 错题库与筛选统计 | SQLite + Dashboard | 错题本、知识点整理、练习统计 | Android 首期做筛选与掌握度；Dashboard P1 |
| 举一反三变式题 | 无 | 有，按掌握度安排练习 | P1 |
| 间隔复习 / 遗忘曲线 | 复习计划、掌握状态 | 按遗忘曲线复习 | Android 首期做复习队列；SM-2 排程 |
| 相似题练习与正确率 | 无 | 有 | P1 |
| AI 多轮对话、流式输出 | 有，SSE + DeepSeek Reasoner | 无 | P1 |
| 笔记整理为 Markdown | 有 | 无 | P2 |
| 导出 Markdown | 有 | 无 | P1 |
| 多 Provider 配置 | 有，配置存数据库 | 无 | Android 首期，配置存本地 DB，凭据存钥匙串 |
| 用户注册、邮件验证码 | 有 | 无 | 不做，本地单机无账号 |

两个参考产品的数据层都在服务端。本设计要求数据留在设备，因此不能复用其后端：PaddleOCR、EnsExam、LangGraph、SQLAlchemy 这套服务栈替换为「云端多模态模型直连 + 本地 SQLite」。功能可以借鉴，代码不可复制——智卷为 AGPL-3.0，复制到本项目会触发同许可证开源义务。

## 3. 技术选型

### 3.1 跨平台框架

| 方案 | 一套代码覆盖双端 | 渲染与运行时 | 端上 SQLite | 局域网 HTTP 服务 | iPad 大屏/手写 | CI 构建 | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **React Native 0.88.x** | UI + 逻辑约 85% | Hermes V1 执行 JS bundle，Fabric 渲染为原生控件 | `@op-engineering/op-sqlite`（JSI 同步 API）或 `expo-sqlite` | Hermes 无 Node `net`/`http`；靠第三方原生模块，HTTP 层与路由仍由同一份 TS 代码实现 | 原生控件自适应较好 | GitHub Actions 直接跑 Gradle / Xcode，无需外部构建服务 | **已选** |
| Flutter（Dart） | UI + 逻辑约 90%+ | AOT 编译为 ARM 机器码，Impeller 自绘 | drift / sqflite | `dart:io HttpServer` + `shelf`，纯 Dart 代码双端通用 | 需手工做分栏与 Pencil | `flutter build` 单工具链 | 未选 |
| Kotlin Multiplatform + Compose Multiplatform | 逻辑共享，UI 可共享但 iOS 生态较新 | Android JVM / iOS Kotlin Native | SQLDelight | `commonMain` 中无统一 HTTP server，需 expect/actual 双实现 | SwiftUI 路线要写两套 UI | Xcode + Gradle 双工具链，CI 最复杂 | 未选 |
| uni-app x（UTS） | 一套代码 | 编译为原生 | 可用 | 依赖插件生态，局域网服务能力 unknown | 大屏适配能力 unknown | 国内工具链，GitHub Actions 资料少 | 未选 |
| PWA / Tauri 套壳 | 一套代码 | WebView | IndexedDB | 浏览器无法监听端口 | 差 | 简单 | 不满足原生能力 |

RN 的能力来源与 Flutter 不同，这一点决定第 6.4 节的实现方式：

| | Flutter | React Native |
| --- | --- | --- |
| 网络能力来源 | `dart:io` 语言运行时内置：`HttpServer`、`HttpClient`、`Socket`、`SecurityContext`、文件 IO | Hermes 不是 Node.js，无 `net`/`http` 标准库；靠第三方原生模块提供监听能力 |
| 同步协议实现 | `shelf` 等纯 Dart 包定义路由，客户端与服务端在同一份代码里 | 路由、配对、合并、端点处理仍在同一份 TS 代码里，只有 socket 监听在原生侧 |
| 版本兼容面 | 跟随 Flutter SDK | 额外跟随 RN 版本、CocoaPods/Gradle、各第三方原生模块的兼容矩阵 |

`react-native-tcp-socket` 在 Android 与 iOS 双端提供 `createServer().listen()`，RN 能用一份 JS 代码监听端口，但需要自行实现 HTTP 解析、二进制边界与生命周期。主选 `react-native-nitro-http-server`（Rust / Actix-web + Nitro Modules，双端支持、异步 handler、二进制响应、文件上传、ISC 许可证），把 HTTP 层交给库，TS 层只写协议；`react-native-tcp-socket` 作为备选，避免单一社区库锁死。

RN 版本与工具链基线（<https://reactnative.dev/>、<https://reactnative.dev/blog/2026/02/11/react-native-0.84>）：

| 项 | 值 |
| --- | --- |
| React Native | 0.88.1（模板生成时 `npm view react-native version` 返回值） |
| React | 19.3.0 |
| Node.js | ≥ 22.11（本机 22.22.2） |
| Hermes | V1，0.84 起默认 |
| 架构 | 0.82 起 New Architecture 为唯一架构，`newArchEnabled=false` 被忽略 |
| JDK / Gradle | JDK 17 / Gradle 9.4.1（依 0.88 兼容矩阵） |
| Android SDK | 模板默认 compileSdk 36 或 37，本机已装 android-34 与 android-37.0 |
| 初始化命令 | `npx @react-native-community/cli@latest init`（旧 `react-native init` 已移除） |

### 3.2 本地存储

| 用途 | 方案 | 理由 |
| --- | --- | --- |
| 结构化数据 | `@op-engineering/op-sqlite`（JSI 同步 API，新架构兼容）为主；`expo-sqlite` 为备 | SQL 聚合便于统计；数据层统一封装在 `src/data/database/client.ts`，换绑定只改一个文件 |
| 轻量设置 | `app_setting` 表（SQLite，与其他同步实体同源） | 仓库信息参与同步；`release_etag`、`current_version_code`、设备标识、`last_synchronization_at`、全部 `local_automatic_*` 自动更新状态与 `local_background_update_download` 挂起下载状态是本机状态，由 `isLocalOnlySetting()` 排除同步；下载完成后的待确认包连本机设置也不写，只存内存；`react-native-mmkv` 不作为当前实现的依赖 |
| API Key | `react-native-keychain`（Android Keystore / iOS Keychain） | 不写入 SQLite，不写入同步日志 |
| 原图、裁切图、PDF 页图 | `react-native-fs`，按 SHA-256 内容寻址存 App 私有目录 | DB 只存相对路径与哈希 |
| 加密与摘要 | `react-native-quick-crypto`（PBKDF2 / AES-GCM / SHA-256） | 局域网配对与载荷加密、APK 校验 |

`expo-sqlite` 的同步 API 在新架构下的历史兼容问题见 <https://github.com/badrusiddique/noor/blob/main/docs/decisions/0003-op-sqlite-primary-expo-sqlite-fallback.md>；本项目不依赖 Expo Go，使用裸 RN + 原生模块，避免自定义 Dev Client 的额外步骤。

### 3.3 同步冲突策略

| 方案 | 冲突处理 | 实现成本 | 适用 | 结论 |
| --- | --- | --- | --- | --- |
| **字段级 LWW + tombstone + 游标增量** | 每条记录带 `updated_at / modified_by_device_id / version`，冲突时取较新者 | 低 | 单用户、2–3 台设备、离线编辑少 | **已选** |
| CRDT 操作日志 | 自动合并并发编辑 | 高，题干富文本合并规则难定义 | 多用户实时协同 | 不选 |
| 整库覆盖 | 以时间戳新的库为准 | 最低 | 单向备份 | 不选，会丢数据 |
| Couchbase Lite / Sync Gateway | 内置复制 | 中，但引入服务端或额外 SDK | 已有 Sync Gateway | 不选，违背无服务器约束 |

LWW 的已知边界：两台设备同时编辑同一道题的同一字段，较新写入覆盖较旧写入，不保留双方内容。复习记录为 append-only，天然无冲突；图片不可变；三处例外在第 6.4 节写明。

## 4. 分层架构

```
┌─────────────────────────────────────────────────────────────┐
│ 表现层  React Native 组件（Fabric → 原生视图）               │
│ 手机单栏 / iPad 分栏 · 拍照录入 · 错题本 · 复习 · 设置 · 同步 │
├─────────────────────────────────────────────────────────────┤
│ 领域层  TypeScript use cases                                 │
│ CapturePipeline · ProblemService · ReviewScheduler(SM-2)     │
│ AiOrchestrator · StatisticsService · SyncEngine · Updater    │
├─────────────────────────────────────────────────────────────┤
│ 数据层                                                       │
│ op-sqlite(SQLite) · AttachmentStore(文件) · Keychain(Key)     │
│ SyncCursor / SyncOperationLog · AppSetting                     │
├─────────────────────────────────────────────────────────────┤
│ 原生能力层  TurboModules / Nitro Modules                      │
│ 相机相册 · HTTP 监听(nitro) · NSD/Bonjour 发现                 │
│ FileProvider/APK 安装 · 生命周期 · Keystore/Keychain          │
├─────────────────────────────────────────────────────────────┤
│ 外部依赖                                                     │
│ 云端大模型(OpenAI 兼容) · GitHub Releases API                  │
│ App Store Connect API(TestFlight，iPad 阶段)                  │
└─────────────────────────────────────────────────────────────┘
```

外部依赖不在数据存储路径上：AI 推理、Android 更新检查、iOS 构建上传。已入库数据的查阅、复习、统计完全离线；新题录入与 AI 解析需要联网。

## 5. 仓库结构

GitHub 仓库为公开的 `shenyunhang/Error-Workbench`，默认分支 `main`；npm 包名 `error-workbench`。Android `applicationId` 与后续 iOS Bundle ID 暂用 `cn.example.errorworkbench`，需替换为自有域名后再发布（待确认项 1）。

```
error-workbench/
├── index.js                        # RN 入口
├── app.json
├── App.tsx                         # 入口转出 src/app/Root
├── metro.config.js                 # 模块解析；重定向 quick-base64 到纯 JS 替身
├── src/
│   ├── app/                        # 导航、主题、响应式布局、启动保护
│   │   ├── Root.tsx               # 全局异常订阅 + ErrorBoundary + DimensionProvider
│   │   ├── fatalError.ts          # 启动期异常记录（无原生依赖）
│   │   ├── FatalErrorScreen.tsx   # 诊断页与兜底根组件
│   │   ├── StartupErrorBoundary.tsx
│   │   ├── PermissionCenter.tsx   # 权限状态与系统设置引导
│   │   ├── DimensionContext.tsx   # 当前学生/学科、档案列表、录入归属
│   │   ├── navigationStructure.ts  # 四项底部导航与三个摘要 tab 的唯一定义
│   │   ├── settingsCategories.ts  # 设置分类入口的唯一定义
│   │   ├── DimensionSummaryBar.tsx # 三个主 tab 共用的顶栏（圆形菜单按钮 + 当前学生 / 学科 / 同步状态）
│   │   ├── DimensionAssignmentPicker.tsx
│   │   ├── useRealtimeSynchronization.ts # 前台自动同步循环与四类触发
│   │   └── updateStatus.ts         # 设置页自更新状态文案
│   ├── feature/
│   │   ├── dimensions/             # 维度常量、SQL 条件、录入归属、默认档案、档案 CRUD
│   │   ├── capture/                # 拍照、框选、云端识别校对与大题要求补全
│   │   ├── problem/                # 错题库、详情、筛选
│   │   ├── library/                # 错题库分组、折叠、列表行与两屏共享筛选口径的纯逻辑层
│   │   ├── review/                 # 复习队列、SM-2 排程
│   │   ├── statistics/             # 统计（P1）
│   │   ├── artificial_intelligence/# Provider 配置、Prompt 模板、云端客户端、上传感知请求
│   │   ├── synchronization/        # 发现、配对、协议、冲突合并、长期配对、自动同步策略
│   │   ├── update/                 # Android 自更新、iPad 版本提示（占位）
│   │   └── settings/               # Provider 配置、剪贴板交换、识别超时
│   ├── data/
│   │   ├── database/               # client.ts、schema.ts、migrations、repository
│   │   ├── attachment_store/
│   │   └── secure_storage/
│   └── platform/                   # 原生模块 TS 接口
│       ├── androidInstaller.ts     # APK 安装、版本与网络类型
│       ├── permissions.ts          # 权限状态读取与按需引导
│       ├── base64.ts               # quick-base64 的纯 JS 替身
│       └── permissionVisibility.ts # 权限展示层过滤（系统托管 / 不适用）
├── android/                        # 官方模板；追加 FileProvider、APK 安装模块、NSD
├── ios/                            # 官方模板；iPad 阶段追加 Bonjour 与权限声明
├── docs/
│   ├── architecture-design.md      # 本文档
│   ├── synchronization-protocol.md # 实现阶段补齐
│   └── release-process.md          # 实现阶段补齐
└── .github/workflows/
    ├── verify.yml                  # PR：typecheck + lint + test
    ├── release-android.yml         # tag：签名 APK → Release
    └── release-ipados.yml          # iPad 阶段启用
```

命名规则：目录与模块名用完整单词，不用缩写；`artificial_intelligence` 不写 `ai`，`synchronization` 不写 `sync`，`visualization` 不写 `viz`。

## 6. 关键机制

### 6.1 数据模型

全局主键用 UUIDv7（时间有序），所有可同步表带 `updated_at`、`modified_by_device_id`、`version`、`deleted_at`（墓碑）。

| 实体 | 关键字段 | 同步策略 |
| --- | --- | --- |
| `student` | id, name, grade, note | 字段级 LWW，v4 新增；固定标识 `default-student` |
| `subject` | id, name, sort_order | 字段级 LWW，v4 起写入九门内置学科；schema 9 删掉 grade（见 6.15） |
| `knowledge_point` | id, subject_id, parent_id, name, chapter | 字段级 LWW |
| `problem` | id, stem_text, stem_latex, answer, analysis, source, difficulty, mastery_level, knowledge_point_ids, parent_problem_id, is_group, subject_id, student_id | 字段级 LWW，题干为整体字段；v3 两级结构，v4 学科/学生归属；`stem_latex` 列保留兼容旧库与同步，第十三版起不再生成或显示 |
| `attachment` | sha256, relative_path, mime_type, width, height, source_type | 内容寻址、不可变，只增量补齐 |
| `problem_attachment` | problem_id, sha256, bounding_box, page_index | 字段级 LWW |
| `ai_result` | problem_id, error_cause, step_by_step_solution, knowledge_points, model_name, prompt_version | 按 problem_id 字段级 LWW |
| `review_schedule` | problem_id, due_at, interval_days, repetition_count, ease_factor, last_reviewed_at | 字段级 LWW，复习动作优先 |
| `review_attempt` | id, problem_id, is_correct, answered_at, device_id | append-only，不冲突 |
| `generated_variation` | id, source_problem_id, stem_text, answer, analysis | append-only |
| `ai_conversation` / `ai_message` | id, role, content, created_at | append-only，P1 |
| `ai_provider_config` | id, provider_name, base_url, model_name, temperature, prompt_template, is_enabled | 配置同步；凭据分离 |
| `ai_credential` | provider_id, encrypted_api_key | 存钥匙串；默认不参与同步 |
| `app_setting` | key, value | 按 key 字段级 LWW |
| `paired_device` | device_id, display_name, public_key_fingerprint, paired_at, last_synced_at | 本机数据，不同步 |
| `sync_operation_log` | id, entity, entity_id, operation, occurred_at | 增量同步的游标依据 |
| `schema_migration` | version, applied_at | 同步前版本协商 |

### 6.2 录入流水线（全部云端）

拍照/相册 → 图片压缩与裁切、多题框选 → 上传到云端多模态模型 → 返回结构化 JSON（题干、答案、分步解析、错因、知识点、难度）→ 人工校对 → 入库并生成首次复习排程。

不做端上 OCR，不引入 ML Kit / Apple Vision，也不跑本地模型。识别、结构化、解题、讲评全部由云端模型完成。

| 维度 | 云端多模态直接读图（已选） | 端上 OCR + 云端结构化 | 纯端上 |
| --- | --- | --- | --- |
| 中文与数学公式 | 高，可直接输出 LaTeX | 端上文字一般，公式靠模型还原 | 依赖模型，移动端不可行 |
| 离线可用 | 不可 | 文字识别可离线，结构化仍需联网 | 可 |
| 图片是否出设备 | 是 | 是 | 否 |
| 包体积 | 最小 | 小 | 大，需模型分发 |
| 单次成本 | 较高（图片 token） | 中等 | 无 |
| 设备端依赖 | 相机 + 网络 | 相机 + OCR SDK + 网络 | 相机 + 推理运行时 |

边界与代价必须写在设置页：**数据存储在本地，但每道题的原图与文字都会发往用户配置的第三方模型服务**。断网时可查阅与复习已入库内容，也可用手动录入保存新题（不调用模型）。图片上传前压缩到长边上限 1600px，质量 0.8。

录入入口在打开相机之前先只读检查服务地址、模型名称与钥匙串凭据：未配置时直接走手动录入，不让用户白拍一张；已配置但云端识别失败时，照片会保留并作为手动候选进入校对页，顶部写明失败原因。只有「快速录入（跳过人工校对）」要求云端可用，否则给出明确提示并跳转设置页。识别结果一律先进入校对页，勾选后才写库，不产生半条脏记录。校对页顶部常驻「重新识别」：用同一张照片再跑一次云端识别，成功替换整页候选题，失败保留当前编辑内容。

**题目粒度**：以「可独立作答、可独立判分的最小单位」为一道题，表格、田字格、方格、填空、词语格按每个格子或每个空拆分。一页「看词语，写拼音」（3 列 × 8 行）是 1 道大题、24 个可独立判分的格子；只收错题时入库的是其中写错的几格，整页录入时是 24 格。把多个词语合并进同一个 `stemText` 会让掌握度、复习排程和知识点正确率按一个整体记账，因此是必须避免的错误粒度。口径、自动拆分与两级结构见 6.10。

### 6.3 AI 能力矩阵

统一走 OpenAI 兼容接口，可配置 `base_url / model_name / api_key / temperature`，覆盖 DeepSeek、通义、OpenAI、Gemini（兼容层）以及自建的云端推理服务。所有调用都出设备。Prompt 模板作为可同步配置，带 `prompt_version` 便于追溯。

| 能力 | 触发 | 输入 | 输出 | 落库 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 题目结构化 | 拍照/相册后 | 图片 + 识别范围口径（可附人工补充文字） | 逐题的题干/答案/解析/知识点 JSON、归一化题界、逐题 `isIncorrect`，以及整页 `groupTitle` | `problem` + `ai_result` + `problem_attachment` | 已实现 |
| 错因诊断 | 题目详情 | 题干 + 学生作答 + 参考答案 | 错因分类 + 关键出错步骤 + 建议 | `ai_result` | 已实现 |
| 分步解析 | 题目详情 | 题干 + 错因 | 逐步推导 + 关键思路 | `ai_result` | 已实现 |
| 知识点标注 | 结构化时 | 题干 | 知识点名称数组 | `problem.knowledge_point_ids`（JSON 字符串） | 已实现 |
| 讲解对话（流式） | 题目详情「AI 流式讲解对话」 | 题目上下文 + 历史消息 | SSE 流式回答 | `ai_conversation` + `ai_conversation_message` | 已实现 |
| 举一反三 | 题目详情 | 原题 + 答案 + 解析 + 知识点 | 变式题 + 答案 + 解析 | `generated_variation` + `variation_attempt` | 已实现 |
| 薄弱点总结 | 首页统计区 | 按知识点/难度/日期聚合的文本 | 文本小结 | 不落库 | 已实现 |
| 连通性测试 | 设置页 AI 设置分类 | 一条极短文本 | 状态、耗时、HTTP 状态、失败分类 | 不落库 | 已实现 |

### 6.4 局域网同步（对等临时服务）

拓扑只保留一种：任一端在前台点「开始同步」，临时监听端口并广播服务；另一端发现后连接、双向交换、完成后关闭服务。不做固定主机，不做局域网中继。代价是同步时两台设备都需处于前台。v0.6.0 起改为「配对一次 + 前台自动循环」，见 6.14。

这一选择受平台约束：Apple 开发者技术支持明确回复，iOS 不支持后台常驻 HTTP 服务（<https://developer.apple.com/forums/thread/798468>）；App 进入后台约 30 秒后监听 socket 被挂起。`react-native-nitro-http-server` 提供 `ServerOptions.autoRestart`，回前台时用 TCP connect probe 检测并重建服务，正好覆盖 iPad 阶段这个行为；Android 首期仍按「进后台主动关闭、回前台按需重建」实现，不依赖后台保活。

**服务端实现**：`react-native-nitro-http-server` 的 `ConfigServer.start(port, handler, config, { host: '0.0.0.0', autoRestart })` 返回实际监听端口，端口传 `0` 可自动分配；`stop()` 为异步，`autoRestart` 默认 `false`。`config` 每次启动都显式传 `request_timeout_secs: 120` 与 `max_body_size: 50 MB`，避免 sticky globals 沿用上一次的值。TS 层在同一个 handler 里按 `request.method + request.path` 分发协议端点，客户端用 `fetch` 直连对端 IP。

该库的已知限制需要在代码里规避（<https://github.com/iwater/react-native-nitro-http-server>）：

| 限制 | 规避方式 |
| --- | --- |
| 不直接支持 HTTPS | 载荷在应用层用 AES-GCM 加密，不依赖 TLS |
| 多个 callback server 共享全局 handler，后启动者覆盖前者 | 全局只运行一个 `HttpServer` 实例 |
| Node 兼容层 `body` 是 UTF-8 字符串，非 UTF-8 字节会损坏 | 附件走 `ArrayBuffer` 响应体或 `binaryBody`，不走字符串通道 |
| 静态文件服务不支持 Range / ETag | 附件按哈希整块传输，自行分批与断点续传 |
| `request_timeout_secs`（默认 30 秒）与 `max_body_size`（默认 100MB）是 sticky globals | 每次启动都显式传入期望值 |
| `close()` 只启动 native stop 并立即返回 | 启动前 `await` 上一次 stop 完成 |
| README 未写明 Nitro Modules 版本要求与是否强制新架构 | 接入前用真机跑一次最小启动/停止用例，列为 unknown 直到验证 |

**发现**：服务类型 `_errorworkbench._tcp`。Android 用系统 NSD（`NsdManager`）配合 `MulticastLock`；iPad 阶段用 Bonjour，需在 `Info.plist` 声明 `NSLocalNetworkUsageDescription` 与 `NSBonjourServices`（只列实际使用的类型），优先调用系统 Bonjour API；自行发原始 multicast 需要 `com.apple.developer.networking.multicast` entitlement，需向 Apple 申请，不走这条路（<https://developer.apple.com/cn/documentation/technotes/tn3179-understanding-local-network-privacy>）。社区库 `react-native-zeroconf` 可统一双端发现逻辑。降级路径：手动输入 IP + 端口，用于路由器开启 AP 隔离或丢弃多播的场景。本地网络权限被拒时 iOS 会静默失败，UI 必须给出前往「设置 → 隐私与安全性 → 本地网络」的引导，不能只显示「未发现设备」。

**配对与安全**：首次配对一端展示 6 位 PIN 与二维码（含 IP、端口、设备指纹），另一端扫码或输入 PIN；用 PBKDF2 从 PIN 派生会话密钥，载荷 AES-GCM 加密；配对后签发有时效的 token，`paired_device` 记录指纹。局域网不等于可信网络，不做明文裸 HTTP。AndroidManifest 声明 `android:usesCleartextTraffic="true"` 以允许局域网 HTTP；该库不直接支持 HTTPS，机密性完全依赖应用层加密，端点路径、IP 与流量大小仍是明文。

**协议端点**：`GET /capabilities`（schema version、设备信息）、`POST /pair`、`POST /pull`（带 `since_cursor`）、`POST /push`（批量变更）、`GET /attachment/{sha256}`、`POST /attachment`。同步前先比对 `schema_migration.version`，版本不一致直接拒绝并提示两端升级，避免新旧表结构互相写入。

**冲突与完整性**：字段级 LWW 以 `(updated_at, modified_by_device_id)` 比较，设备 id 作为时钟相同情况下的确定性打破平局；`deleted_at` 墓碑保留 90 天；`review_attempt` 与 `generated_variation` 为 append-only；附件按哈希补齐、不可覆盖。每次同步前对 SQLite 做一次本地快照备份，失败可回滚；所有变更幂等，支持断点续传。

**AI 配置同步范围**：`base_url`、`model_name`、温度、Prompt 模板、启用状态默认同步；API Key 默认不同步。用户显式勾选「同步凭据」后，凭据用配对会话密钥加密传输，落到对端钥匙串。绝不写入 SQLite 或同步日志。v0.6.0 起取消两端开关，API Key 默认随数据同步，见 6.14。

**已知风险**：WiFi AP 隔离 / 访客网络导致互相不可见；多播被路由器丢弃；IPv4/IPv6 双栈地址选择；设备时钟漂移影响 LWW（用同步时的服务端时间做偏移校正）；大图片首次同步耗时，需要进度与取消；两端 App 版本不同导致 schema 不一致；`react-native-nitro-http-server` 为较新的社区库（README 记录 1.9.0 与 Unreleased 变更），需真机验证 Android 启动、二进制响应与后台恢复。

#### 6.4.1 首期实现落地与偏差

代码集中在 `src/feature/synchronization/`：`sessionCrypto.ts`（PIN、PBKDF2、AES-256-GCM）、`discovery.ts`（`react-native-zeroconf` 的 NSD 广播与扫描）、`synchronizationServer.ts`（端点 handler）、`synchronizationClient.ts`（编排）、`recordStore.ts`（记录读写与 LWW 落库）、`attachmentTransfer.ts`（附件补齐）、`entityDefinitions.ts`（实体与主键映射）。

| 设计条目 | 首期实现 | 与设计稿的差别 |
| --- | --- | --- |
| 服务发现 | `_errorworkbench._tcp` 的 NSD 广播/扫描，TXT 携带协议版本、schema 版本、随机盐、设备标识与名称；发现失败时可在同步页手动输入对端 `IPv4:端口`，先明文探测 `/capabilities` 再并入服务列表（见 6.15） | 未实现二维码配对 |
| 配对 | 协议 v2：首次六位 PIN 手动输入一次，配对成功后交换 256 位长期密钥；之后用 `derivePersistentSessionKey(secret, salt)` 免码重连，配对码与盐持久化、重启不变 | 无二维码；PIN 不再每次启动更换，清除配对时才更换；两端协议版本必须一致 |
| 载荷加密 | `POST` 请求体与响应体统一为 `{"envelope": {...}}`，`aes-256-gcm`，12 字节 nonce、16 字节 authTag，协议版本字符串作为 AAD；`GET /capabilities` 保持明文 | 与「不做明文裸 HTTP」一致，但端点路径、IP、流量大小仍明文 |
| 端点 | `GET /capabilities`、`POST /pair`、`POST /pull`、`POST /push`、`GET /attachment/{sha256}`、`POST /attachment`、`POST /inventory` | 新增 `POST /inventory` 返回附件清单，用于比对缺失哈希 |
| 同步轮次 | 两轮「拉取 → LWW 合并 → 全量推送」，`sinceCursor=0` 表示全量校准，`>0` 走 `sync_operation_log` 增量；推送始终是全量，幂等 | 未做断点续传游标持久化到对端，单次最多补齐 200 个附件，超出的提示再同步一次 |
| 时钟校正 | 配对响应给出 `serverTime - clientTime`；LWW 比较时把对端时间轴平移到本机时间轴，落库仍保留原始时间戳，避免反复同步二次偏移 | 两端各自使用自己测得的偏移，极端漂移下胜出判定可能不同，靠两轮全量交换收敛 |
| 附件 | 附件二进制以 base64 放进加密 JSON 信封，`SHA-256` 校验后按哈希寻址写入，已存在则不覆盖 | 没有走 `binaryBody` / `ArrayBuffer` 二进制通道；明文 HTTP 库的字符串通道限制由此规避，代价是约 4/3 体积膨胀 |
| 凭据同步 | `pull` / `push` 恒携带 `credentials`，配置与 API Key 默认随数据一起同步，直接写入对端钥匙串 | 取消两个开关，与设计稿的「默认不同步」相反；凭据仍不写 SQLite、不写同步日志 |
| 同步前快照 | 第一次写入非空对端数据前自动拍一份记录快照（不含附件），保留 5 份、最小间隔 5 分钟、游标未变时跳过；快照失败中止本轮同步；同步页可回滚，回滚以新时间戳重写并登记变更日志，对端随之回滚（见 6.15） | 快照是归档格式的记录集合而不是 SQLite 文件副本；附件按哈希存储、不随快照保存也不会被回滚删除 |
| 后台行为 | `useRealtimeSynchronization.ts` 前台自动启服务，打开 App / 题库变化 / 每日到点立即同步、60 秒兜底轮询，进非 active 停服务 / 停扫描 / 中止在途请求，回 active 恢复 | 仍不依赖后台保活与 `autoRestart`；同步不再需要用户每次点按钮 |

### 6.5 Android 自更新

**构建**：tag `v*` 触发 `release-android.yml`，在 `ubuntu-latest` 上装 Node 22 与 JDK 17，`npm ci`，用 `sdkmanager --channel=3` 补齐 `platforms;android-37.0`、`platforms;android-35`、`build-tools;37.0.0`、`ndk;27.1.12297006`，再执行 `bash ./gradlew assembleRelease --no-daemon --stacktrace`（RN 的 JS bundle 由 Gradle 任务自动打包进 APK）。`platforms;android-35` 是 `react-native-image-picker` 在自身 `build.gradle` 里硬编码 `compileSdkVersion 35` 的结果，它不读根项目 `ext`，缺了会在解析 `:react-native-image-picker:compileReleaseJavaWithJavac` 依赖时失败；其余库通过 `safeExtGet` / `getExtOrDefault` 读取根项目 `ext` 的 `compileSdkVersion=37`。`gradle.properties` 的 `reactNativeArchitectures` 只保留 `armeabi-v7a,arm64-v8a`，`app/build.gradle` 的 `splits.abi` 按这份列表拆包并设 `universalApk false`，输出目录是 `android/app/build/outputs/apk/release/app-<abi>-release.apk` 两个文件。两个 split 共用同一个 `versionCode`：刻意不设 `output.versionCodeOverride`，自更新靠「`versionCode` 严格递增」判断新版，给架构加偏移会让换架构安装出现版本号倒退。产出 `error-workbench-<version>-arm64-v8a.apk`（约 36 MiB）、`error-workbench-<version>-armeabi-v7a.apk`（约 27 MiB）、各自的 SHA-256 校验文件，以及一份 `version.json`（字段为 `versionCode`、`versionName`、`apkFileName`、`sha256`、`variants[]`；`variants` 每项是 `abi` / `apkFileName` / `sha256`，顶层 `apkFileName` 与 `sha256` 指向 arm64-v8a 包，供不认识 `variants` 的 v0.8.5 及更早客户端使用；tag、下载地址与资产字节数由 `/releases/latest` 响应和 asset 列表提供），一并附到 GitHub Release。打包步骤有一道闸门：任一单包超过 70 MiB 直接失败，防止 `splits.abi` 失效后悄悄退回 114 MiB 的四合一通用包。`versionCode` 取 `git rev-list --count HEAD`，严格递增。SDK 安装步骤不吞 `sdkmanager` 的错误：API 37 先试预览通道的 `platforms;android-37.0`、失败再试 `platforms;android-37`，装完逐个校验 `platforms`、`build-tools`、`ndk` 的四个目录，缺件就在该步骤以 `::error::` 报出具体包名；构建步骤失败时另跑一次 `Diagnose failed build`，打印 `ANDROID_HOME`、JDK 版本、SDK 各目录清单和 Gradle/C++ 产物路径。之前把安装输出丢进 `/dev/null` 并用 `|| true` 放行，缺件会拖到 Gradle 配置阶段才报一个与根因无关的错误。

拆包的依据是对 v0.8.5 那个 114.3 MiB 通用包的解包实测：`lib/` 下四份原生库压缩后 105.7 MiB（x86_64 29.7、x86 28.3、arm64-v8a 28.2、armeabi-v7a 19.5），占 93%；dex、assets、res 等全部非 `lib/` 内容合计只有 7.9 MiB。按 ABI 拆分是唯一能把体积降一个数量级的手段，开 R8 最多再省两三兆且有 RN 反射被裁的风险。x86 / x86_64 只有模拟器需要，本地跑模拟器用 `-PreactNativeArchitectures=x86_64` 在命令行覆盖。

**签名引导**：4 个 Secrets（`ERROR_WORKBENCH_KEYSTORE_BASE64`、`ERROR_WORKBENCH_KEYSTORE_PASSWORD`、`ERROR_WORKBENCH_KEY_ALIAS`、`ERROR_WORKBENCH_KEY_PASSWORD`）齐备时使用正式 release keystore；未配置时 workflow 打印 `::warning::` 并退化到仓库内公开的 `debug.keystore`，让首个版本无需手工配置 Secrets 即可发布。退化签名在所有后续未配置 Secrets 的构建间保持一致，因此自更新覆盖安装仍然成立，但密钥公开意味着任何人都可用同一密钥签名 APK。正式分发前必须配置 Secrets，且切换 keystore 会导致旧版本无法覆盖升级、需要卸载重装（数据会丢失），所以切换只能发生在首个正式版本之前。

**检查**：自动检查由 `src/app/useAutomaticUpdate.ts` 驱动，触发点是冷启动（等 `initializeDatabase()` 与真实 `versionCode` 就绪后）、`AppState` 回到 active、以及前台每小时唤醒。冷启动带 `startup` 标记传给 `shouldRunAutomaticCheck()`：只绕开上次成功检查后的每日间隔，每次打开 App 都做一次后台条件请求；自动检查开关仍生效，上次检查失败后的 1 小时重试窗口也不绕过。回前台与前台唤醒按 `shouldRunAutomaticCheck()` 节流，默认间隔每天一次、硬下限 30 分钟，上次失败或「有新版但网络条件不满足、下载没启动」时 1 小时重试（`awaiting-user-action` 按失败态写时间戳），否则「联网后会自动继续」会被节流吞掉。冷启动与回前台会先恢复挂起的系统下载（见下一段），没有挂起任务才进入检查流程。用户点「立即检查」传 `forced=true` 绕过开关与节流。冷启动还会先恢复落盘的「待确认安装」状态（见「确认边界」），恢复成功就不再检查。请求 `GET /repos/{owner}/{repo}/releases/latest`，携带 `If-None-Match`（ETag）做条件请求，并用 `X-GitHub-Api-Version` 固定 API 版本。`checkForApplicationUpdate()` 调原生 `supportedAbis()` 取 `Build.SUPPORTED_ABIS` 一并传给 `checkLatestRelease()`，`selectReleaseVariant()` 按设备给出的优先级顺序在 `version.json` 的 `variants` 里取第一个匹配项；元数据没有 `variants`（v0.8.5 及更早）或取不到设备架构时回落到顶层 `apkFileName` / `sha256`，有 `variants` 却一个架构都对不上时返回 `no-compatible-release`，不下发装上就崩的包。选中的资产 `size` 写进 `ReleaseInformation.apkSizeBytes`，供断点续传判断下完没有。公开仓库未认证请求限流为 60 次/小时、按 IP 计（<https://docs.github.com/zh/github-ae@latest/rest/overview/rate-limits-for-the-rest-api>），因此需要缓存与频率上限；不要在每个页面都检查。403/429 时显示「检查失败」而非「已是最新版」。配置存在 `local_automatic_*` 系列键，不参与局域网同步。

**资产域名与镜像回退**：检查更新横跨两个相互独立的域名——`api.github.com` 取 Release 列表，`github.com` 取 `version.json` 与 APK。真机实测存在前者 5/5 返回 200、后者 0/5 全部超时的网络，两台不同厂商的设备（MIUI 与 HONOR / Android 14，后者为全新安装、无 ETag 缓存）在同一 WiFi 下表现一致，而同一时刻设备 shell 里 `curl` 直连 `api.github.com` 10/10 成功，可见不是设备或 App 网络栈的问题。两步失败抛的都是 okhttp 的 `Network request failed`，因此 `checkLatestRelease()` 在消息里写明环节：「连接 api.github.com 失败：…」与「下载 version.json 失败：…」——`reason` 虽然早已分成 `network-error` 与 `metadata-invalid`，但 `automaticUpdate.ts` 只透传 `message`，不写进消息就会在界面上丢掉这个区分。

`assetMirrorPrefix`（设置键 `release_asset_mirror_prefix`，用户偏好、参与局域网同步）为空时只走直连。配置后策略是**直连优先**：先取原始地址，仅当这一步失败才用 `buildMirroredAssetUrl()` 拼出「前缀 + 完整原始 URL」（ghproxy 一类的通用形式，前缀尾部斜杠与首尾空白都会归一）再试一次；镜像取回 `version.json` 时把 `apkDownloadUrl` 一并改写成镜像地址——两者在同一域名上，没理由认为 APK 单独能通。两条都失败时消息同时带上两边的原因，避免排查时误以为另一条没试过。镜像可信与否由使用者判断：`sha256` 来自 `version.json`，而 `apkSizeBytes` 始终取自 `api.github.com` 的资产 `size`，不受镜像影响。

**自动下载**：`src/feature/update/autoUpdatePolicy.ts` 为纯策略层，`automaticUpdate.ts` 为依赖注入的编排器。默认自动下载且仅 WiFi；Android 原生 `ApkInstallerModule.getNetworkConnectionType()` 用 `ConnectivityManager` + `NetworkCapabilities` 判断 WiFi / 蜂窝 / 离线（只依赖已声明的 `ACCESS_NETWORK_STATE`），识别失败归一化为 `unknown` 并放行，避免原生模块缺失导致停摆。发现新版本且不满足下载条件时把 Release 留在设置页，由用户手动下载或「跳过此版本」；跳过只作用于该 `versionCode`，更高版本仍提醒。`downloadUpdateInForeground()` 在下载前先校验本地已存在 APK 的 SHA-256，命中则复用，避免重试时整包重下。编排器返回的 `download-result` 是下载结果而不是安装结果，下载完成停在待确认；每次检查后只回写时间戳与失败标记，不回写开关字段，防止长时间下载期间覆盖用户在设置页的新选择。

**后台下载**：`src/feature/update/updateFlow.ts` 的 `downloadApplicationUpdate()` 把自动下载与手动下载统一交给 `backgroundApkDownload.ts` 的 `downloadUpdateInBackground()`。原生 `UpdateDownloadManagerModule.kt` 提供 `enqueue` / `query` / `remove` / `supportedAbis`：`DownloadManager.Request` 用 `setDestinationInExternalFilesDir(context, "update", "<apk>")` 落到与 `RNFS.ExternalDirectoryPath/update` 一致的位置（目录给 `dirType`、`subPath` 只放文件名，否则 `/` 会被 `Uri.withAppendedPath` 编码成 `%2F`），`wifiOnly` 时 `setAllowedNetworkTypes(NETWORK_WIFI)` 让系统在切到蜂窝网络时自动暂停，`setNotificationVisibility(VISIBILITY_VISIBLE_NOTIFY_COMPLETED)` 由系统下载器显示进度与完成通知。下载在系统进程里进行，App 退到后台、锁屏或进程被回收都会继续；不需要前台服务，也不需要 `FOREGROUND_SERVICE` / `POST_NOTIFICATIONS` 授权。`src/platform/systemDownloadManager.ts` 负责桥接与状态归一化，原生模块缺失或入队失败时回退到 RNFS 前台下载。

`backgroundDownloadState.ts` 是不含原生依赖的纯状态层：`local_background_update_download` 保存 `downloadId`、`release`、`destinationSubPath`、`wifiOnly` 与 `enqueuedAt`，`local_` 前缀由 `isLocalOnlySetting()` 排除局域网同步；解析严格校验字段类型与路径前缀，拒绝坏 JSON 与路径穿越。`normalizeReleaseInformation()` 对 v0.8.6 新增的 `abi` / `apkSizeBytes` 做向后兼容补齐，升级不会丢掉在途下载。`useAutomaticUpdate.ts` 在冷启动和回前台先读挂起状态再走常规检查，同一版本直接附着既有下载（不重复入队）、换版本就取消旧任务并删掉旧文件；单次前台轮询最多等 1 小时，超时返回 `background-pending` 但保留挂起状态供下次恢复。`describeInstallationResult()` 把该状态翻译成「可以退出 App」的提示。

**传输交给系统**：`enqueue` 入队的是一个整包任务，目标直接写 `update/<包名>.apk`，App 只做入队、轮询、校验，不插手传输。断线要不要续、从哪里续、重试几次全部由 `DownloadManager` 决定（它自己记 ETag 并在重试时发 Range）。轮询返回 `failed` 或 `unknown` 时 App 不再重入队，而是 `remove()` 掉记录、删掉残包、清空 `local_background_update_download`，返回 `download-failed` 交给下一轮自动检查；`query` 本身抛错属于桥接层问题，下载未必有事，此时保留挂起状态供下次回前台重新附着。进度按 `apkSizeBytes` 上报，只有拿不到资产长度时才退回系统报的 `totalBytes`。

**为什么删掉了自写的分片续传**：v0.8.8 之前 App 自己拆分片——每轮只下 `update/<包名>.chunk.apk`，结束后调原生 `appendFile` 追加进 `update/<包名>.part.apk`，下一轮 `enqueue` 带 `rangeStart` 让原生层加 `Range: bytes=<已有字节>-`。动机是 `github.com/.../releases/download/...` 会 302 到一条约一小时过期的签名直链，断线重连必须换新直链。真机复核推翻了这个取舍：MIUI 把 AOSP 的 `DownloadThread` 换成了迅雷内核（日志里是 `DMS_XLDownloadThread`），它从续传响应的 `Content-Range: bytes 30000000-38138001/38138002` 里取**整包长度**当本次任务目标，带 `Range` 的分片永远到不了该目标，`taskstatus` 恒为 1（running）、不上报 successful，界面停在「正在后台下载更新包… 100%」；观测到 `mOriginRecvBytes:16276004` = `mDownloadSize:8138002` × 2，说明同一段被重下了两遍；再往后它干脆丢掉 `Range` 从 0 整包重下（分片文件开头变成 `PK\x03\x04`，长度一路涨到 30 MB+）。也就是说在这类 ROM 上，自写续传省下的流量最后连本带利还了回去，还附赠一次长时间假死。`Range` 请求头、`appendFile`、`chunk`/`part` 两个临时文件、停滞兜底与「只有零进展才消耗重试额度」的记账因此一并删除。不带 `Range` 的整包任务在同一台设备上一直正常。

**旧挂起状态的作废**：v0.8.8 及更早写下的 `destinationSubPath` 指向 `.chunk.apk`，那个文件只是整包的一段。新版本读到挂起状态时除了比对版本，还比对目标路径是否等于 `buildDownloadSubPath()`，对不上就当旧任务取消并删文件、重新入队整包；遗留的 `.chunk.apk` / `.part.apk` 不在清理白名单里，冷启动自然清掉。

**过时记录的作废**：`local_background_update_download` 与 `local_pending_update_confirmation` 都存在本机，App 升级或用户「跳过此版本」之后不会自动消失。`resume()` 直接拿记录里的 `release` 续下载、`restorePendingConfirmation()` 直接按记录提醒安装，两者都不核对版本，于是升级后残留的记录会下完一个旧包、再弹出一张装不上的降级确认卡。两处现在共用纯函数 `isStoredUpdateObsolete()`（`versionCode <= 已装版本` 或 `<= skippedVersionCode`），读设置的那层包成 `isStoredUpdateObsoleteNow()`：恢复待确认时命中就丢记录，挂起下载命中则由 `discardObsoletePendingDownload()` → `discardPendingBackgroundDownload()` 取消系统任务、清状态、删残包。冷启动顺序是「恢复待确认 → 作废挂起下载 → 清理目录 → 必要时 resume」，清理排在最后才好把前两步判定没用的包一起带走。

**下载目录清理**：`update/` 目录只在冷启动时清一次，由 `pruneStaleUpdateDownloads()` 算出保留名单后交给 `pruneStaleUpdateApks()` 执行，保留的只有待确认安装包与在途下载正在写的那个文件，其余 `.apk` 一律删除。采用白名单而不是「删除旧版本」，是因为按版本号猜会把正在下载的包误删。清理点选在冷启动且排在待确认状态恢复之后：恢复过程可能判定记录作废（版本已被跳过、包已损坏），那个包这时才算没用。这条链路是真机实测补上的——前台回退下载 `downloadUpdateInForeground()` 按「一个版本一个文件名」写盘，装完也不删，设备上实测堆到过 494 MiB。

**下载与确认安装**：APK 落到 `getExternalFilesDir(null)/update/`（Android 10+ 无需存储权限，卸载自动清理）；两条下载路径完成后共用 `verifyDownloadedApk()` 只算 SHA-256，返回 `ready-to-install`，绝不安装。`DownloadManager.remove()` 会删除它自己写入的文件且清理异步发生，所以后台下载成功后先经 `relocateApkForInstallation()` 把包搬到 `update/error-workbench-install.apk`（仍在 `FileProvider` 的 `external-files-path` 范围内），再 `remove()` 清系统记录，最后才校验；搬迁失败时跳过 `remove()` 并从原路径校验。已校验的安装包由 `hasVerifiedInstallableUpdateApk()` 复用，避免权限引导或重试重复下载；入队前会清掉目标路径上的残留包。

**确认边界**：下载完成、复用已校验包、回前台恢复挂起下载、手动点「下载更新包」四条路径都只返回 `ready-to-install`。`useAutomaticUpdate` 把 `DownloadedUpdate`（安装包路径 + Release）同时放在内存 state 和 `local_pending_update_confirmation` 里；设置页 GitHub 自更新分类据此渲染「立即安装 / 稍后再说」确认卡，冷启动时另有弹窗直接问一次，`updateStatus.ts` 在待确认时把徽标切成「待确认安装」并隐藏「下载更新包」按钮。只有 `confirmInstall()` 调 `installDownloadedApplicationUpdate()` → `verifyDownloadedApkAndInstall()`，重新校验 SHA-256、检查权限后 `installApk()`；全项目 `installApk()` 只有这一个上游调用链。缺少「安装未知应用」权限时确认卡保留，开启权限回来再点一次即可；校验不通过会删包并清掉确认卡。

待确认状态落在 `local_pending_update_confirmation`（`local_` 前缀排除局域网同步：另一台设备没有这个 APK 文件）。冷启动时 `restorePendingConfirmation()` 先于常规检查执行，**不受每日节流限制**，恢复前重新算一遍 SHA-256，包被清理、被替换或版本对不上就丢弃记录，用户已「跳过此版本」的也不再提醒；恢复成功本次启动就不再检查，确认卡不会被覆盖。恢复只发生在冷启动，回前台不重复恢复；弹窗信号则由两处设置：冷启动恢复成功、以及 `applyDownloadResult()` 的 `ready-to-install`（自动检查、回前台附着系统下载器、手动下载共用），包一落地就用 `Alert` 问一次是否安装，不必等下一次冷启动或翻到设置页。同一个版本在一次会话里只问一次（`promptedVersionRef`），点完「稍后再说」后复用安装包不会再打断，记录保留到下次打开 App。文案由 `pendingUpdatePrompt.ts` 生成，三个按钮（`稍后再说` / `跳过此版本` / `立即安装`）复用确认卡的 `dismissConfirmation()` / `skipRelease()` / `confirmInstall()`，因此 `installApk()` 的上游链路没有变多。持久化的是「有个包等你确认」而不是安装动作：退出 App 或进程被回收都不会自动安装，全项目 `installApk()` 仍然只有 `confirmInstall()` 一条上游链路。「稍后再说」只关本次会话的卡片、记录保留，下次打开 App 继续提醒；「立即安装」成功、校验失败、下载失败与「跳过此版本」才清掉记录。别的流程出结果时只有本次会话确有确认卡才清落盘记录，避免把「稍后再说」保留的另一份包一并抹掉；会话内「跳过此版本」与回前台恢复挂起下载都会用 `isStoredUpdateObsoleteNow()` 实时作废在途任务，不再只在冷启动判一次。

AndroidManifest 声明 `REQUEST_INSTALL_PACKAGES`，用 `FileProvider`（`exported=false`，authority 与 applicationId 一致）生成 `content://` URI，`ACTION_VIEW` + `application/vnd.android.package-archive` + `FLAG_GRANT_READ_URI_PERMISSION` 唤起系统安装器；Android 8.0+ 需引导用户授予「安装未知应用」。安装器不会在后台弹出，也不会因为回到前台自动唤起。安装动作由 `src/platform/` 下的 Android 原生模块暴露给 TS。失败降级为跳转 Release 页面手动下载。

**升级完成后自动重启**：覆盖安装杀掉原进程后，系统不会代 App 重新打开。只有 `ApkInstallerModule.install()` 成功唤起安装器后调 `UpdateRestartController.prepare()` 写 `update_restart` 本机标记（从 APK 用 `getPackageArchiveInfo()` 读目标 `versionCode`，加发起时间戳）；静态注册的 `UpdateRestartReceiver` 收 `ACTION_MY_PACKAGE_REPLACED`，`consumePendingRestart()` 一律先清标记，再按 30 分钟时间窗与「已装版本 ≥ 目标版本」判定是否真是这次自更新，adb / 应用商店覆盖安装不写标记因此不重启。`startMainActivity()` 在 API 34 以下直接 `startActivity`，API 34 起用 `PendingIntent` + `ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED`（创建方与发送方都 opt-in）经 `startIntentSender()` 启动；系统拦后台启动不抛异常，所以随后发一条固定 ID 的「更新完成」通知兜底，由 `MainApplication.onCreate()` 在 App 起来时取消。通知渠道与图标复用既有资源，Android 13+ 未授予 `POST_NOTIFICATIONS` 时静默跳过。回归见 `__tests__/updateRestart.test.ts`。

**硬约束**：更新包必须与已安装版本使用同一签名证书，否则覆盖安装失败。调试包与正式包签名不同，不能直接覆盖；更换 keystore 意味着设备必须卸载重装，本地数据会丢失。keystore 与密码只能放 GitHub Secrets，不入库（仓内 `debug.keystore` 是模板自带的公开引导密钥，不是正式签名材料）。

### 6.6 iPad 分发与更新（后续阶段）

iPadOS 不能从 GitHub Release 直接安装 IPA，必须经 App Store Connect。链路：tag `v*` 触发 `release-ipados.yml`，在 `macos-15` runner 上用 Xcode 归档 RN 工程 → `xcodebuild -exportArchive`（method `app-store-connect`）→ 用 App Store Connect API Key 上传 TestFlight（`apple-actions/upload-testflight-build` 或 fastlane pilot）。签名证书与描述文件通过 fastlane match 或手动导入，材料放 Secrets。

| 约束 | 数值/要求 | 影响 |
| --- | --- | --- |
| 内部测试人数 | 最多 100 名 App Store Connect 成员，构建上传即可测，无需 Beta 审核 | 自用分发足够 |
| 外部测试人数 | 最多 10,000 人，公开链接或邮件邀请 | 首个构建需 Beta App Review，后续同版本构建通常免复审 |
| 构建有效期 | 上传起 90 天，过期后已装版本无法打开 | 需保持发版节奏，建议不超过 60 天出一个新构建 |
| 构建号 | `CFBundleVersion` 必须严格递增，重复会被丢弃 | 用 `git rev-list --count HEAD` 或 Actions run number 生成 |
| 最低系统 | iPadOS 16 或更高（TestFlight 要求） | 目标设备需确认 |
| 账号 | Apple Developer Program 付费账号 + App Store Connect API Key | 没有账号则该链路无法实现 |

来源：<https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/>、<https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/>、<https://testflight.apple.com/>。

**App 内不做 iOS 自更新**：TestFlight 应用自身会推送新构建，测试者可开启自动更新。App 内只显示当前版本与「打开 TestFlight」入口，避免与 Android 逻辑共用导致误导。构建处理卡住时常见原因是出口合规（`ITSAppUsesNonExemptEncryption`）或隐私清单缺失，上传前在 `Info.plist` 配置好。

**CI 成本**：公开仓库在 GitHub 标准托管 runner 上 Actions 免费且不计量，包括 macOS runner；私有仓库 macOS 按约 10 倍系数消耗额度（2026 年单价约 $0.062/min）。因此仓库保持公开可直接消除构建成本（<https://cicdpipelinecost.com/github-actions-pricing>）。

### 6.7 两端更新链路对比

| 环节 | Android（首期实现） | iPad（后续阶段） |
| --- | --- | --- |
| 产物 | 签名 APK | 签名 IPA |
| 承载 | 仓库 Releases | App Store Connect / TestFlight |
| 触发 | 打 tag，GitHub Actions | 打 tag，同一条流水线的 macOS job |
| 客户端检查 | App 内调用 GitHub Releases API | 无，由 TestFlight 推送 |
| 安装动作 | App 内下载 → 系统安装器 | 测试者在 TestFlight 中点更新 |
| 用户前置条件 | 授予「安装未知应用」 | 接受 TestFlight 邀请，安装 TestFlight App |
| 有效期 | 无 | 每个构建 90 天 |
| 关键失败点 | 签名不一致、未知来源权限、API 限流 | 构建号未递增、90 天过期、签名材料失效 |

### 6.8 启动健壮性与权限边界

**启动不依赖权限**：启动路径只打开 SQLite 并建表、登记 schema 版本、读取已安装 versionCode。`INTERNET`、`ACCESS_NETWORK_STATE`、`ACCESS_WIFI_STATE`、`CHANGE_WIFI_MULTICAST_STATE` 是安装即授予的普通权限；`launchCamera` 走系统相机 Intent、`launchImageLibrary` 走系统照片选择器，不需要运行时相机授权。合并后的 Manifest 另有依赖库声明的 `USE_BIOMETRIC` / `USE_FINGERPRINT`（`react-native-keychain`）与 `READ/WRITE_EXTERNAL_STORAGE`（`react-native-fs`），App 不请求也不依赖；附件只写应用专属目录，Android 13 起外部存储读写权限已失效。需要用户在系统设置里开启的只有 `REQUEST_INSTALL_PACKAGES`（版本更新）与 Android 17 起的 `ACCESS_LOCAL_NETWORK`（局域网同步），两者都不参与首屏渲染。

**启动不因异常退出**：RN release 包默认把未捕获 JS 异常交给 `ReactHost.handleHostException` 并结束进程。`index.js` 用 `ErrorUtils.setGlobalHandler` 把异常写入 `src/app/fatalError.ts`，`src/app/Root.tsx` 订阅后渲染 `FatalErrorScreen`（错误信息、调用栈、发生时间、重试启动）；`StartupErrorBoundary` 捕获 render 与生命周期异常；`index.js` 对根组件的 require 再做一层 try/catch，bundle 加载期失败时挂载只依赖 `react-native` 的 `FatalErrorApp`。三层覆盖 bundle 加载、渲染、effect 三个阶段。

**按需引导**：`src/platform/permissions.ts` 只读检查权限状态，逐项 try/catch，不弹系统授权框。设置页 `PermissionCenter` 列出每项状态、用途与引导，从系统设置返回前台时自动重新检测；首页只在存在建议开启项时显示非阻塞提示。录入、安装、同步入口在权限不可用时给出具体引导并允许改用其它入口；`androidUpdater.ts` 把 `canInstallUnknownSources()` 的异常一律降级为 `permission-required`。

**base64 依赖边界**：`react-native-quick-crypto@1.1.10` 把 `react-native-quick-base64` 列为 peerDependency，RN autolinking 只遍历 `dependencies`，该 C++ TurboModule 不会进入 APK，运行时 `TurboModuleRegistry.getEnforcing('QuickBase64')` 抛致命异常。`metro.config.js` 把该模块名重定向到 `src/platform/base64.ts` 的纯 JS 实现（对齐 `byteLength` / `toByteArray` / `fromByteArray` / `trimBase64Padding`），`jest.config.js` 用同样的 `moduleNameMapper` 保持一致；加密能力仍由已正确注册的 Nitro 模块提供。`generateIdentifier()` 保留纯 JS 兜底，避免设备标识生成失败影响首屏。

### 6.9 云端诊断、P1 能力与 schema 2

**连通性测试**：`connectivityTest.ts` 是不依赖 React Native 的纯逻辑层，向 OpenAI 兼容 `/chat/completions` 发一条 `max_tokens=64` 的纯文本请求，不上传图片、不写业务数据、不要求模型返回业务 JSON，也不传 `temperature`（部分推理模型会拒绝该参数）。配置缺失不发网络请求；15 秒超时用 `AbortController` 主动取消。失败按配置缺失、网络不可达、超时、401、403、404、429、5xx、响应格式异常分类，设置页展示耗时、HTTP 状态、请求与返回模型、结束原因、接口地址、返回内容摘要。`cloudConfiguration.ts` 的 `inspectCloudConfiguration()` 只读检查 SQLite 配置与钥匙串凭据，供录入入口在打开相机前调用；`testConfiguredCloudModel()` 负责编排。

**响应兼容边界**：`chatCompletionContent.ts` 是连通性探测、题目结构化识别、流式讲解共用的纯解析层，负责判断响应是否为合法 chat/completions 结构，并按 `message.content` → `delta.content` → `choices[0].text` → `reasoning_content` / `reasoning` 的顺序取文字。判定连通成功的条件是「HTTP 200 + 合法候选结构」，不要求返回可见文字：Chat Completions 的 `max_tokens` 由推理与可见输出共享，推理型模型耗尽预算时会返回 `content: null` 与 `finish_reason: "length"`，此时地址、鉴权与模型路由均已验证通过。只有 HTTP 200 但响应体带 `error`、不是合法 JSON、或缺少有效 `choices[0]` 才归类为响应格式异常。流式请求的 4xx/5xx 会把响应体里的 `error.message` 带进错误提示，便于定位参数不兼容。

**schema 2**：新增 `variation_attempt`、`ai_conversation`、`ai_conversation_message` 三张带同步元数据与墓碑的表，登记进 `SYNCHRONIZED_TABLE_NAMES` 与 `entityDefinitions.ts`；`variation_attempt`、`ai_conversation_message` 归入 append-only。建表语句带 `IF NOT EXISTS`，`openDatabaseClient()` 每次冷启动执行，升级安装自动补齐，不需要数据迁移。`parseBackupArchive()` 允许 `schemaVersion <= 当前版本`，并按归档里记录的版本计算 checksum，因此 schema 1 的备份仍可导入。同步协议要求两端 `schemaVersion` 一致，混用版本会被拒绝同步。

**统计与薄弱点总结**：`statistics/dashboard.ts` 把 `review_attempt` 明细按知识点、难度、最近 14 天聚合成正确率，一道题标了多个知识点时每个知识点各记一次，空知识点归入「未标注知识点」。薄弱点总结只把聚合后的数字与标签发往云端，不上传题干、答案、图片或设备标识，结果不落库。统计内容全部平铺在首页下半部：`src/app/screens/HomeStatisticsSections.tsx` 只返回 Fragment，由 `HomeScreen` 的 `ScrollView` 承载，因此 `contentContainerStyle` 的 gap 对每一段继续生效；一行紧凑总览由不含原生依赖的 `statistics/dashboardOverview.ts` 生成，避免与首页四格指标重复。

**流式对话**：RN 的 `fetch` 不暴露 `ReadableStream`，`streamingClient.ts` 改用 `XMLHttpRequest`；设置 `onreadystatechange` 会让 RN 启用 `didReceiveNetworkIncrementalData`，`readyState === 3` 时 `responseText` 持续累加。`streamingChat.ts` 负责切 SSE 事件、抽 `delta.content`，并兼容服务端忽略 `stream:true` 时直接返回完整 JSON 的降级。会话按题目上下文绑定并持久化，可恢复历史、停止生成，中断时已生成文字作为一条助手消息保留。

**导出与题界**：`export/markdown.ts` 按知识点/难度/来源/大题/学科/学生分组输出 LaTeX 公式块与原图引用（v4 起题面写明学科与学生，缺省输出「未分类学科」「未分配学生」），`markdownExporter.ts` 把引用到的附件复制到同级 `attachments/` 目录并按当前划分限定导出范围。`capture/boundingBox.ts` 把题界坐标统一夹在 0..1 并保证框不越出图片，校对页提供 0.01 步长微调、整页重置与清除。候选题列表默认折叠成一行，只把正在编辑的题目展开成完整表单，避免多题整页识别时拉出很长的滚动区；折叠行仍可直接切换勾选并标出题界需复核的题。

### 6.10 整页录入粒度、拆分兜底与 schema 3

**两种口径**：录入页（`CaptureScreen`）在开始拍照或选图前选择 `incorrect-only`（默认，只收学生答错、有批改标记或与参考答案不一致的格子）或 `entire-page`（页面上所有可独立判分的项目，答对的也入库）。`prompts.ts` 的 `buildMultipleProblemsUserPrompt()` 把口径规则拼进用户提示，`cloudClient.structureMultipleProblems()` 作为第 4 个参数接收；云端额外返回逐题 `isIncorrect` 与整页 `groupTitle`。`splitCombinedResults()` 在「只收错题」口径下再过滤一次明确答对的项目；若模型把全部项目都标成答对，则宁可全部保留让用户在校对页取消勾选，避免整页数据被误删。后处理顺序是 `splitCombinedResults()` → `mergeNumberedRowFragments()` → `markSuspiciousBoundingBoxes()` → `attachSectionRequirements()`：先拆云端合并结果，再把编号行碎框并回整行，接着做扩框与可疑框标记，最后在 `buildCloudBatch()` 转成可编辑候选之前把大题要求补进题干（见 6.12）。

**第六版提示词**：`PROMPT_VERSION = '6'`。系统提示明确最小判分单位、表格/田字格按格拆、禁止用分号或编号把多个待答项目合并进同一 `stemText` / `answer` / `analysis`、题界必须精确框住单个格子而不是整页。第六版进一步要求题界只能是 0 到 1 的归一化小数（禁止百分比、像素、0 到 1000 整数网格），框的上下边缘要覆盖整行文字而不是只框一条下划线，并说明倾斜拍摄、透视、翻拍到上下两页时不要把页边与背面透字当成题目区域；解析与错因各一句话，减少生成耗时。用户提示按口径追加「排除答对」或「不遗漏格子」，补充文字始终拼在口径规则之后。

**第七版提示词**：`PROMPT_VERSION = '7'`。新增三件事：整页 `subject` 字段、`skippedSections` 跳过清单、逐题 `sectionTitle`。系统提示第 2、3 条把听力题与抄写题列为不录入项（「听写」不算听力；看拼音写词语、看词语写拼音、组词不是抄写），第 5 条把选择题的 A/B/C 选项明确归入题干、不得拆成独立题目，第 6 条重申倒置、横置照片的题界始终按原照片坐标系给，第 8 条说明整页只有听力题和抄写题时 `problems` 返回空数组。用户提示在口径规则之后追加可选学科列表（`listSubjectNamesForPrompt()` 从学科档案去重，空档案退回九门内置学科）与排除规则重申。

**第八版提示词**：`PROMPT_VERSION = '8'`，按离线评测的两处实测问题收紧。其一是拆分粒度：第 4 条原文「按每个格子 / 每个空拆」有歧义，`bytedance-seed/seed-2.0-mini` 把「看词语，写拼音」的 24 个词语按音节格拆成 48 道题（样本 55），61 号样本同样从 15 道膨胀到 39 道；改为「按每个待答项目拆」并补「词语下面并排的两个音节格属于同一道题，不要再按单字或单个音节拆开，「爸爸」「秋天」各算一道题」后，两个模型在 55 / 61 上都回到 24 / 15 的正确数量。其二是解析字段污染：第 10 条原来只说「各写一句话，不要长篇推导」，模型仍把「不对，我再看看」这类自我推敲写进 `analysis` 并带裸换行，整份 JSON 因控制字符与漏写引号而解析失败（样本 64）；现在明确禁止写推敲过程、禁止在字段里换行。解析层未加脏 JSON 修复：12 张样本 × 5 个模型的评测里共 9 例非法 JSON，其中 8 例是推理耗尽截断、1 例同时缺引号，字符串控制字符转义一例也救不回来，收益不足以换取那段启发式代码。

**第九版提示词**：`PROMPT_VERSION = '9'`，收紧题界。第 6 条原文「框的上下边缘要覆盖该题目整行文字」与第 4 条「按每个待答项目拆」相冲突，密集田字格上容易按行给框；实测 `bytedance-seed/seed-2.0-mini` 在一张语文词语过关测上给的橙框偏高且跨行，右上框同时框住「江南」「天气」两道题。现在要求上下边缘贴住该项目的格子外沿、不框到上下相邻行或左右相邻列，并给出「四列四行逐格给框」的例子。图片参数同时从长边 1400px / 0.7 提到 1600px / 0.8，保住格子边框。这一版把框收紧成「只框待答格子」，真机与真值框评测随后发现题干被排除，由第十版改回整题口径。

**规则兜底**：`artificial_intelligence/recognitionFilters.ts` 是不 import 原生模块的纯逻辑层。`classifyExcludedProblem()` 按大题标题与题干做正则判定，`LISTENING_SECTION_PATTERN` 覆盖「听录音 / 听音 / 听一听 / 听力 / 听对话 / 听短文 / 听句子 / 听后」与英文 `listen(ing)`，`COPYING_PATTERN` 覆盖「抄写 / 抄一抄 / 照抄 / 描红 / 描一描 / 临写 / 临摹」与 `copy`；两者都刻意不匹配「听写」「组词」「看拼音写词语」。`excludeListeningAndCopyingProblems()` 先把模型自报的 `skippedSections` 用 `parseSkippedSections()` 归一（理由只保留 `listening` / `copying`，非法条目丢弃），再按规则剔掉漏判的题目，最后用 `mergeSkippedSections()` 合并同标题同理由的条目累加 `itemCount`。`describeSkippedSections()` 生成校对页的中文说明。

**空批次不是失败**：两种空结果都不再按识别失败处理。其一，整页只有听力题或抄写题时 `capturePipeline.ts` 在 `results.length === 0 && summary.skippedSections.length > 0` 分支返回带 `notice` 的手动批次，保留识别出的学科与跳过清单。其二，「只收错题」口径下整页全对时模型会返回合法 JSON 但 `problems: []`，`cloudClient.structureMultipleProblems()` 只在 `scope !== 'incorrect-only'` 时才抛 `response-shape-invalid`，管线按口径给出「这一页没有找到答错或有批改标记的题目……或改用「整页全部」重新识别」。离线评测里 12 张样本有 5 张在只收错题口径下命中这一路径（54、56、61、63、64），旧实现会把它们全部当成云端识别失败。`allowManualFallback` 为 false 的快速录入路径仍抛 `CaptureError`。

**学科识别**：`capture/subjectRecognition.ts` 是不含原生依赖的纯逻辑层。`normalizeRecognizedSubject()` 去掉「学科：」前缀、括号里的年级说明、引号与句末标点，截断到 20 字；`resolveRecognizedSubjectId()` 按同名 → 同规范名 → 唯一包含关系对到学科档案（`SUBJECT_ALIASES` 含语文/数学/英语/物理/化学/生物/历史/地理/政治/科学及英文与「道德与法治」等常见写法），多个候选同时命中时返回 `null` 交给用户在核对时手选。`describeSubjectRecognition()` 生成校对页「整批归属」下方的说明，匹配失败时明确提示档案里没有对应项。`capturePipeline` 的 `resolveBatchSubjectId()` 在匹配失败时保留 `assignment.subjectId`，不会因为模型乱填而把整批挂到空学科。

**自动拆分兜底**：`capture/problemSplitting.ts` 是纯逻辑层。云端仍返回「看词语，写拼音（错题）：站立；木头；组词」时，`extractProblemItems()` 取冒号前部分作为共同前缀，按分号、编号行、换行切出并列项；`splitParallelItems()` 按同样数量切答案与解析，答案片段里的词名前缀（`站立：zhàn lì`）会在与对应题目一致时去掉；数量对不上时宁可留空，不把整段重复分配给每一题。`distributeBoundingBoxes()` 把原框纵向等分，所有拆出来的候选都带 `boundingBoxIsEstimated: true`，校对页提示重新拖框。自动拆分**不认顿号**，避免误切选择题选项；用户在校对页主动点「拆分此候选」时才允许按顿号切。并列项超过 40 个或共同前缀超过 120 字时不拆。

**schema 3 两级模型**：`problem` 增加 `parent_problem_id TEXT` 与 `is_group INTEGER NOT NULL DEFAULT 0`。`CREATE TABLE IF NOT EXISTS` 只对新库生效；`openDatabaseClient()` 每次冷启动用 `PRAGMA table_info(problem)` 判断后执行 `COLUMN_MIGRATIONS` 的 `ALTER TABLE`，`POST_MIGRATION_STATEMENTS` 里的 `index_problem_parent` 必须在 ALTER 之后创建，否则旧库会直接报「列不存在」。`entityDefinitions.ts` 的 `problem` 同步字段加入两列；`normalizeLegacyBackupRecords()` 在校验和通过之后给 schema < 4 归档的 `problem` 记录补 `parent_problem_id: null` 与 `is_group: 0`（schema 1 / 2）、以及 `subject_id: null` 与 `student_id: 'default-student'`（schema 1 / 2 / 3），避免 `writeRecord()` 因缺字段拒绝导入；当前归一化阈值为 5，schema < 5 的 `student` / `subject` 记录还要补 v5 外观列，详见 6.13。同步协议仍要求两端 `schemaVersion` 一致。

**大题不参与复习**：`insertProblem({ isGroup: true })` 不写 `review_schedule`，也不写对应的本地变更日志。`countProblems()`、`getWorkbenchStatistics()` 的掌握度分布、`searchProblems()` 默认、`listDueReviewProblems()` 都排除大题；`countDueReviews()` 只数 `review_schedule`，天然不受影响。错题库可通过「显示大题分组」把大题列入结果，`getProblemById()` 返回 `parentGroupTitle` 与 `childProblems` 供详情页展示。

**落库顺序**：`commitProblemCandidates()` 先插入所有 `isGroup` 候选，建立 `localIdentifier → 真实 problem id` 映射；云端给了 `groupTitle` 且没有手动大题、小题数不少于 2 时自动补建一条大题；最后插入小题并写入 `parent_problem_id`。大题与小题共用同一张原图附件，大题用整页框，小题用各自题界。

### 6.11 识别等待控制与题界坐标系

**等待链路**：`App.tsx` 的 `handleCapture()` 为每次云端识别创建一个 `AbortController`，把 `signal` 经 `buildCloudRequestOptions(signal)` → `captureProblemCandidates()` → `cloudClient.requestChatCompletion()` 传到带图请求的 `postCloudImageRequest()` 或纯文本请求的 `fetch`。内部超时定时器与用户取消共用一个 controller：取消时抛 `CloudRequestError('cancelled')`，识别阶段超时抛 `CloudRequestError('timeout')`，上传阶段超时抛 `CloudRequestError('upload-timeout')`，三者都与普通网络错误区分开。录入页的计时由 `captureTimerStartedAt` 驱动：拍照 / 选图阶段为 null，只显示阶段文案；照片就绪后 `captureProblemCandidates()` 的 `onImageReady` 回调把本次 `options.timeoutMilliseconds` 回传给 `App.tsx`，同时置 `capturePhase='cloud'`、记启动时间、把秒数存进 `captureTimeoutSeconds`，界面每秒刷新「已用时 N 秒 · 上限 M 秒」与进度条并给出「取消识别」。上限与这次云端调用同源，不再由 `CaptureScreen` 挂载时另读设置快照；`capturePhase` 区分打开相机 / 相册与云端识别两个阶段，阶段文案、进度换算由 `src/app/captureEntry.ts` 的 `describeCapturePhase()` / `computeCaptureProgress()` / `describeCaptureElapsed()` 给出。识别中的状态只显示在录入页，不再写进全局提示条，首页也不再有任何识别中的状态。

**两阶段超时**：`fetch` 不暴露请求体发送进度，识别超时原来从「请求发出」起算，慢网络下上传 base64 图片会吃掉模型推理的预算。`cloudImageUploadRequest.ts` 改用平台的 `XMLHttpRequest`：Android `NetworkingModule.kt` 用 `ProgressRequestBody` 包住每个请求体，写满 `contentLength` 时必发一次 `didSendNetworkData`，`XMLHttpRequest.js` 的 `__didUploadProgress()` 把它 dispatch 成 `upload` 的 `progress` 事件；`isUploadCompleteProgress()` 只认 `lengthComputable && total > 0 && loaded >= total`，响应头到达（`readyState >= 2`）再兜一次底，避免只发中途进度的运行环境让识别计时永远不启动。`cloudClient.ts` 的 `handleUploadComplete()` 清掉上传阶段的计时器，再用同一份 `timeoutMilliseconds` 重新起识别计时，重复事件由 `recognitionStarted` 挡住；纯文本请求没有上传阶段，计时立刻开始。没有平台 XHR 实现的运行环境（含 Node 测试环境）退化为 `fetch`，按请求发出时起算。录入页的「已用时 / 上限 / 进度」从照片就绪起算，上限取同一个 `options.timeoutMilliseconds`，含上传阶段但不含打开相机与选图；两阶段各拿满这一上限，所以界面进度到 100% 后仍可能在上传等待或等模型返回，文案已写明。重新识别复用已有照片时不传 `onImageReady`，校对页也不显示这套计时。

**录入页**：首页只有一个「录入错题」按钮，调用 `onOpenCapture()`，`App.tsx` 的 `handleOpenCapture()` 压入 `{ kind: 'capture' }` 路由（覆盖层，不显示顶栏与底部导航）。`CaptureScreen` 用 `readLastCaptureMethod()` 默认选中上次用的方式（`local_capture_method`，默认拍照），切换时 `saveLastCaptureMethod()` 写回；识别范围只在拍照 / 相册两种云端方式下显示，上次选择由 `capturePreferences.ts` 的 `readLastCaptureScope()` / `saveLastCaptureScope()` 读写 `local_capture_scope`。页面挂载时只读调用一次 `inspectCloudConfiguration()`，未配置时显示警告条与「去设置 AI 设置」（会先中止进行中的识别再切到设置 tab）。开始按钮调用 `handleStartCapture(method, scope)`：`manual` 走 `handleManualCapture()`，其余走 `handleCapture()`。`openCaptureReview()` 只在栈顶仍是录入页时压入校对页，所以校对页叠在录入页之上、返回回到录入页；提交后 `switchToTab('library')` 一次清掉两层。离开录入页时，`goBack()` 与全局 `hardwareBackPress` 都先经 `abortCaptureWhenLeaving()`：弹出的是 `capture` 或 `capture-review` 路由且有在途请求就 `abort()`，不写入任何题目。`shouldShowGlobalMessage()` 让全局提示条在录入页例外可见，打开相机失败、识别失败与「已取消识别」能直接显示在录入页上方。

**单次请求**：`captureProblemCandidates()` 以前在多题请求失败时无条件再发一次单题请求，且两次都用同样的 60 秒上限，超时场景下最坏等待翻倍。现在只有 `response-not-json` / `response-shape-invalid` 这类「服务返回了内容但格式不兼容」才重试一次，且把这次重试的超时压到 20 秒；超时、网络中断、401/403、用户取消都直接保留照片退回手动录入。`IMAGE_PICKER_OPTIONS` 用长边 1600px、质量 0.8：密集田字格在低分辨率下边框容易糊在一起，小模型给的归一化题界会偏大或跨行，保住格子边框比省一点上传体积更重要；坐标是归一化的，改参数不影响题界。识别上限由 `capturePreferences.ts` 读写 `local_capture_timeout_seconds`（30 / 60 / 120 / 180 秒，默认 60 秒，`local_` 前缀不参与局域网同步），设置页可选，上传阶段与识别阶段各读一次同一个值；`upload-timeout` 与 `timeout` 都不进入 `isFormatOnlyCloudError()`，不触发单题重试。

**坐标系**：`capture/imageDisplay.ts` 的 `computeImageDisplayLayout()` 返回等比布局（高度受 200～600 约束时宽度一起缩放），校对页与详情页都把 `<Image>` 设成 `width/height: '100%'` 铺满同一个 `cropSurface`，题界叠图与 `PanResponder` 也用这个容器；外层 `imageSurfaceFrame` 只测可用宽度并居中，容器自己的 `onLayout` 继续供手势换算，避免测量与布局互相反馈。旧实现图片固定 240dp 高、容器固定 260dp 高，详情页还用 `resizeMode="contain"` 留白，同一个 `y=0.8` 在照片与框上落在不同像素位置，越靠下偏差越大；后来只夹高度而把宽度留在 100%，带 EXIF 方向的照片仍会被 `stretch` 非等比拉伸。`computeImageDisplayHeight()` 只保留给没有题界的图片卡片（空白题图）。

**详情页题图裁切**：整页等比显示时题界内那一行字只有几十像素高，用户看到的就是「插图模糊」。`src/feature/image_viewer/detailImageCrop.ts` 是不含原生依赖的纯逻辑层，`computeDetailImageCropLayout()` 给出 `cropBox`（含上下文的归一化窗口）、`frame`（容器宽高）、`image`（整图渲染尺寸与偏移，复用 `computeThumbnailLayout()`）和 `boundingBoxPosition`（题界在容器内的百分比）。横向窗口宽是题界宽的 `1 + 2 × DETAIL_IMAGE_HORIZONTAL_CONTEXT_RATIO = 1.24` 倍并夹在 0..1，图片渲染比例由「窗口正好铺满容器宽度」确定；容器高度取题界显示高的 `1 + 2 × DETAIL_IMAGE_VERTICAL_CONTEXT_RATIO = 3.4` 倍、夹 160～600，再反推窗口高度，因此窗口与容器始终等比、不留空白带。题界贴边时窗口原点夹在 `0..1-cropExtent`，橙框百分比按实际窗口原点换算，与 `image.left/top + 归一化坐标 × image.width/height` 算出的像素位置严格一致（见 `__tests__/detailImageCrop.test.ts`）。`ProblemDetailScreen` 默认用这份布局，整张图片以 `detailCropImage` 绝对定位渲染、容器 `overflow: hidden` 裁切；没有题界或读不到原图尺寸时回落到 `computeImageDisplayLayout()`，`showEntireImage` 切换两种视图，`Image` 的 `source`、`resizeMode` 与入库尺寸来源都不变。

**尺寸同源**：校对页用 `CapturedImageAsset.width/height`（image picker 报告），详情页曾用 `Image.getSize(file://)`；两者对带 EXIF 方向的照片可能不一致。现在 `insertProblem()` 把 `batch.asset.width/height` 写进 `attachment.width/height`（`INSERT OR IGNORE` 之外再补一条 `UPDATE ... WHERE width IS NULL AND height IS NULL`，覆盖同图重复录入的旧行），`getProblemById()` 带出到 `ProblemAttachmentRecord`，详情页的 `resolveAttachmentImageSize()` 优先用入库尺寸、只在旧附件为 null 时回退 `Image.getSize`。`AttachmentDescriptor` 与 `AttachmentInventoryResponse` 的可选 `width`/`height` 让局域网同步与单文件备份把同一份尺寸传到对端，`writeAttachmentPayload()` 注册附件行时一并写入；旧版本忽略这两个可选字段，不参与 schema 版本协商。回归见 `__tests__/imageDisplayConsistency.test.ts`。

**坐标制式容错**：`artificial_intelligence/boundingBoxNormalization.ts` 按数量级判断云端返回的题界：0 到 1（允许轻微越界后 clamp）、百分比按 100、0 到 1000 网格按 1000、超过 1000 且有原图尺寸时按像素除以宽高；判断不了就返回 `null`，不再像旧 `requireBoundingBox()` 那样把大于 1 的值一律截到 1、把框画到右下角。`pickProblemImage()` 把 `react-native-image-picker` 返回的 `width` / `height` 带进 `CapturedImageAsset` 与 `ProblemImageInput`，供像素换算与按原图比例显示。

**题界精度后处理**：`capture/boundingBoxValidation.ts` 是不含原生依赖的纯逻辑层，`MAXIMUM_REASONABLE_BOX_AREA = 0.06`、`MAXIMUM_BOX_OVERLAP_RATIO = 0.25`。`findSuspiciousBoundingBoxIndexes()` 标出面积超过整页 6% 或与另一框重叠超过较小框 25% 的框；`capturePipeline.ts` 的 `markSuspiciousBoundingBoxes()` 在 `splitCombinedResults()` 之后把它们置为 `boundingBoxIsEstimated`，与自动拆分的估算框共用同一标记。只标记、不改坐标、不丢弃题目，校对页提示「重画题界」在照片上拖一次即可修正，避免用启发式去猜正确框。`cloudClient.ts` 在「云端给了值但归一化后为 null」时也置同一标记，让校对页说明丢框原因而不是静默少一个框；用户清除、微调、重置整页或重画题界之后标记一并清掉，拖拽坐标先夹回照片容器，避免越界值在下游被 clamp 成整页框。`__tests__/boundingBoxValidation.test.ts` 锁住阈值、null 框、接入点与这些出站清理。

**第十版提示词**：`PROMPT_VERSION = '10'`，把题界口径从「只框待答格子」改回「题干与待答格子一起包进同一个框」。第 6 条对两种版式分别举例：四列四行的「看拼音，写词语」上方一行拼音是题干、下方田字格是答题区；「看词语，写拼音」上方拼音格是答题区、下方词语是题干；并明确「只框答题格而把题干留在外面同样算错」。`structure_multiple_problems` 的逐格给框、不跨行不跨列、归一化小数坐标等约束保留。样本 51 的 25 题真值框上，`qwen4-35b-a3b` 的题干覆盖率从第九版的 0 提到 0.7738、平均 IoU 从 0.5095 提到 0.8006。已入库结果靠 `prompt_version` 区分口径。

**第十一版提示词与题型标签**：`PROMPT_VERSION = '11'` 在单题与多题两段提示词里都新增逐题 `questionType`，要求从「选择题、填空题、判断题、计算题、应用题、解答题、其它题型」里选一个、每个 `problem` 都给。`src/feature/artificial_intelligence/questionType.ts` 是不含原生依赖的纯逻辑层：`normalizeQuestionType()` 收敛英文枚举、中文标签与常见别名（单选题 / 看拼音写词语 / 解决问题等），认不出或缺失返回 `null`；`describeQuestionType()` 统一显示「未标注题型」。链路是 `cloudClient.ts` 的 `mapStructuredProblemResult()` 归一化 → `StructuredProblemResult` → `ProblemCandidateResult` → `EditableProblemCandidate`（校对页可用 chips 逐题改，折叠行也显示标签）→ `insertProblem()` 写 `problem.question_type`（schema 7 的可空列，纳入 `COLUMN_MIGRATIONS` 与 `index_problem_question_type`）→ `searchProblems()` SELECT 带出，同步 `fieldColumns` 与旧备份补齐跟着走。手动录入与旧题为 `null`，不从题干规则临时推断题型。回归见 `__tests__/questionType.test.ts`。

**第十二版提示词与编号小题整行**：`PROMPT_VERSION = '12'`，修的是真机截图里「3. 找规律填数」下 (1)~(4) 四行被拆成十来个只框单个数字或空格的碎框。第 4 条把「带编号的小题以一整行为一道题」写成优先于「按每个待答项目拆」的例外：同一编号行里的多个数字、空格、下划线都属于同一题干，只给一个 `problem` 和一个框，并给出「(1) 8、9、__、12、__ 是一道找规律填数题，不是五道题」的例子；第 5 条把禁止合并的对象收紧为不同词语、不同编号小题或不同待答项目，明确同一编号行的空格写在一起不算合并多个项目；第 6 条要求编号行的框左右贴住该行外沿、把题号与所有空格一起框进来，禁止只框单个数字或单个空格。田字格、方格、词语格逐格给框与不跨行不跨列的口径不变。

**编号行碎框本地合并**：`capture/numberedRowMerging.ts` 是不含原生依赖的纯逻辑层，`mergeNumberedRowFragments()` 接在 `capturePipeline.ts` 的 `splitCombinedResults()` 之后、`markSuspiciousBoundingBoxes()` 之前（合并后的整行框照样会走可疑框标记与扩框）。按 `sectionTitle` 分组，锚是题干开头 16 个字符内含括号编号「(1)」「（1）」或行首「1.」「1)」且有题界的候选；行首编号刻意不认「1、」，因为数列题干「8、9、__、12」以顿号连接数字，极易被误判成行号。碎片是题干非空且不超过 40 字符、有题界的其余候选；同组至少 1 个锚和 2 个碎片才启用。`isSameNumberedRow()` 要求两框中心纵向差不超过较高框高度的 `NUMBERED_ROW_VERTICAL_TOLERANCE_RATIO = 0.6` 倍、碎片中心不得比锚左边缘再向左超过 0.02、且碎片左边缘不超过 `anchor.x + NUMBERED_ROW_HORIZONTAL_SPAN = 0.85`；多个锚同时命中时按纵向距离、再按水平距离取最近。`mergeRow()` 按版面 x 排序拼接题干、LaTeX、答案（分号）、解析、错因、知识点与题型，答错状态按「有 true 即 true、全 false 才 false、否则 null」收敛，题界取并集夹回 0..1 并置 `boundingBoxIsEstimated = true`；输出保留锚在原数组中的位置。没有编号锚、碎片不足、跨行、跨大题、长段落或没有题界时原样返回，避免把田字格与口算算式按行合并。回归见 `__tests__/numberedRowMerging.test.ts`（含真机截图四行碎框复刻与提示词接线）。

**大题要求补进题干**：`capture/sectionRequirement.ts` 是不含原生依赖的纯逻辑层，解决出卷题目只剩「(4) __，17，15，__」这类子题信息的问题。云端多题响应里逐题的 `sectionTitle` 与整页 `groupTitle` 一直都在，但 `createEditableCandidate()` 只把 `stemText` 转成候选，`sectionTitle` 仅用于 `recognitionFilters.ts` 剔除听力/抄写题、`numberedRowMerging.ts` 按大题分组、`boundingBoxExpansion.ts` 判断题干在格子哪一侧，从未落进 `problem.stem_text`；`printDocument.ts` 读的就是这一列，所以卷面上看不到「3. 找规律填数」。`attachSectionRequirements()` 接在 `markSuspiciousBoundingBoxes()` 之后、`buildCloudBatch()` 里 `results.map(createEditableCandidate)` 之前，只改 `stemText`，`SECTION_REQUIREMENT_MAXIMUM_LENGTH = 120` 截断标题、去掉尾随标点，并由 `stripSectionTitleNumber()` 去掉「1.」「一、」「(1)」这类大题编号；`resolveSectionRequirement()` 取本题 `sectionTitle`，为空回落 `groupTitle`；`attachSectionRequirementToStemText()` 在题干为空、题干已含该标题或两者相同时原样返回，否则按 `SECTION_REQUIREMENT_SEPARATOR = '\n'` 拼成两行「大题要求」与「子题题干」，不再有冒号。子题题干里的编号不清理，`numberedRowMerging.ts` 仍靠它判定整行锚；第十三版提示词也要求 `sectionTitle` 不带大题编号，但本地仍兜底。换行会被 `problemSplitting.ts` 的 `splitBySeparator()` 当并列项，所以 `separateSectionRequirementLine()` 先剥掉要求行（第一行 ≤120 字、不含分号、后面还有内容才认；顿号不排除，大题标题常带顿号）：校对页 `canSplit` 只对 `body` 调 `extractProblemItems()`，`splitEditableCandidate()` 同样在剥离后拆分、再把要求行作为共同前缀补回每一道小题，避免把大题要求拆成独立题目。`groupTitle` 自动建大题分组的逻辑不变；题干变长会让 `countFigureSizingCharacters()` 统计的字符数上升，组卷 `auto` 档按字数把题图略缩小，这是预期行为。回归见 `__tests__/sectionRequirement.test.ts`。

**第十三版提示词与公式清退**：`PROMPT_VERSION = '13'`，两个结构提示词都删掉 `stemLatex` 字段，要求 `sectionTitle` 不带大题编号、数学公式直接写普通文本，不再输出 LaTeX 与 `$` / `$$` 定界符；`EXPLAIN_SOLUTION`、`GENERATE_VARIATIONS` 与 `streamingChat` 的公式要求同步改为普通文本。`cloudClient.ts` 的 `mapStructuredProblemResult()` 把旧模型或缓存响应里仍带的 `stemLatex` 一律置空，`createEditableCandidate()` 也只给空串；`problem.stem_latex` 列、`entityDefinitions.ts` 同步字段、`EditableProblemFields` 与备份兼容全部保留，不升 schema，两端 `schemaVersion` 仍是 9。展示层不读这一列：详情页「题干」只读 `stemText`、编辑页删掉「题干公式（LaTeX）」输入框并在保存时把该列清空，`printDocument.ts` 的 `renderStem()` 不再输出 latex 块、`countFigureSizingCharacters()` 只统计题干与答案，`markdown.ts` 不再写 latex 代码块。`repository.ts` 的 `cleanLegacyStemTexts()` 由 `initializeDatabase()` 每次冷启动调用：WHERE 只捞仍含全角冒号或非空 `stem_latex` 的题目，用 `cleanLegacyStemText()` 做确定性清洗（去题号、冒号换换行、清空公式列），事务内同时更新 `updated_at` / `modified_by_device_id` / `version`，事务外对每条登记 `logLocalChange('problem', id)`，让配对设备按 LWW 收敛；清洗后不再命中 WHERE，重复冷启动不会重复写。半角冒号、冒号前含分号、超长标题或本来就有换行的题干不动，App 启动提示清洗条数。回归见 `__tests__/stemTextCleanup.test.ts`。

**题界题干补全**：第九版提示词要求「只框住待答格子」，模型严格执行后，样本 51 的 25 个框一个都没框到题干，真机截图里上半 9 框含词语、下半 16 框不含拼音，同页出现两种口径。`prompts.ts` 第十版把口径改成「题干与待答格子一起框」，并对两种版式分别举例；`capture/boundingBoxExpansion.ts` 是不含原生依赖的纯逻辑兜底：`describeStemSide()` 按 `sectionTitle` 判断题干在答题格上方（`看拼音`）还是下方（`写拼音`），`capturePipeline.ts` 按这个方向分组调用 `expandDenseBoundingBoxes()`。判定为规则密集网格需要至少 6 个框、中位框高不超过 0.12、且有一半以上的框能找到同列上下邻居；框高小于同列行距 72% 才认为漏了题干，扩展量取「行距 × 72% − 当前框高」，每侧最多吃相邻间隙的 45%，另一侧只补 15% 容差，扩后按 `MAXIMUM_REASONABLE_BOX_AREA` 与 `MAXIMUM_BOX_OVERLAP_RATIO` 校验，不过就回退到原框并加入 `unfixableIndexes`，由 `markSuspiciousBoundingBoxes()` 标成需要复核。间隙一律从原框计算，避免先扩的框吃掉后扩框的空间；回退只会缩小框，不会新增重叠。`__tests__/boundingBoxExpansion.test.ts` 锁住网格判定、方向、不跨行与 null 框。

**离线题界评测**：`scripts/evaluate_bounding_boxes.py` 从 `prompts.ts` 读 `PROMPT_VERSION` 与两段提示词、从 `capturePipeline.ts` 读图片参数，复刻 `normalizeCloudBoundingBox()`、可疑框判定与 `boundingBoxExpansion.ts` 的分组扩框，请求体与 `cloudClient.ts` 对齐；第十二版起还复刻 `numberedRowMerging.ts` 的编号行碎框合并，输出 `mergedFragmentCount`，让报告里的题目数与 App 校对页一致；把 `samples/` 里的原始照片按同一参数缩放后逐个模型请求，输出题目数、可疑框数、面积中位数与最大值、耗时与 token 用量到 `bounding-box-report.json`。样本与报告由 `.gitignore` 排除，`OPENROUTER_API_KEY` 只从环境变量读。第八版提示词那轮离线评测未覆盖题界精度，`seed2mini` 的跨行框正是由真机截图发现的，因此这一轮补上可比对的口径。实测结果见 README「题界精度实测」：整页口径下 `qwen4-35b-a3b` 与 `kimi-k3.1-pro` 在三张样本上都给足题数且没有可疑框，`seed-2.0-mini` 的框面积与高度约为前两者两倍，在密集格样本有 6 个可疑框、在倒置样本少给 3 题并有 4 个可疑框；只收错题口径下 `qwen4-35b-a3b` 仍偏保守。可疑框是面积/重叠的启发式阈值，那一轮样本没有人工标注真值框，不给 IoU 或像素精度；真机截图随后证实 0 可疑框并不代表框准。`scripts/bounding_box_ground_truth.json` 给样本 51 标了 25 个整题真值框与 25 个题干区域，`--ground-truth` 额外输出贪心最大 IoU 匹配后的平均 IoU、真值框覆盖率、题干覆盖率，以及按 App 扩框复刻后的同组指标。第十版实测见 README「题界真值框评测」：第九版 qwen 的题干覆盖率是 0、IoU 0.5095，安全扩框后分别到 0.3327 与 0.6826；第十版 qwen 与 `kimi-k3.1-pro` 的题干覆盖率约 0.77、IoU 约 0.77～0.80，`seed-2.0-mini` 有 6 个可疑框、只有 24 框能匹配真值。第十版三个模型的框已占满行距，扩框不再触发。真值只覆盖一页正向拍摄的样本，未覆盖倒置、横置、透视拍摄。

**人工重框**：校对页每道候选仍有「重画题界」「清除题界」。点「重画题界」进入 `BoundingBoxDrawMode = { kind: 'redraw', targetIdentifier }`，下一次在照片上拖拽替换该题的 `boundingBox` 并清掉「估算」标记，题干、答案、解析全部保留；不需要删除候选再重新填写。倾斜或翻拍照片里视觉模型定位本身不精确，这一步是必需的兜底，不承诺自动题界等于版面还原。

**拖拽模式与删除框**：`capture/boundingBoxInteraction.ts` 是不含原生依赖的纯逻辑层，导出三态 `BoundingBoxDrawMode`（`off` / `add` / `redraw`）、`isBoundingBoxDrawingEnabled()`、`isDrawnBoxLargeEnough()`（宽 ≥ 0.03 且高 ≥ 0.02 才接受）、`describeBoundingBoxDrawMode()`、`removeEditableCandidate()`。旧实现铺满照片的 `absoluteFill` 覆盖层把 `onStartShouldSetPanResponder` 与 `onMoveShouldSetPanResponder` 都设成恒 true，任何轻点或想翻页的滑动都被抢走，release 时又无条件 `createManualCandidate()`，于是在照片上滑一下就多一道空候选和一个橙框，而框本身 `pointerEvents="none"` 且没有删除入口，误触产生的框只能一直留在图上。现在 `onStartShouldSetPanResponder` 只在编辑态返回 true、`onMoveShouldSetPanResponder` 恒 false、`onPanResponderTerminationRequest` 恒 false（一次拖拽不被 `ScrollView` 夺走）；非编辑态手势交回 `ScrollView`，`off` 分支在 release 里直接返回，绝不新增候选。`add` 与 `redraw` 完成后都自动回到 `off`，框太小只给提示并保持模式。

删除入口直接放在图片上：橙框仍 `pointerEvents="none"` 只作展示，手势层之上另有一层 `pointerEvents="box-none"` 的删除按钮层，每个框右上角一颗 24dp 红色 ✕（`hitSlop` 外扩 8dp，负左边距让按钮落在框内，贴右边缘也不会被 `cropSurface` 裁掉）。点 ✕ 与候选卡底部的「删除这道题」共用 `removeEditableCandidate()`：删掉整道候选，并把挂在被删大题下的 `parentLocalIdentifier` 一并清空，避免入库时引用不存在的分组 id；反馈消息从页面最底部移到照片旁边。编辑模式下删除按钮层不渲染，避免与拖框手势冲突。`__tests__/boundingBoxInteraction.test.ts` 锁住三态判定、阈值、文案、父子关联清理与 `PanResponder` 接线。

### 6.12 界面设计系统与品牌资源

**色板与令牌**：`src/app/theme.ts` 是唯一色值来源。主色 `#6C4CF1`（深 `#5533D8`、浅底 `#F1ECFF`），`BRAND_COLORS` 里的成功 `#10B981`、警示 `#EF5350`、暖橙 `#F59E0B`、信息 `#3B82F6` 是 Logo 与图形填充色；每种语义色配一个浅底，浅底上的文字与统计数字则用加深版前景色 `#0A7353` / `#C93B3B` / `#A1600A` / `#2159C7`，因为亮色直接当小字在浅底上只有 2.0 到 3.3:1 对比度。`__tests__/designSystem.test.ts` 对两套主题的语义文字、正文、次要文字与主按钮文字断言 WCAG AA 4.5:1，并对固定深色的 `DRAWER_COLORS` 抽屉面（正文、弱化文字、状态点、选中行文字）做同样的断言。浅色画布 `#F7F7FC`、墨色文字 `#17142C`、次要文字 `#6A6585`，深色模式另有一套完整 palette（`primary` 为 `#AD99FF`）。间距 4/8/12/16/20/28，圆角 8/12/16/20/pill，字号 11 到 30，卡片与浮层两级阴影（Android 靠 `elevation`）。`src/app/styles.ts` re-export 这些令牌并保留原有 `applicationStyles` 属性名，页面无需改 import。

**组件层**：`src/app/components.tsx` 提供 `BrandLogo`、`ScreenHeader`、`PageHeader`、`CircularBackButton`、`CircularPageHeader`、`StatCard`、`Pill`、`Banner`、`ProgressBar`、`EmptyState`、`QuickAction` 与升级后的 `Card` / `ActionButton` / `ChoiceChip` / `ToggleRow`。`CircularBackButton` 是 44dp 的浅底圆形细箭头，文案只作 `accessibilityLabel`，按压反馈复用 `usePressScale()`，另有 `tone="light"` 供固定深色底的白底圆按钮使用。`CircularPageHeader` 把它与等宽占位包成一行，让标题与可选副标题居中；九个二级页/覆盖层页（录入、校对、AI 讲解、档案划分、档案编辑、组卷打印、题目详情、设置分类、局域网同步）全部用它替换原来的「整行 `ActionButton` + `PageHeader`」，主 tab 页仍保留品牌竖条页头。校对页新增 `backLabel` / `onBack`，顶部圆形箭头与底部「取消录入」都接 `goBack()`。回归见 `__tests__/circularBackButton.test.ts`。`ActionButton` 的 `secondary` 从绿色实心改为白底描边，`tone` 增加 `success` / `ghost`；新增 `trailingAccessory?: React.ReactNode`，用 `buttonTrailingAccessory` 的 `marginLeft: 'auto'` 把独立次入口顶到按钮内部右侧，次入口自己响应点击，不连带触发主按钮的 `onPress`；未显式传 `isDarkMode` 时回落到 `useColorScheme()`。`ChoiceChip` 选中态改为品牌色实心。`QuickAction` 仍保留在组件库，但首页快捷录入区移除后已无调用方。

**信息架构**：v0.4.1 时首页为品牌头 + 主录入 CTA + 四格统计 + 识别范围 + 快捷录入 + 版本更新 + 可折叠本机信息（v0.8.1 起识别范围与识别进度移到录入页）；v0.6.0 起权限、云端配置、版本更新与本机信息统一收进设置页（见 6.14）。统计内容不再单独占一个 tab，全部平铺进首页下半部的 `HomeStatisticsSections`，底部导航从五项收敛为四项（首页 / 错题库 / 复习 / 设置）；`TabKey` 只保留底部四项，`synchronization` / `dimensions` 与覆盖层一起由 `navigationStack.ts` 的路由栈承载（见下文「导航栈与 Android 返回键」），二级页可见时 `resolveHighlightedTab()` 让底部仍高亮「设置」。设置主页不再平铺内容：`settingsCategories.ts` 定义七个入口，其中五个由 `settings-category` 路由开各自的分类二级页；`ai-settings` 一个分类页收齐模型配置、凭据交换、连通性测试、去手写与识别超时，不再单列「识别设置」（`SettingsCategoryScreen.tsx` 统一壳，`src/app/screens/settings/` 下每个分类一个组件，各自读自己需要的设置），`dimensions` / `synchronization` 沿用原有页面，档案划分里点「编辑」或「新增」再叠一层 `dimension-profile-editor` 路由开独立编辑页；分类标题同一个定义供 `describeRouteLabel()` 生成返回文案。更新徽标放在主页入口上，确认卡与检查下载留在 GitHub 自更新分类页。

**导航栈与 Android 返回键**：App 是单 Activity（不引入 react-navigation），`src/app/navigationStack.ts` 用纯数据 `NavigationState { tab, stack }` 记录页面位置：底部四项是底座，二级页（`synchronization` / `dimensions` / `dimension-profile-editor` / `settings-category`）与覆盖层（`capture-review` / `problem-detail` / `ai-chat` / `dimension-drawer`）按打开顺序入栈。`topRoute()` 决定渲染哪一屏，`resolveBackAction()` 统一裁决「弹栈 → 回首页 → 二次确认退出」，`describeBackTargetLabel()` 按栈里真实的下一层生成返回按钮文案；二级页改成圆形箭头后，这份文案继续作为无障碍标签与识别中「（取消识别）」提示的来源，不再铺成整行按钮。`App.tsx` 是全项目唯一注册 `BackHandler.addEventListener('hardwareBackPress', ...)` 的地方，抽屉不再自己订阅，避免两个 handler 抢事件；系统返回键与 `AiChatScreen` / `ProblemDetailScreen` / `DimensionManagementScreen` / `SynchronizationScreen` / `CaptureReviewScreen` 的返回或取消按钮共用 `goBack()`。栈空且 `tab !== 'home'` 时先回首页；已在首页时第一次返回显示「再按一次返回键退出」并消费事件，两秒内的第二次返回才交给 `ReactActivity` 默认处理真正退出。抽屉里的「＋ 新增科目」用 `replaceTopRoute()` 把栈顶换成档案页，因此从错题库打开抽屉再进档案页，返回会回到错题库，而不是写死的设置页。`dimension-profile-editor` 带 `dimensionKind` 与可空的 `profileIdentifier`（null 表示新增），同样归入 `SECONDARY_ROUTE_KINDS`：不盖住底部导航、隐藏摘要条、高亮沿用 `state.tab`；从编辑页返回按真实来处得到「返回档案划分」，保存或删除由编辑页自己调 `onFinish()` 也就是 `goBack()` 弹栈。点底部导航用 `switchToTab()` 清栈；`shouldShowDimensionSummary()` 与 `resolveHighlightedTab()` 让摘要条与底部高亮在二级页、覆盖层、抽屉三种情况下保持一致；二级页高亮沿用 `state.tab`，因此从抽屉进档案页仍高亮打开抽屉的那个 tab，但摘要条在二级页一律隐藏。回归见 `__tests__/navigationStack.test.ts`。

首页录入只有一个整宽的大号主按钮「＋ 录入错题」，调用 `onOpenCapture()` 打开录入页。v0.8.2 之前的「拍照录入 2/3（内部右侧「▧ 选照片」胶囊）+ 手动录入 1/3」主行已合并删除，对应的 `captureActionRow` / `captureActionPrimary` / `captureActionSecondary` / `capturePhotoAccessory*` 样式与 `ActionButton` 的 `trailingAccessory` 属性一并移除。原来的快捷录入区（从相册、手动录入、快速入库、其它录入方式）整块删除，`App.tsx` 的 `handleCapture()` 也去掉 `skipReview` 分支与 `captureAndStoreAllProblems()` 调用，`capturePhase` 不再有 `quick`；底层 `captureAndStoreAllProblems()` 与其单测仍保留，只是当前没有 UI 入口。计时、进度条与取消入口都在录入页。

首页上半部保留一套四格指标（累计错题、今日待练、已掌握、今日复习），统计区开头用 `describeDashboardOverview()` 输出一行「累计作答 · 答对 · 正确率 · 涉及题目」紧凑总览，不再放第二套四格卡；`AccuracyRow` / `DayRow` 用语义色 pill + `ProgressBar` 展示知识点、难度、学科、学生与最近 14 天正确率，正确率 ≥ 85% 走绿色、60% 到 85% 走品牌紫、低于 60% 走红色；空数据用 `EmptyState`，薄弱点总结与 Markdown 导出结果用 `Banner`/`Card` 语义卡。错题库列表卡改为 pill 标签 + 题干 + 正确答案 + 掌握度摘要。`__tests__/homeInformationArchitecture.test.ts` 锁住四项导航、首页单一录入入口、快捷录入区移除、独立统计页删除与紧凑总览文案。

**品牌资源**：品牌标记「圈中的小纸片」：折角的奶油色错题纸片带「哎呀」小脸，被红笔圈像行星环一样环绕（上半圈在纸片后、下半圈在纸片前，收笔越过起笔向外散开）。`scripts/generate_brand_assets.py`（Python 3 + Pillow）是唯一来源：在 0～1 单位坐标里把纸片、折角、脸与按前后切开的锥形笔触算成多边形，再输出 `assets/brand/logo.svg`、4 倍超采样后 LANCZOS 缩小的 `logo-1024.png`、`logo-mark-1024.png`、`play-store-512.png`、`adaptive-foreground-432.png`、App 内使用的 `logo-192.png`，以及 `mipmap-mdpi` 到 `mipmap-xxxhdpi` 五档 `ic_launcher.png` / `ic_launcher_round.png`（48/72/96/144/192 px）。Android 8.0+ 走 `mipmap-anydpi-v26/` 的 adaptive icon，背景 `@color/ic_launcher_background`（`#6C4CF1`），前景 `drawable/ic_launcher_foreground.xml` 是 108dp viewport 的 vector drawable（脚本生成，按离中心最远的点缩放：红圈笔尖最远 35dp，落在 72dp 可见区内，纸片与脸在 66dp 安全区内），通知栏小图标 `drawable/ic_notification_review.xml` 也由脚本生成（单色剪影，脸用 evenOdd 镂空）。`strings.xml` 的 `app_name` 改为「错题工作台」，`styles.xml` 写入品牌 `colorPrimary` / `colorPrimaryDark` / `colorAccent`。App 内的 `BrandLogo` 直接显示 `logo-192.png`（随 Metro 打包），与启动器图标同源。

**静态预览**：`docs/ui-preview.html` 用 HTML/CSS 还原首页录入入口、错题库、首页 · 统计与导出、校对、学科与学生档案、设置分类入口、局域网同步、学科与学生抽屉、档案编辑页、更新包待确认、复习三档、组卷打印、原图查看与空白题图、每日提醒与去手写设置、录入错题十五屏与色板；第一屏是整宽的「＋ 录入错题」主按钮，第三屏是首页滚动后的统计段，去掉了原统计页头与第二套四格指标，改用一行紧凑总览；各屏 `tabbar` 都只有四项导航，第三屏高亮「首页」。第二屏顶部补上「不分组 / 按时间 / 按题型」切换与「全部展开」，题目列表按日期分组、组标题带数量与折叠箭头，展开的组下面才列题目卡。第一、二、三屏顶部带只读顶栏（圆形菜单按钮 + 当前学生 / 学科 / 同步状态，整行打开抽屉），校对屏是 overlay 不带摘要条但带「整批归属」卡，设置屏承载明文 API Key、剪贴板交换与自更新，同步屏展示实时同步状态并带返回入口，抽屉屏用遮罩 + 左侧固定深蓝面板还原含「全部 / 未分类」在内的完整切换列表，档案划分屏只摆清单、编辑 chip 与「＋ 新增学生档案 / 新增学科档案」入口，档案编辑屏（学生）单独展示修改名称、年级、备注、emoji 预设、圆形色板、当前预览、保存 / 取消 / 删除，学科编辑屏不显示年级与备注；两屏的编辑卡、抽屉学生行与顶栏都用渐变圆标示意有照片时盖住字形的头像，编辑屏另有「拍照 / 从相册选 / 移除照片」三个入口，更新包待确认屏展示「立即安装 / 稍后再说」卡片。第十二屏组卷打印补上「题图大小」自动档与三档固定值、自动规则说明、题目清单勾选与不入卷卡，A4 纸示意里的题图缩成约三成宽的小块；同屏还原复用自错题库的搜索、待复习 / 待巩固 / 已掌握、错因、排序、时间范围与分组 chips，以及带折叠箭头的组标题和「筛掉的题不入卷」说明。第五屏档案划分、第八屏抽屉与第九屏档案编辑页的头像示意补上「点有照片的头像可全屏放大」，第九屏另注明未保存的照片不放大；第十三屏原图查看示意注明档案照片复用同一查看器但不显示题界按钮。所有二级页与覆盖层示意屏统一成圆形返回箭头 + 居中标题 + 居中副标题，全屏原图查看器用白底圆按钮、录入页识别中的取消提示写在副标题里。生成脚本会把 `logo-1024.png` 以内嵌 data URI 写进页面，因此预览页是单文件自包含，脱离仓库目录、在预览面板或离线打开都能显示 Logo，无需编译 App。

**同步边界**：品牌形状存在三份手工维护的表达——`scripts/generate_brand_assets.py` 的绘制函数与 SVG 字符串、`drawable/ic_launcher_foreground.xml` 的 path、`components.tsx` 的 `BrandLogo`。改形状时三处都要改；`adaptive-foreground-432.png` 只作参考，不参与 Android 构建。

**发布边界**：改完形状先跑生成脚本，确认五档 `mipmap-*` 图标、品牌 PNG、`logo.svg` 和预览页内嵌图一起变更后提交，再在 main 的最新提交上打 tag。`versionCode` 取 tag 所在提交的 `git rev-list --count HEAD`，tag 若落后于 main，产出的 APK 会带旧图标。`GET /releases/latest` 只返回非 draft、非 prerelease 的 Release，资产上传完成前可能仍指向上一版；发布后应同时核对 `/releases/latest`、`/releases/tags/{tag}` 与 `releases/download/{tag}/version.json`，并确认 Release 上挂着 5 件资产：两个架构的 APK、两个 `.sha256` 与一份 `version.json`，且 `version.json` 的 `variants` 与实际资产名一一对应。

**安全区与状态栏**：Android 15+ / `targetSdk 36` 强制 edge-to-edge，内容默认绘制到状态栏与系统导航栏下面，`android:statusBarColor`、`setDecorFitsSystemWindows(true)` 都不再让系统替 App 预留空间。`Root.tsx` 在 `StartupErrorBoundary` 内放 `SafeAreaProvider`（`initialMetrics={initialWindowMetrics}`、`style=applicationStyles.container`），`App.tsx` 根容器换成 `react-native-safe-area-context` 的 `SafeAreaView` 并显式 `edges={['top','right','bottom','left']}`；`RNCSafeAreaView` 从 `WindowInsets` 施加 padding，顶部让品牌头避开状态栏、底部让四项导航避开系统手势条。`StatusBar barStyle` 按 `useColorScheme()` 在 `light-content` / `dark-content` 间切换，状态栏区域的背景由根容器 `palette.background` 填充。`react-native` 内置 `SafeAreaView` 只在 iOS 生效，Android 上是普通 `View`。`FatalErrorScreen` 不经过 Provider、不 import 第三方原生模块，用 `StatusBar.currentHeight`（Android）做纯 JS 顶部留白，保证原生组件异常时诊断页仍可读。`__tests__/safeAreaLayout.test.ts` 锁住这些边界。

**底部导航栏与滚动内容的下沿**：四项导航栏是布局里的固定一行（不在滚动内容之上浮动），所以滚动页滚到底时，最后一块内容紧贴栏的上沿，不需要额外避让。v0.8.5 之前栏高由 flex 撑开、没有定值，`applicationStyles.content` 又把 `paddingBottom` 写死成 48：系统字体放大时栏里的图标与标签行高跟着涨，实测栏高 183dp（1080x2400、density 420、AS2.2 默认字号的模拟器上），而 48 的底部内边距仍按原尺寸留白，导致每张滚动页的最后一块永远滚不到栏上方——设置页「保存模型配置」「复制配置到剪贴板」「从剪贴板导入配置」三个按钮完全点不到（dump 里按钮 y 从 2351 开始，而导航栏从 2154 起）。修法是给栏一个固定高度 `BOTTOM_TAB_BAR_HEIGHT = 64`（`src/app/theme.ts`），栏内图标与标签显式 `allowFontScaling={false}`（栏里只有一行图标加一行四字标签，不缩放不影响可达性），`content` 的 `paddingBottom` 改为 `BOTTOM_TAB_BAR_HEIGHT + SPACING.large`；两者从同一常量派生，改栏高不会漏改内边距。`__tests__/bottomTabBarLayout.test.ts` 静态断言这三条。

### 6.13 学科与学生划分（schema 4 / 5）

**产品口径**：「学生」是多档案 + 当前学生全局切换，不是仅作标签；首页、错题库、复习、首页统计区与 Markdown 导出默认按当前学生隔离，可切到「全部学生」；「未分配学生」仍是筛选协议里合法的值，但抽屉与校对页「整批归属」的学生选项都不再提供入口，已存下来的该值由摘要条照常翻译。「学科」复用既有 `subject` 档案表而非自由文本，`problem.subject_id` 指向档案 id。两个维度正交，可同时使用。

**schema 4**：`CREATE_TABLE_STATEMENTS` 新增 `student` 表，`problem` 建表语句加入可空的 `subject_id TEXT` / `student_id TEXT`。`COLUMN_MIGRATIONS` 追加两条 `ALTER TABLE problem ADD COLUMN`；`POST_MIGRATION_STATEMENTS` 追加 `index_problem_subject` / `index_problem_student`。`SYNCHRONIZED_TABLE_NAMES` 加入 `student`，`SynchronizedEntityName` 同步扩展，`entityDefinitions.ts` 增加 `student` 定义并把 `problem.fieldColumns` 补上两列。

**schema 5（之后升到 schema 6，见 6.15）**：`student` 增加 `avatar_emoji TEXT` / `avatar_color TEXT` / `photo_sha256 TEXT`，`subject` 增加 `icon_emoji TEXT` / `icon_color TEXT`；`COLUMN_MIGRATIONS` 追加五条对应的 `ALTER TABLE`，新库的 `CREATE TABLE` 直接带上这些列。`openDatabaseClient()` 的顺序仍是「`CREATE TABLE IF NOT EXISTS` → `PRAGMA table_info` + `ALTER` → 依赖新列的索引」，旧库冷启动先建索引会直接报列不存在。`entityDefinitions.ts` 的 `student.fieldColumns` 扩为 `id / name / grade / note / avatar_emoji / avatar_color / photo_sha256`，`subject.fieldColumns` 扩为 `id / name / grade / sort_order / icon_emoji / icon_color`（schema 9 起去掉 grade，见 6.15）；`photo_sha256` 从一开始就是同步字段，schema 8 给 `subject` 补上同名列（`ALTER TABLE subject ADD COLUMN photo_sha256 TEXT`）并扩 `subject.fieldColumns`，`normalizeLegacyBackupRecords()` 为 schema 5/6/7 归档的 subject 记录补 `null`。启用照片不必改同步协议版本（仍是 v2），但 `schemaVersion` 由 7 升到 8，两端必须同时升级才能同步。`dimensionRepository.ts` 的 `StudentProfile` / `SubjectProfile` 与四个 CRUD 的 SELECT / INSERT / UPDATE 都带上新列，外观字段必须显式传（传 `null` 表示回到按名称自动），避免只改名称时误清图标。`migrations.ts` 的 `DIMENSION_SCHEMA_VERSION` 保持 4：schema 4 → 5 只有新列，`appliedNewSchema` 为 true 但 `assignLegacyProblems` 为 false，不会重新回填旧题。

**默认档案与升级回填**：`dimensionConstants.ts` 用固定标识 `DEFAULT_STUDENT_ID = 'default-student'` 与九条 `default-subject-*` 种子，避免两台设备各自首次启动后同步出重复档案。`migrations.ts` 的 `initializeDatabase()` 调用 `ensureDefaultDimensions({ deviceIdentifier, assignLegacyProblems: appliedVersion > 0 && appliedVersion < DIMENSION_SCHEMA_VERSION })`：查存在性后 INSERT，并 `logLocalChange()` 登记；升级场景把 `student_id IS NULL` 的旧题一次性 `UPDATE` 到默认学生，同时刷新 `updated_at` / `modified_by_device_id` / `version = version + 1` 且逐题登记变更日志，保证归属能传播到对端。首次全新安装不回填，学科一律留空。`DatabaseInitializationResult.reassignedLegacyProblemCount` 供首页提示迁移结果。默认学生不再是受保护档案：它和内置学科一样可改名或软删除，`softDeleteDimensionProfile()` 不设跳过分支，列表页与编辑页都渲染删除入口。`ensureDefaultDimensions()` 用 `recordExists()` 按标识查存在性，墓碑行仍在表里，所以既不会重新 INSERT 也不会复活；新录入归属的回落改由 `captureAssignment.ts` 承担，不再依赖固定标识。

**筛选与归属分离**：`dimensionFilter.ts` 的 `DimensionSelection` 是「筛选口径」：`ALL_DIMENSIONS_SELECTION = '__all__'` 不加 WHERE，`UNCLASSIFIED_DIMENSION_SELECTION = '__unclassified__'` 生成 `IS NULL`，具体 id 生成 `column = ?`；`buildDimensionConditions(selection, tableAlias = 'p')` 统一产出 `{ conditions, parameters }`，`matchesDimensionSelection()` 给 JS 侧聚合用。`DimensionAssignment` 是「新录入归属」，只有 `subjectId / studentId` 两个可空真实 id；`src/feature/dimensions/captureAssignment.ts` 是不含原生依赖的纯逻辑层，`isRealProfileIdentifier()` 判定筛选值是否为未删除档案，`resolveCaptureStudentAssignment()` 按「当前选中的真实学生 → 列表第一个学生 → null」回落，`resolveCaptureSubjectAssignment()` 只在选中真实学科时给值。`DimensionContext.tsx` 的 `captureAssignment` 直接调 `resolveCaptureAssignment()`，绝不把 `__all__` 之类的筛选值写进数据库；一个学生都没有时新题的 `student_id` 留空，题目详情里仍可逐题指定归属。回归见 `__tests__/captureAssignment.test.ts`。

**当前选择只在本机**：`LOCAL_ACTIVE_STUDENT_SETTING_KEY = 'local_active_student_id'` / `LOCAL_ACTIVE_SUBJECT_SETTING_KEY = 'local_active_subject_id'` 存 `app_setting`，`local_` 前缀由 `isLocalOnlySetting()` 排除同步；档案本体仍是可同步实体。档案被软删除或同步移除后，当前选择自动回落到「全部」。`Root.tsx` 只在正常分支的 `SafeAreaProvider` 内包 `DimensionProvider`，fatal 分支不经过它。

**查询改造**：`countProblems(selection?)`、`countDueReviews(now, selection?)`、`getWorkbenchStatistics(selection?)`、`searchProblems({ dimension })`、`listDueReviewProblems(now, limit, selection?)` 统一接 `DimensionSelection`。`review_schedule` / `review_attempt` 本身没有归属列，统计必须 `JOIN problem p`；`searchProblems()`、`listDueReviewProblems()`、`getProblemById()`、`listReviewAttemptDetails()` 用 `LEFT JOIN subject / student` 带出名称给卡片与统计标签。`dashboard.ts` 的 `DashboardSummary` 增加 `bySubject` / `byStudent`，`buildWeakPointStatisticsText()` 只把按知识点、学科、学生、难度、日期聚合的数字发往云端，不上传题干、答案、原图或设备标识。`markdown.ts` 的 `MarkdownGrouping` 增加 `subject` / `student`，`markdownExporter.ts` 把 `dimension` 传给 `searchProblems()`，导出范围与屏幕筛选一致。

**录入链路**：`CaptureCandidateBatch` 增加 `subjectId` / `studentId`，`CaptureOptions.assignment?: DimensionAssignment` 经云端识别、手动录入、云端失败回退三条界面路径透传，`insertSelectedProblem()` 写入 `insertProblem()`。不经校对直接入库的 `captureAndStoreAllProblems()` 仍保留在 pipeline 层，但首页删掉「快速入库」后已无调用方。`CaptureReviewScreen` 可按批次改归属，`ProblemDetailScreen` 把 `subjectId` / `studentId` 并入 `EditableProblemFields` 随「保存校对结果」一起写入并同步。

**备份与同步兼容**：`normalizeLegacyBackupRecords()` 的阈值为 schema 5；`problem` 记录按 schema 1 / 2 补 v3 两列（`parent_problem_id = null`、`is_group = 0`）、按 schema 1 / 2 / 3 补 v4 两列（`subject_id = null`、`student_id = DEFAULT_STUDENT_ID`），`student` 记录补三个 v5 外观列、`subject` 记录补两个 v5 外观列（均为 `null`），schema >= 5 原样返回，已有字段不覆盖，checksum 仍按归档内记录的 `schemaVersion` 计算。补齐外观列是必需的：`recordStore.writeRecord()` 遍历 `fieldColumns` 时遇到 `undefined` 会抛出「缺少字段」，`applyIncomingRecords()` 随即将该条记为 rejected。同步协议仍要求两端 `schemaVersion` 一致，v0.6.2（schema 4）与 v0.7.0（schema 5）混用会被 `fetchCapabilities()` 拒绝。

**界面**：`DimensionSummaryBar` 在 `DIMENSION_SUMMARY_TABS = ['home', 'library', 'review']` 顶部显示，overlay 页隐藏；该常量与 `TAB_DEFINITIONS` 一起放在 `navigationStructure.ts`。它只读渲染顶栏：44dp 圆形菜单按钮（上长下短两道横线），大字当前学生，小字是当前学科图标（右上角同步状态圆点）、学科名、竖线分隔与 `describeDrawerSynchronization()` 给出的「已同步 / 待首次同步 / 仅本机 ›」，整行可点，不再放可点选的维度 chip；`DimensionAssignmentPicker` 供校对页与详情页复用；`DimensionManagementScreen` 从设置页「学科与学生」或侧滑抽屉「＋ 新增科目」进入，支持增删改与软删除（软删除保留题目上的归属 id），默认学生也可改名或删除；用 `countProblems()` 显示各档案关联题目数；学科卡片不渲染「年级 / 备注」行，编辑页的「年级（可选）」与「备注（可选）」也只对学生档案显示（schema 9 起学科已无年级）；栈顶是 `dimensions` 时 `resolveHighlightedTab()` 让底部仍高亮「设置」。

**侧滑抽屉（唯一切换入口）**：参考「家庭成员切换」与「学科抽屉」两张视觉稿，`DimensionSummaryBar` 顶栏（整行点击）打开 `src/app/DimensionDrawer.tsx`。`App.tsx` 把抽屉作为路由栈的栈顶（`isDimensionDrawerOpen()`）控制一个 `absoluteFill` + `zIndex/elevation` 覆盖层（不引入 react-navigation、Modal 或手势库），遮罩点击、右上角 ✕ 与全局返回键都走 `goBack()` 弹栈关闭；overlay 页可见时不渲染抽屉。抽屉是固定的 `DRAWER_COLORS` 深蓝品牌面，不随明暗主题变化。学生组顺序「全部学生 → 真实档案 → ＋ 新增学生」，学科组顺序「全部学科 → 真实档案 → 未分类学科 → ＋ 新增科目」，两个新增入口共用 `DrawerAddRow` 并走 `onManageDimensions`；真实档案行是圆形头像 / 带配色的 emoji + 名称，特殊值行用固定字形 `◉` / `∅` 与 `backgroundElevated` 中性底色，两类行共用一个 `DrawerChoiceRow`，选中态一致（学生行浅紫底 + 紫色描边 + 勾选，学科行整行紫色高亮）。末尾「＋ 新增科目」调 `handleManageDimensionsFromDrawer()`，用 `replaceTopRoute()` 把栈顶换成已有的档案划分页，不在抽屉里重复一套 CRUD；返回时回到打开抽屉的那个 tab。点任一行即切换当前学生 / 学科并收起抽屉。

**字段优先与展示层兜底**：`src/feature/dimensions/dimensionAppearance.ts` 是不含原生依赖的纯解析层，`resolveStudentAvatar()` / `resolveSubjectIcon()` 先读档案上的 emoji 与配色字段；`normalizeDimensionEmoji()` 去首尾空白、最多 8 个 Unicode 码点、拒绝控制字符，`normalizeDimensionColor()` 只接受 `DIMENSION_COLOR_CHOICES` 六个加深语义色，同步过来的非法值一律丢弃。字段为空或非法时回退到 `dimensionPresentation.ts` 的按名称映射：`describeStudentAvatar(name)` 取首字并按稳定哈希取底色，`describeSubjectIcon(name)` / `describeSubjectColor(name)` 给九门内置学科与常见名称固定 emoji / 稳定配色、改名后含关键词仍沿用原图标、其余自定义学科按哈希取兜底；`describeDrawerSynchronization()` 产出 `已同步` / `待首次同步` / `仅本机`。同一文件还提供 `buildStudentDrawerChoices()` / `buildSubjectDrawerChoices()` 生成抽屉的有序选项（含字形、配色、标签），学生组不含「未分配学生」；`buildStudentSummaryChoices()` 在它后面补上这一行，供只读摘要条把本机或同步残留的旧 identifier 翻成中文，`describeActiveDimensionChoice()` 是纯查找函数。摘要条与抽屉因此共用一份标签和外观解析。`DIMENSION_COLOR_CHOICES`、`DIMENSION_EMOJI_CHOICES`、`SUBJECT_ICON_BY_NAME`、`CUSTOM_SUBJECT_ICONS` 与九门学科种子统一放在 `dimensionConstants.ts`，不产生模块环。档案划分页 `DimensionManagementScreen.tsx` 只显示清单与外观圆标，点「编辑 / 新增」经 `onOpenEditor` 跳到 `src/app/screens/DimensionProfileEditorScreen.tsx`；编辑页用 `TextField` + `ChoiceChip` 预设 emoji + 圆形色板做选择并显示当前预览，提交时先由 `normalizeDimensionEmoji()` 校验非法输入、`normalizeDimensionColor()` 收敛色值再落库，保存、取消、删除后弹栈回列表。两页共用的 `ProfileInput` / `toProfileForm()` / `resolveFormAppearance()` / `AppearanceBadge` 放在 `src/app/screens/dimensionProfileForm.tsx`，`DimensionKind` 放在不依赖任何维度模块的 `dimensionConstants.ts`。回归见 `__tests__/dimensionProfileEditor.test.ts`。

**档案照片链路**：`src/feature/dimensions/profilePhoto.ts` 用 `react-native-image-picker` 的 `launchCamera()` / `launchImageLibrary()` 取图（`mediaType: 'photo'`、`includeBase64: true`、长边 512、质量 0.8），`react-native-quick-crypto` 算 SHA-256；`persistProfilePhoto()` 调 `writeAttachment()` 把内容写进 `attachments/<sha256 前两位>/<sha256>.<ext>`，再 `INSERT OR IGNORE INTO attachment` 登记 `source_type='profile-photo'`。登记后照片自动进入 `listAttachmentInventory()`，局域网同步与 `.ewbbackup` 备份按既有附件载荷通道传播，对端 `registerAttachmentRecord()` 写回清单；档案表只存 `photo_sha256`，协议 v2 与 `AttachmentDescriptor` 都不用改。`resolveProfilePhotoUri()` 按摘要查 `attachment.mime_type`，用 `buildAttachmentRelativePath()` + `resolveAttachmentAbsolutePath()` 拼 `file://` 路径；摘要由 `normalizeProfilePhotoSha256()` 只认 64 位十六进制并统一小写，非法值、清单缺行或附件尚未同步落地时返回 `null`，由 UI 回退到 emoji。编辑页把选中的图片留在 `pendingPhoto` 内存态、用 data URI 预览，只有保存时才落盘，取消编辑不产生孤儿附件；「移除照片」把 `photoSha256` 置空，四个 CRUD 显式传该字段，避免只改名称时误清照片。有照片时编辑页预览、档案划分列表卡片、侧滑抽屉学生/学科行与顶部摘要条（当前学生）共四处用 `resizeMode="cover"` 的圆形 Image 盖住字形。回归见 `__tests__/profilePhoto.test.ts`。`__tests__/dimensionPresentation.test.ts` 锁住兜底的确定性与白色首字对比度，`__tests__/dimensionAppearance.test.ts` 锁住字段优先、非法值回退、白名单与抽屉选项顺序。

**头像放大查看**：`resolveProfilePhotoAttachmentPath()` 从 `profilePhoto.ts` 抽出「按摘要查 `attachment.mime_type` → `buildAttachmentRelativePath()`」这一段，`resolveProfilePhotoUri()` 在它后面补 `resolveAttachmentAbsolutePath()` 与 `file://`，小头像与全屏查看器因此只有一处 SQL 和扩展名口径。`src/app/ProfilePhotoViewer.tsx` 的 `buildProfilePhotoViewerTarget(photoSha256, title)` 把相对路径装进 `ImageViewerTarget`，`boundingBox` 恒为 `null`、标题是档案名；`ImageViewerScreen.tsx` 在 `boundingBox === null` 时不渲染橙框、「只看本题」与题界开关，双指缩放、单指拖动、双击复位、按原图像素解码与返回键关闭都照常可用，所以复用它不必为头像另写查看器。`ProfilePhotoPressable` 只在 target 非 null 时包一层 `TouchableOpacity`（带「放大X的档案照片」无障碍标签），四种尺寸与圆角仍由调用方渲染；摘要非法、附件未落地、emoji 头像都保持不可点。`App.tsx` 已有的 `handleOpenImageViewer()` 把 target 送进 `image-viewer` 覆盖层路由，四个入口分别给它传参：`DimensionSummaryBar` 的当前学生头像、`DimensionDrawer` 的 `DrawerChoiceRow`（学生与学科共用）、`DimensionManagementScreen` 的 `ProfileSection` 列表卡、`DimensionProfileEditorScreen` 的「当前预览」。前两处是嵌套 `TouchableOpacity`：RN 的触摸响应由内层按钮独占，点头像不连带触发整行的开抽屉 / 切换档案，但嵌套热区仍待真机确认。编辑页传 `photoSha256={pendingPhoto === null ? form.photoSha256 : null}`，新拍 / 新选但未保存的照片是 `data:` URI 且未登记清单，查看器只吃 `file://` 附件路径，因此不放大，保存后回到预览才生效。从抽屉打开查看器时 `hasVisibleOverlay()` 变 true，抽屉、摘要条与底部导航一起隐藏，`goBack()` 弹栈后 `dimension-drawer` 重新成为栈顶，抽屉恢复。回归见 `__tests__/profilePhotoViewer.test.ts`。

**筛选职责边界**：三个主 tab 顶部一律不选择学生与学科，只读摘要条只负责「让当前划分可见」并提供打开抽屉的入口；`ALL_DIMENSIONS_SELECTION` / `UNCLASSIFIED_DIMENSION_SELECTION` 与真实档案一起由抽屉呈现，当前值是特殊项时对应行同样高亮。选项列表与 `describeActiveDimensionChoice()` 是摘要条和抽屉的共同来源，只有一处维护筛选状态。摘要条整块可点是因为 `captureAssignment` 取决于当前划分：录入前既要看得见归属，也要能立刻改。底部 `共 N 道错题` 用 `countProblems()` 不带筛选条件查询，抽屉每次打开重新挂载，`refreshVersion` 变化时也会重算。

### 6.14 明文凭据、配置交换与协议 v2

**凭据展示与剪贴板交换**：`SettingsScreen` 的 API Key 输入框去掉 `secureTextEntry`，`refresh()` 从 `readApiKey()` 读回明文回填；`handleSaveProvider()` 不再清空输入框。`src/feature/settings/providerConfigTransfer.ts` 是不含原生依赖的纯格式层，导出载荷只有 `PROVIDER_CONFIGURATION_TRANSFER_FIELDS = ['baseUrl', 'modelName', 'apiKey']` 三项、无外壳，温度与系统提示词不导出。`serializeProviderConfiguration()` 只写这三项；`parseProviderConfiguration()` 校验 HTTPS baseUrl、非空 modelName 与三项均为文本，允许 `apiKey` 为空，缺 baseUrl 与 modelName 的 JSON 判为非大模型配置；带 `LEGACY_PROVIDER_CONFIGURATION_TRANSFER_FORMAT = 'error-workbench-provider-configuration'` 外壳的旧格式仍可导入，只取 `provider` 中三项。`providerSettings.ts` 的 `readProviderConfigurationTransfer()` 读服务地址、模型名称与钥匙串 Key 后序列化，`applyProviderConfigurationTransfer()` 解析后写 `ai_provider_config`，温度与提示词沿用本机已有值（无配置时用默认值），Key 非空时写钥匙串。`@react-native-clipboard/clipboard` 负责系统剪贴板读写；UI 明确提示剪贴板由所有应用共享。

**协议 v2 与凭据默认同步**：`SYNCHRONIZATION_PROTOCOL_VERSION = 2`，`SESSION_ADDITIONAL_AUTHENTICATED_DATA` 改为 `protocol-v2`，`fetchCapabilities()` 同时校验 `schemaVersion` 与 `protocolVersion`。`PairingRequest` 带 `clientPairingSecret` / `clientPairingSalt` / `clientPairingCode` 与可选 `pairingCode` / `pairingSecret`；`PairingResponse` 返回服务端的 `pairingSecret` / `pairingSalt` / `pairingCode` / `deviceIdentifier` / `displayName`。`PullResponse.credentials` 与 `PushRequest.credentials` 改为必带数组，`includeCredentials` / `allowCredentialSynchronization` 两个开关及其协议字段一并删除，服务端在 `/pull` 恒返回本机凭据、在 `/push` 恒写入对端凭据；凭据始终只落钥匙串，不写 SQLite 与同步日志。

**持久身份**：`pairingIdentity.ts` 用 `local_pairing_secret` / `local_pairing_salt` / `local_pairing_code` 三个 `local_` 本机设置保存身份，`getOrCreateLocalPairingIdentity()` 首次生成后重启不变；`local_paired_peers` 保存对端长期密钥。`realtimeSynchronization.ts` 是纯逻辑层：`resolvePairingMode(peerCount)` 决定 `code` / `persistent`，`parsePairedPeers()` 对坏 JSON 与非法密钥降级并补齐缺省 `pairingCode`，`findPairedPeerService()` 按服务广播的模式分别校验 credential（`persistent` 用长期密钥、`code` 用已保存的配对码），`shouldInitiateSynchronization()` 做字典序发起方选举。`sessionCrypto.ts` 的 `derivePersistentSessionKey(secret, salt)` 与一次性 `deriveSessionKey(PIN, salt)` 分开。首次 `/pair` 用六位码派生密钥，加密响应下发 256 位长期密钥；两端各自保存对方密钥，角色互换后仍可免码连接。服务端首次配对后不会重启、广播仍是 `code`，因此 `PairingResponse` 同时下发 `pairingCode`、`PairingRequest` 带回 `clientPairingCode`，`findPairedPeerService()` 对 persistent 服务校验长期密钥、对 code 服务校验已保存的配对码，两种模式都能进入自动循环；否则当服务端恰好是字典序较小的一端时，同一会话内不会触发自动同步。清除配对记录会重新生成六位配对码并退回 `code` 模式。

**前台循环与触发策略**：`useRealtimeSynchronization.ts` 挂在 `WorkbenchApp`，`enabled = startupReady`、`dataVersion = refreshVersion`。前台时自动 `startHostSession()` 并创建长时 NSD 扫描（服务列表过滤掉本机），`REALTIME_SYNCHRONIZATION_INTERVAL_MILLISECONDS` 从 10 秒降为 60 秒，只作兜底轮询。四类触发共用 `triggerAutomaticSynchronization()`：`startup`（扫描回调一发现已配对设备就立即发起，不等间隔）、`data-changed`（`dataVersion` 变化后比对游标）、`daily`（距上次成功同步满 24 小时）、`poll`（60 秒兜底，捕捉对端上线等无本机写入的场景）。判定集中在 `automaticSynchronizationPolicy.ts` 的 `shouldRunAutomaticSynchronization()`：先检查前台、忙碌、已配对、已发现、字典序发起方与网段匹配，再按触发类型查游标或每日间隔；`shouldInitiateSynchronization()` 仍做发起方选举，`busyRef` 保证串行，`checkingTriggerRef` 保证判定不并发。`AppState` 变为非 active 时停服务、停扫描并用 `AbortController` 中止在途请求，回 active 自动恢复。首次配对使 `local_paired_peers` 数量从 0 变 1 时才提升 `pairingVersion` 重启临时服务切到 persistent 模式；常规同步不重启，避免打断对端连接。同步页改为复用 hook 的状态与服务列表，不再各自启停服务或单独扫描。

**对应 WiFi 与本机状态**：`automaticSynchronizationPolicy.ts` 的 `describeLanNetworkKey()` 取 IPv4 前三段作 /24 网段，`resolveLanNetworkKey()` 用 `listLanAddresses()` 的 WiFi 优先排序结果取第一个；不需要 SSID/BSSID，也不需要位置权限。首次配对使 `local_paired_peers` 数量变化时记下当时网段；旧版本已有配对但没有记录时，数据库就绪后按当前网段补记一次。`automaticSynchronizationState.ts` 用 `local_automatic_synchronization_network` / `local_automatic_synchronization_last_synced_at` / `local_automatic_synchronization_cursor` 三个 `local_` 键持久化状态，`recordAutomaticSynchronizationSuccess()` 在同步成功时同时写时间与 `getCurrentSynchronizationCursor()`，因此同步写入不会在下一次 `dataVersion` 刷新时被误判成本机新变化。网段不匹配时不发自动同步，只在事件日志里提示一次；同步页显示网段与「当前在此网络 / 当前不在此网络」。App 未打开时不后台同步，下次打开由 startup 触发，日志按 `isDailyDue` 标明距上次同步满一天。

**界面去重与权限精简**：`HomeScreen` 移除权限提示卡、云端配置引导卡、版本更新整块与本机信息整块，只保留录入与统计；`useAutomaticUpdate()` 的视图状态改传给 `SettingsScreen`，检查 / 下载 / 确认安装 / 稍后再说 / 跳过 / 状态文案统一在设置页，`updateStatus.ts` 提供 `describeAutomaticUpdatePhase()` / `isAutomaticUpdateAvailable()` / `describeAutomaticUpdateBadge()`；下载完成时设置页渲染内联确认卡，`isAutomaticUpdateAvailable()` 隐藏「下载更新包」按钮避免两条路径并存。`PermissionCenter` 用 `permissionVisibility.ts` 的 `selectVisiblePermissionDescriptors()` 过滤 `system-managed` 与 `not-applicable`，平台层 `readPermissionReport()` 仍返回完整报告；`docs/ui-preview.html` 包含设置与更新、局域网同步、学科与学生抽屉、档案图标与配色及更新包待确认屏（当前共十五屏），首页去掉版本更新块、可点选的维度 chip 与整个快捷录入区，顶部只留只读顶栏；独立统计页删除、统计平铺进首页，底部导航收敛为四项，各静态预览屏的 tabbar 全部同步。

**回归约束**：`__tests__/providerConfigTransfer.test.ts`（剪贴板只导出三项、兼容旧格式、导入保留温度与提示词）、`__tests__/realtimeSynchronization.test.ts`（配对模式、清单解析、发起方选举、code 模式凭已保存配对码免输入重连）、`__tests__/sessionCrypto.test.ts`（长期密钥派生与加密信封）、`__tests__/permissionVisibility.test.ts`（权限过滤）、`__tests__/updateStatus.test.ts`（更新状态徽标）锁住上述边界。

### 6.15 schema 6、组卷、复习、提醒、快照与去手写

参考第 2 节两款产品与常见间隔复习工具，补齐「整理 → 复习 → 重练」闭环。以下能力已通过类型检查、lint、单测、Metro 生产包打包与 Kotlin 编译，模拟器与真机运行复核待做。

**schema 6**：`problem.error_cause_category TEXT`、`review_attempt.recall_grade INTEGER`、`problem_attachment.role TEXT` 三列都可为 `null`，旧数据分别按「未归类 / 二档作答（`is_correct` 1 → 会了、0 → 不会）/ 原图」解释；`POST_MIGRATION_STATEMENTS` 追加 `index_problem_error_cause`。三列都进入 `entityDefinitions.ts` 的 `fieldColumns`，`normalizeLegacyBackupRecords()` 对 schema < 6 的记录补 `null`。

**schema 7**：`problem.question_type TEXT` 可为 `null`，存云端录入时打的题型标签，旧题与手动录入按「未标注题型」解释；`COLUMN_MIGRATIONS` 加列、`POST_MIGRATION_STATEMENTS` 追加 `index_problem_question_type`，列进入 `entityDefinitions.ts` 的 `problem.fieldColumns`，`normalizeLegacyBackupRecords()` 对 schema < 7 的 `problem` 记录补 `null`。

**schema 8**：`subject.photo_sha256 TEXT` 可为 `null`，与学生同名列一起承载头像照片；`COLUMN_MIGRATIONS` 加列、`entityDefinitions.ts` 的 `subject.fieldColumns` 扩列，`normalizeLegacyBackupRecords()` 对 schema < 8 的 `subject` 记录补 `null`（schema < 5 时连同 `icon_emoji` / `icon_color` 一起补）。照片文件登记进 `attachment` 表后由既有附件清单传播，协议版本仍是 v2；同步两端 `schemaVersion` 不一致会被拒绝，升级时请把两端都升到同一版本。

**schema 9（当前 `SCHEMA_VERSION = 9`）**：学科档案不再有年级，`subject.grade` 从数据层到界面整条链路删掉，学生档案的 `grade` / `note` 保留。新库的 `CREATE TABLE IF NOT EXISTS subject` 不带该列；已有库不能依赖 `ALTER TABLE DROP COLUMN`（Android 系统 SQLite 版本不保证支持），由 `schema.ts` 的 `TABLE_REBUILD_MIGRATIONS` 描述一次幂等重建：`openDatabaseClient()` 在 `COLUMN_MIGRATIONS` 之后、`POST_MIGRATION_STATEMENTS` 之前用 `PRAGMA table_info(subject)` 查到旧列，才在单条 `BEGIN IMMEDIATE TRANSACTION` 里依次执行 `DROP TABLE IF EXISTS subject_schema9` → `CREATE TABLE subject_schema9`（列与新建表一致）→ `INSERT ... SELECT` 复制十列（含 `photo_sha256` 与同步元数据）→ `DROP TABLE subject` → `ALTER TABLE ... RENAME TO subject`，任一步失败 `ROLLBACK`。排在这个顺序上是为了让旧库先由 `COLUMN_MIGRATIONS` 补出 `photo_sha256`；`subject` 表自身没有索引，重建不丢索引，复制不带 `grade` 即丢弃学科年级。`entityDefinitions.ts` 的 `subject.fieldColumns` 去掉 `grade`，`normalizeLegacyBackupRecords()` 对 schema < 9 的 `subject` 记录从副本中 `delete fields.grade`（`writeRecord()` 本就只按 `fieldColumns` 取值，这一步避免 `recordsHaveSameFields()` 把旧字段当差异），原归档不改写、checksum 仍按归档内版本验证。`dimensionRepository.ts` 的 `SubjectProfile` / `SubjectProfileInput` 与两个学科 CRUD 的 SELECT / INSERT / UPDATE 都不带 `grade`，`ensureDefaultDimensions()` 的九门学科种子 INSERT 也同步删列；界面侧 `dimensionProfileForm.tsx` 的 `ProfileItem.grade` 改可选且 `toProfileForm()` 只给学生填值，编辑页把「年级（可选）」与「备注（可选）」一起收进学生分支，列表页的「年级 / 备注」状态行同样只在学生卡片渲染。协议版本仍是 v2，但 `schemaVersion` 由 8 升到 9，两端必须同时升级才能同步。回归见 `__tests__/subjectGradeRemoval.test.ts`。

**结构化错因**：`src/feature/error_cause/errorCauseCategory.ts` 定义七类（概念不清、计算失误、审题偏差、方法不当、粗心大意、记忆遗漏、其他），`classifyErrorCause()` 按关键词从错因文本归类；`insertProblem()` 未显式给分类时自动归类，云端诊断写回错因时同步更新分类，详情页 `ErrorCausePicker` 可改。错因分类功能在 `PROMPT_VERSION = '6'` 时引入。首页统计用 `countProblemsByErrorCause()` 画错因分布，错题库可按错因筛选与批量改错因。

**复习三档**：`reviewScheduler.ts` 的 `scheduleNextReviewByGrade()`：「不会」回第一档、连续答对清零、掌握度 −1；「模糊」停在当前档、掌握度不变；「会了」进下一档、掌握度 +1；间隔表仍是 1/2/4/7/15/30 天。`previewIntervalDays()` 让按钮直接显示下次间隔。复习卡先给题图与题干，「看答案」后再翻出答案与解析，一轮结束显示各档计数的完成小结。`is_correct` 继续写入（会了 = 1，其余 = 0），统计口径不变。

**错题库**：`FlatList` 虚拟列表 + `ProblemThumbnail`（`thumbnailCrop.ts` 按题界计算裁切变换）；四种排序、错因筛选；长按进入多选，`backInterceptorRef` 让返回键先退出多选；批量改归属 / 错因（`softDeleteProblems()` 等批量写入整批一个事务）、批量组卷、批量删除。`src/feature/library/problemGrouping.ts` 是不含原生依赖的分组纯逻辑层：`buildProblemGroups()` 按 `updated_at` 的本地日历日或 `question_type` 的固定枚举切组（未标注题型单独成组），`resolveExpandedGroupKeys()` 在搜索时把命中组自动展开、同时尊重搜索期间手动收起的组，`buildLibraryRows()` 把组标题与展开组的题目拍平成 `LibraryListRow[]` 交给 `FlatList`。`LibraryScreen` 顶部提供「不分组 / 按时间 / 按题型」三选一切换与「全部展开 / 全部收起」，默认按时间分组且组默认折叠；组标题给日期或题型、数量与折叠箭头，组件是抽到 `components.tsx` 的 `GroupHeader`，组卷页共用同一份。折叠只裁剪展示行，筛选、排序、分页（`loadMore()` 按 `problems.length` 取偏移）、多选、全选与组卷仍基于完整的 `problems`；搜索口径仍是 SQL 的题干 / 答案 / 解析 LIKE，纯逻辑层的 `problemMatchesQuery()` 与它一致。时间范围 chip（全部时间 / 今天 / 近 7 天 / 近 30 天）由 `src/feature/library/problemListControls.ts` 的 `resolveTimeRangeStart()` 换算成本地日历日 0 点的时间戳，交给 `searchProblems()` 新增的 `updatedAfter` 条件（`p.updated_at >= ?`），与 `toDateGroupKey()` 的日期分组同一套本地日历日口径；chip 选项、`LIBRARY_FILTER_CHOICES`、`PROBLEM_SORT_CHOICES`、`ERROR_CAUSE_FILTER_CHOICES` 都从这个共享层取，不再在页面里各写一份。回归见 `__tests__/problemGrouping.test.ts`、`__tests__/libraryGrouping.test.ts` 与 `__tests__/printComposerControls.test.ts`。

**组卷打印**：`src/feature/print/printDocument.ts` 是纯函数，输出 A4 HTML；练习卷 / 错题本两种模板，作答空白 无 / 小 / 大（0 / 28 / 60 mm），题图按题界用 overflow 裁切，单次最多 60 题。题图大小 `figureSize` 四档：`auto`（默认）与固定档 `small` 55×30mm、`medium` 85×46mm、`large` 120×70mm。`countFigureSizingCharacters()` 只取题干与答案的非空白字符数，`computeAutomaticFigureLimitsMm()` 在 12～160 字之间线性插值给出逐题 mm 预算（文字越多图越小，上限锁在中档 85×46mm、下限 40×22mm），`resolveFigureLimits()` 把档位或已算好的预算收敛成 `FigureLimitsMm`，`renderImageHtml()` 只吃这份预算，因此原图与去手写空白题图完全同路。`computeFigureWidthMm()` 取 `min(maxWidth, maxHeight × aspectRatio)` 给裁切容器定 mm 宽度，宽扁题图受宽度约束、竖高题图受高度约束，img 的百分比定位仍基于同一比例，不会拉伸或截断；无题界整图用等比 `max-width` / `max-height`。此前 `.crop { width: 100%; max-width: 170mm }` 几乎占满 A4 可用宽度（182mm），一页只能排一题。`PrintComposerScreen` 用 `excludedIdentifiers` 记被取消勾选的题（默认全选、重新进入清空），`selectedDetails` 供打印、计数与上限判断，`printIndexByIdentifier` 让清单编号与 `buildPrintDocument()` 的连续编号一致；清单卡片整行可点，另有全选 / 全不选。组卷路由仍只带前 60 题的 id 列表（`print-composer` 路由不变，也不改同步协议或 schema），页内用共享层 `filterComposerProblems()` 对已带入的 `ProblemDetail` 数组执行与错题库 SQL 一一对应的本地判定：关键词（`problemMatchesQuery()`）、待复习 `due_at <= now`、待巩固掌握度 0、已掌握掌握度 5、错因分类、时间范围，最后按 `sortComposerProblems()` 给出的同口径排序重排；`PROBLEM_SORT_CLAUSES` 里 `created-desc` 用 `p.id DESC`，本地层用 UUIDv7 的字典序倒序还原。`buildComposerGroups()` 给每题包一层 `GroupedComposerProblem`（`toGroupableProblem()` 适配出的 snake_case 字段 + 原始 `detail`），因此 `buildProblemGroups()` / `resolveExpandedGroupKeys()` / `buildLibraryRows()` 不必改泛型约束，组键、组标题、组顺序与搜索命中组自动展开全走同一份逻辑。`groups.flatMap(group => group.problems.map(problem => problem.detail))` 得到 `orderedDetails`：分组顺序即清单顺序，折叠只裁剪 `rows` 的展示行，不裁剪 `orderedDetails`，收起组里勾选的题仍参与打印；`selectedDetails` 从 `orderedDetails` 而非 `details` 里排除，实现「筛选即不入卷」，`handleToggleAll()` 同样只作用于筛选后的题。错因 chip 的计数由 `countErrorCauseFilterValues()` 只数带入清单，不重查全库。回归见 `__tests__/printDocument.test.ts`、`__tests__/printComposerSelection.test.ts` 与 `__tests__/printComposerControls.test.ts`。原生 `DocumentPrinterModule.kt` 用离屏 WebView 加载 HTML（基址为附件目录）后交给 `PrintManager`，用户可选打印机或「另存为 PDF」；同模块提供 `performHapticFeedback`。

**原图查看**：覆盖层路由 `image-viewer`，`zoomGeometry.ts` 纯函数处理双指缩放（1～5 倍，以双指中点为焦点）、平移边界夹取与双击 2.5 倍切换，`focusOnBoundingBox()` 把题界放大到视口中央。`ImageViewerTarget.focusProblemOnOpen` 为真时（详情页的「点击放大」），查看器在视口与 `Image.getSize()` 尺寸都就绪后用 `autoFocusedRef` 一次性应用该变换，不用再点「◎ 只看本题」；「↺ 复位」仍回整页 contain，提示文案注明复位可看整页。位图质量上，Android 图片组件会按 view 尺寸降采样解码，原先「只看本题」放大的是一张按 contain 尺寸解码的小位图；现在 `<Image>` 的 view 尺寸取原图像素尺寸（内层 `transform: [{ scale: computeContainedScale() }]` 等比缩到 `computeContainedSize()`），用户缩放仍走外层 `Animated.View` 的 transform，`zoomGeometry.ts` 的几何口径不变。回归见 `__tests__/zoomGeometry.test.ts` 与 `__tests__/detailImageCrop.test.ts`。

**每日复习提醒**：`ReviewReminder.kt` 用 `AlarmManager.setAndAllowWhileIdle` 非精确闹钟，到点读取 JS 写进 SharedPreferences 的到期时间戳快照，当天有到期题才发通知，点击通知以 `review` 意图打开复习 tab；`BOOT_COMPLETED` / 时区变化时重排。快照不去重，保证题数与复习队列一致。配置只存本机。

**新手引导与微交互**：首次启动进入 `onboarding` 覆盖层三步引导，完成标记 `local_onboarding_completed`；`ActionButton` 按下缩到 0.97 并回弹（原生驱动，只改 transform）；复习自评、批量操作用触觉反馈。

**本机专属记录过滤**：`localSettings.ts` 的 `isLocalOnlySetting()` 判定 `device_identifier`、`release_etag`、`current_version_code`、`last_synchronization_at` 与全部 `local_*`；`merge.ts` 的 `isDeviceLocalRecord()` 在 `readAllRecords()`、`applyIncomingRecords()`（计入 accepted 但不写库）、快照与回滚两侧过滤，避免设备标识或配对密钥被对端按 LWW 覆盖。

**同步前快照与回滚**：`synchronizeWithHost()` 与 `startHostSession()` 接收 `beforeApplyingRemoteRecords(peerDisplayName)` 钩子，客户端在第一次非空 pull、服务端在第一次非空 push 前各调用一次，失败则中止（服务端返回 500）。`synchronizationSnapshot.ts` 负责 I/O，`snapshotRestore.ts` 是纯逻辑：文件名 `snapshot-<13 位时间戳>-<标签>.ewbsnapshot`，`selectExpiredSnapshots()` 保留最新 5 份，`shouldTakeSnapshot()` 判断间隔与游标。`planSnapshotRestore(current, snapshot, now, deviceId)` 对快照内记录以 `max(now, 当前 updatedAt + 1)`、`max(version) + 1` 重写，快照后新增的记录写墓碑，追加型实体只补缺失；`overwriteRecordsInTransaction()` 把 upsert 与变更日志放进同一个 `BEGIN IMMEDIATE` 事务。回滚前先补拍「回滚前」快照，回滚后把快照游标置为 `-1`，保证下一次同步前一定重拍。

**手动 IP**：`manualHost.ts` 的 `parseManualHostAddress()`（IPv4、端口 1–65535、容忍 http 前缀 / 结尾斜杠 / 全角冒号 / 前导零）、`buildManualService()`（与 NSD 结果同形）、`selectLanAddresses()`（wlan / ap 优先，其次 eth，过滤 rmnet / ccmni / 回环）；原生 `NetworkAddressModule.kt` 列网卡 IPv4。`probeManualHost()` 拒绝连到本机设备标识。`useRealtimeSynchronization.ts` 用 `mergeServices()` 合并扫描结果与手动服务，手动设备同样参与四类自动同步触发；这类服务不依赖 mDNS，进入前台时会先判定一次。

**去手写（实验）**：`src/feature/handwriting_removal/imageEditProtocol.ts` 是纯逻辑（端点拼接、配置解析与沿用、`b64_json` / `url` 响应解析、魔数判型、裁切区域外扩 2%、HTTP 失败文案），`handwritingRemoval.ts` 负责编排：原生 `ImageCropModule.kt` 按 EXIF 旋正、降采样解码、裁切、长边缩到 1536px 存 JPEG → multipart `POST /images/edits`（3 分钟超时、可取消）→ 落盘并 `saveHandwritingRemovedAttachment()`。每题最多一张 `role = 'handwriting-removed'` 附件，替换时旧关联写墓碑并登记变更日志；列表缩略图与原图查询只取 `role IS NULL OR role = 'original'`。地址与模型名存 `app_setting` 并同步，API Key 存钥匙串 `image-edit-provider`，由 `credentialIdentifiers.ts` 并入同步凭据列表。

**回归约束**：`errorCauseCategory`、`recallGrade`、`printDocument`、`zoomGeometry`、`reviewReminder`、`snapshotRestore`、`manualHost`、`imageEditProtocol` 八组新测试，以及更新后的 `archiveFormat`、`navigationStack`、`synchronizationInvariants`、`multipleProblemsPrompt`；当前 jest 48 个套件 519 条全部通过。

### 6.16 数据层、渲染与容错加固

**SQLite**：`client.ts` 在打开后执行 `PRAGMA journal_mode = WAL` / `synchronous = NORMAL` / `busy_timeout = 5000`，逐条 try/catch，厂商 SQLite 不支持时沿用默认。`schema.ts` 的 `POST_MIGRATION_STATEMENTS` 在列迁移之后补一组 `WHERE deleted_at IS NULL` 的部分索引，覆盖 `problem` 的活跃行排序、划分、掌握度、错因与题型，以及 `review_schedule`、`review_attempt`、`problem_attachment`、`ai_result`、`ai_conversation`、`ai_conversation_message`；旧库升到带新列的版本后再建索引，全部 `IF NOT EXISTS`。SCHEMA_VERSION 不变（9），同步协议与备份格式都不动。`changeLog.ts` 增加 `buildLocalChangeLogStatements()`，让批量写入把业务语句与同步日志放进同一 `runInTransaction()`。

**批量查询**：`getProblemDetailsByIdentifiers()` 以 `chunkIdentifiers()` 按 400 个 id 分组，把主表、识别结果、复习排程、附件关联、父题与子题各合成一条 `IN` 查询，在内存按 id 归组后复用 `mapProblemDetail()`；`getProblemsByIdentifiers()` 只做转发，单题 `getProblemById()` 仍保留给详情页等单条路径。`countProblemsByDimension()` 用一条 `GROUP BY` 替代档案页逐档案 `COUNT(*)`。`profilePhoto.ts` 的 `resolvedPathCache` 只缓存成功解析的附件相对路径，清单缺行时不缓存 null，附件同步落地后可自动恢复。

**渲染**：`useCaptureElapsedSeconds()` 把识别计时从 App 根组件下移；两个根 hook 返回值 `useMemo`；`shouldReportPercentProgress()` 给下载进度去重节流；错题库用 `debouncedQuery` 250ms 防抖，并把错因聚合拆到独立 effect；`renderItem`、header、空状态、footer 与组卷页 `problemRows` 全部缓存，卡片回调改为稳定的按 id 形式。

**容错与无障碍**：`useCancellableCloudRequests()` 给三个纯文本云端动作独立 45 秒上限、卸载 abort 与 mounted 守卫；AI 对话失败回填问题文本；`Root` 按 `isFatal` 分流诊断页；`cloudErrorMessages.ts` 与 `CONNECTIVITY_FAILURE_LABELS` 收敛用户可见文案；导入备份、删除快照、删除会话、重新识别加二次确认；`EmptyState` 支持可选的「清空筛选」动作；`hitSlop` 与 `accessibilityState` 补齐触控热区与状态；查看器提示与抽屉弱化文字提亮到 WCAG AA。回归集中在 `__tests__/performanceHardening.test.ts`。

## 7. 功能清单与分期

| 分期 | 功能 | 说明 | 验收标准 | 状态 |
| --- | --- | --- | --- | --- |
| Android 首期 | 官方 RN 项目骨架与 CI | 裸 RN 0.88.1 + TypeScript + Gradle 签名配置 | `npm ci`、`tsc --noEmit`、`assembleRelease` 通过 | 已实现 |
| Android 首期 | 拍照/相册录入、多题框选校对 | 云端模型返回归一化题界 + 图片上拖拽手动补框 + 逐题编辑与勾选 | 拍照 → 云端识别 → 校对 → 入库闭环 | 已实现 |
| Android 首期 | 识别范围口径与最小判分单位拆分 | 只收错题 / 整页全部；表格与填空按格拆，一个候选只含一个待答项目 | 一页 24 格可得到 24 道独立候选，只收错题时只返回写错的格 | 已实现 |
| Android 首期 | 合并结果自动拆分与手动拆分 | 分号/编号/换行自动拆并标注估算题界；校对页可手动按顿号拆 | 云端把三个词合并成一道题时仍得到 3 道候选 | 已实现 |
| Android 首期 | 大题/小题两级结构 | schema 3 + `parent_problem_id` / `is_group` + 同步字段 + 旧备份兼容 | 大题不进复习队列、不计入错题总数，详情页能看到子题 | 已实现 |
| Android 首期 | 云端识别与人工校对 | 题干、答案可编辑，公式 LaTeX | 修改后入库内容与编辑一致 | 已实现 |
| Android 首期 | 错题库与筛选 | 关键词、掌握度、待复习、知识点 | 千条量级列表滚动无明显掉帧 | 已实现 |
| Android 首期 | 题目详情 | 题干、答案、分步解析、知识点、原图 | 手机窄屏可用 | 已实现 |
| Android 首期 | 复习队列 | SM-2 简化排程、重做判定 | 到期题目准时进入今日队列 | 已实现 |
| Android 首期 | 局域网同步（临时服务） | 协议 v2 发现、一次配对、数据 + 配置 + 凭据同步、字段级 LWW 冲突合并、前台自动循环 | 两端前台同步后记录数、附件哈希与 API Key 一致 | 已实现 |
| Android 首期 | Provider 配置 | base_url、模型、温度、Prompt 模板、Key 存钥匙串；明文显示、剪贴板导入导出 | 配置与 Key 默认一起同步，剪贴板 JSON 可被另一台设备导入 | 已实现 |
| Android 首期 | Android 自更新 | 检查、后台下载、恢复挂起任务、校验、用户确认后安装、降级 | 下载中退出 App 仍完成，下载完停在设置页待确认卡片，下次冷启动会弹窗问是否安装，只有点「立即安装」才唤起安装器；低版本→高版本覆盖升级且数据保留 | 已实现（模拟器验证） |
| Android 首期 | 系统下载器后台下载 | `DownloadManager` 入队 / 查询 / 移除、`local_` 挂起状态、同版本复用、整包任务（续传与重试交给系统）、原生缺失回退 RNFS | 切后台或进程回收后包仍在且不丢进度，WiFi-only 由系统约束，不新增运行时权限 | 已实现；MIUI 真机复核通过（整包一次下完，SHA-256 与 Release 一致，无分片残留） |
| Android 首期 | 安装包按 ABI 拆分 | 只构建 `armeabi-v7a` / `arm64-v8a`，`splits.abi` + `universalApk false`，两个 split 共用 `versionCode`，`version.json` 带 `variants` | 单包 27~36 MiB（原四合一 114.3 MiB），客户端按 `Build.SUPPORTED_ABIS` 选包，老客户端读顶层字段仍拿到 arm64 包 | 已实现；新客户端真机复核通过，老客户端（v0.8.5）覆盖升级待复核 |
| Android 首期 | 本地备份导出/导入 | 单文件 JSON 归档：可同步记录 + 附件 base64 + 整包 SHA-256 校验；导入按 LWW 合并 | 无账号体系下，导出包可在新设备完整恢复 | 已实现 |
| Android 首期 | 云端模型连通性测试与录入前置检查 | 极短文本探测 + 失败分类；打开相机前只读检查配置，失败保留照片转手动录入 | 未配置时拍照后仍进入校对页 | 已实现 |
| P1 | 举一反三变式题 | 云端生成 + 作答记录 | 生成结果可关联原题 | 已实现 |
| P1 | 统计 Dashboard | 知识点/难度/时间维度正确率 + 云端薄弱点总结 | 数据与 `review_attempt` 聚合结果一致 | 已实现 |
| P1 | AI 流式讲解对话 | SSE，绑定题目上下文 | 中断后可恢复历史会话 | 已实现 |
| P1 | 题界精度调优 | 0.01 步长微调、整页重置、清除、等比布局与尺寸同源、坐标制式容错、过大/重叠框标记复核、密集格子题干补全、第十版整题提示词、重画题界、显式「＋ 添加题界」模式与框角 ✕ 删除 | 图片与题界共用同一容器，校对页与详情页同尺寸同比例，云端百分比/千分格/像素坐标都能换算；非编辑态在照片上滑动只滚动页面、不新增框；样本 51 的 25 题真值框上题干覆盖率约 0.77 | 已实现；倒置、横置、透视拍摄的真值框评测未覆盖 |
| P1 | 识别等待控制 | 已用时与上限、取消识别、超时可选、上传完成后起算识别超时、计时从照片就绪起算且上限与云端调用同源、失败不再二次请求 | 取消后立即返回，超时不翻倍等待，上传耗时不吃模型推理预算，相机 / 相册停留时间不占识别上限 | 已实现 |
| Android 首期 | 学科与学生档案划分 | schema 4（`student` 表、`problem.subject_id` / `student_id`）、默认档案与升级回填、同步实体与旧备份兼容 | 旧题归入默认学生，两端同步后档案与归属一致，旧 `.ewbbackup` 可导入 | 已实现 |
| Android 首期 | 学科与学生侧滑抽屉 | 三个主 tab 只读顶栏（圆形菜单按钮 + 当前学生 / 学科 / 同步状态）、遮罩 + 固定深色面板、含「全部 / 未分类」的切换列表与「＋ 新增学生 / ＋ 新增科目」入口、底部同步状态、字段优先的头像与图标 | 点一行即切换当前学生 / 学科，特殊值行同样高亮；主 tab 不再有可点选的维度 chip；不加运行时权限 | 已实现；真机待复核 |
| Android 首期 | 可编辑的档案图标与配色 | schema 5 五个新列、固定色板与 emoji 白名单、字段优先解析 + 按名称映射兜底、纳入同步字段与旧备份兼容 | 改名或同名档案图标不变；两端同步后外观一致；schema 4 旧档可导入；两端 schemaVersion 不一致被拒绝 | 已实现；双设备真机待复核 |
| Android 首期 | 学科档案去掉年级 | schema 9 删 `subject.grade`、幂等重建表迁移、同步字段与旧备份兼容；学生档案的年级与备注保留 | 编辑页与档案划分列表的学科都不再显示年级；schema 9 与更早版本拒绝同步，两端需一起升级 | 已实现；真机待复核 |
| Android 首期 | 维度筛选、录入归属与分组统计 | 侧滑抽屉统一切换、三个主 tab 只读摘要、批次/逐题归属、按学科/学生分组统计与 Markdown 导出 | 切换当前学生后首页统计、错题库、复习队列、统计与导出范围同步收敛 | 已实现 |
| Android 首期 | 产品级界面与品牌 | 设计令牌、组件库、首页合并统计后的信息架构、四项底部导航、语义状态卡与正确率进度条 | 深浅色两套色板，typecheck / lint / 测试通过，静态预览页与 App 四个 tab 视觉一致 | 已实现 |
| Android 首期 | 导航栈与 Android 返回键 | 单一路由栈记住来处、全项目唯一 `BackHandler` 订阅、按来处生成返回文案、首页两秒二次确认退出 | 系统返回键与页内返回按钮逐层回到真实来处；抽屉与二级页不再直接退出 App | 已实现；真机手势返回待复核 |
| Android 首期 | Android edge-to-edge 安全区 | `SafeAreaProvider` + `RNCSafeAreaView` 处理上下左右 inset，状态栏图标配色跟随主题，诊断页纯 JS 兜底 | Android 15+ 真机品牌头不被状态栏遮挡，底部导航避开系统手势条 | 已实现；真机待复核 |
| Android 首期 | App Logo 与启动图标 | 矢量源稿、五档密度 PNG、adaptive icon、中文应用名 | 启动器显示新图标，覆盖升级保留本地数据 | 已实现；真机图标显示待确认 |
| Android 首期 | 大模型配置明文与剪贴板交换 | API Key 明文回填、纯格式层校验、系统剪贴板导出导入 | 导出 JSON 含明文 Key，非法格式 / 版本 / 非 HTTPS 被拒绝 | 已实现 |
| Android 首期 | 一次配对与前台实时同步 | 协议 v2、长期密钥、打开 App / 题库变化 / 每日 / 60 秒兜底四类触发、配对时局域网网段约束、字典序发起方选举、进后台暂停 | 配对一次后两端前台自动收敛，无需再次输入配对码 | 已实现；双设备真机待复核 |
| Android 首期 | 各 tab 功能去重与权限精简 | 首页承载录入、四格指标与统计导出，更新入口收进设置页，权限中心隐藏系统托管项 | 首页不再有权限 / 配置 / 更新卡，权限页只列可操作状态 | 已实现 |
| Android 首期 | 首页与统计合并、录入主行重做 | 统计全部平铺进首页下半部、删除独立统计 tab、底部四项；拍照 2/3（内部右侧「选照片」）+ 手动录入 1/3，删除整个快捷录入区与快速入库 UI 入口；统计区只留一行紧凑总览 | 四项导航且不含 `statistics`；三个录入入口各自接对回调；首页只有一套四格指标；旧统计页文件已删除；回归测试锁住 2:1 比例与总览文案 | 已实现 |
| Android 首期 | 独立录入页与单一入口 | 首页只有一个「录入错题」按钮，打开录入页；拍照 / 相册 / 手动三种方式在录入页里选，默认选中上次用的方式；识别范围（记住上次选择）、开始按钮、识别阶段与进度条、取消都在录入页；离开录入页中止识别；校对页叠在录入页之上 | 首页源码只有一个 `ActionButton` 且不含识别范围与进度条；从校对页返回回到录入页；返回键弹出录入页时中止在途请求 | 已实现 |
| P1 | 导出 Markdown | 按大题分组 | 导出内容含题干、答案与原图引用，不含 LaTeX 块 | 已实现 |
| P1 | 结构化错因（schema 6） | 七类错因、自动归类、详情页可改、首页错因分布、错题库错因筛选 | 旧题按「未归类」显示，两端同步后分类一致 | 已实现 |
| P1 | 错题库升级 | 虚拟列表、题界缩略图、四种排序、多选批量改归属 / 错因 / 组卷 / 删除 | 千条量级滚动流畅；返回键先退出多选 | 已实现；真机待复核 |
| P1 | 题型标签与错题库分组（schema 7、提示词 11） | 云端录入时逐题打题型标签、校对页可改、随同步与备份兼容传播；错题库不分组 / 按时间 / 按题型三选一、组默认折叠、搜索命中组自动展开 | 旧题显示「未标注题型」；折叠不改变筛选、分页、多选与组卷结果 | 已实现；真机待复核 |
| P1 | 出卷题干完整性 | 云端逐题 `sectionTitle` 与整页 `groupTitle` 已在响应里，本地 `sectionRequirement.ts` 在入库前把去掉大题编号的要求单独一行补到子题题干前 | 卷面上第一行是「找规律填数」、第二行是「(4) __，17，15，__」，不只显示编号行；换行由 `separateSectionRequirementLine()` 守卫，不触发校对页拆分误报 | 已实现；真机待复核 |
| P1 | 题干去编号、去冒号、去 LaTeX（提示词 13） | 提示词删 `stemLatex`、解析层忽略旧响应公式字段；详情页、卷面、Markdown 导出不再显示公式行；`cleanLegacyStemTexts()` 幂等整理历史题干并登记同步日志 | 详情页题干只有「口算。」与「1+5=」两行；`stem_latex` 数据列与同步兼容保留，两端 schema 仍为 9 | 已实现；真机待复核 |
| P1 | 编号小题整行识别（提示词 12） | 第十二版提示词要求带编号的行整行一道题与一个整行框；`numberedRowMerging.ts` 按题界把同一编号行的短碎片并回整行，题干/答案/解析拼接、题界取并集并标为需复核 | 「找规律填数」(1)~(4) 四行不再被拆成十几个只框单个数字或空格的碎题；没有编号锚的田字格与口算算式不受影响 | 已实现；真机待复核 |
| P1 | 复习三档自评与完成小结 | 不会 / 模糊 / 会了，按钮预告间隔，先题后答，一轮小结 | 旧二档记录按会了 / 不会解释，排程与统计口径一致 | 已实现 |
| P1 | 组卷打印与 PDF | 练习卷 / 错题本两模板、作答空白、题界裁切、空白题图优先、题图自动尺寸 + 三档固定值、题目清单逐题勾选、系统打印框架 | 60 题以内可打印或另存为 PDF；默认自动档按题干与答案字数逐题缩图，一页可排多题且保留原图比例 | 已实现；真机打印待复核 |
| P1 | 头像放大查看 | `resolveProfilePhotoAttachmentPath()` 与查看器共用附件相对路径；`ProfilePhotoViewer.tsx` 构造 `boundingBox: null` 的 target 复用 `ImageViewerScreen`，`ProfilePhotoPressable` 只在有已保存照片时可点；顶栏、抽屉、档案划分列表、编辑页预览四处接 `handleOpenImageViewer()` | 点有照片的头像能全屏放大并双指缩放；点头像不触发整行动作；emoji 与未保存的 `data:` 照片不响应；schema 9 与协议 v2 不变 | 已实现；真机待复核 |
| P1 | 组卷按时间筛选与分组复用 | `problemListControls.ts` 收敛两屏共用 chip 与时间范围换算；错题库 `updatedAfter` SQL 条件，组卷页本地同口径筛选；`buildComposerGroups()` 复用分组纯逻辑层，`GroupHeader` 两屏共用 | 组卷页可切今天 / 近 7 天 / 近 30 天与不分组 / 按时间 / 按题型；筛掉的题不入卷，折叠只裁剪展示行，收起的组仍打印；路由仍是前 60 题 id 列表，schema 9 与协议 v2 不变 | 已实现；真机待复核 |
| P1 | 详情页题图清晰度 | `detailImageCrop.ts` 按题界裁切放大并留一圈上下文、可切整页；`focusProblemOnOpen` 让全屏查看器打开即聚焦本题，查看器按原图像素尺寸解码 | 详情页第一眼就能看清本题的字，橙框与图片渲染像素一致；放大后不是低分辨率位图拉伸 | 已实现；真机待复核 |
| P1 | 原图全屏查看 | 双指缩放 1～5 倍、平移、双击切换 | 缩放后边界不露底 | 已实现；真机手势待复核 |
| P1 | 每日复习提醒 | 非精确闹钟、有到期题才通知、点通知进复习、重启 / 改时区重排 | 到点（允许数分钟延迟）收到通知 | 已实现；真机待复核 |
| P1 | 新手引导与微交互 | 三步引导、按钮按压回弹、关键操作触觉反馈 | 首次启动出现一次，之后不再出现 | 已实现 |
| P1 | 数据层与渲染性能加固 | 复合 / 部分索引、WAL、批量日志入事务、`IN` 分块批量详情、搜索防抖、稳定列表回调、进度节流与计时下移 | 组卷页进页不再按题逐条同步查库，录入等待不唤醒整棵树 | 已实现；真机性能待复核 |
| P1 | 容错与无障碍补齐 | fatal 分流、初始化重试、云端动作可取消、二次确认、中文错误文案、44dp 热区与 WCAG AA 对比度 | 弱网与极端输入不整屏打断，密集控件可点可访问 | 已实现；真机手势待复核 |
| P1 | 同步前 SQLite 自动快照 | 第一次写入对端数据前拍记录快照、保留 5 份、可回滚且回滚会同步到对端 | 同步异常可回滚 | 已实现（记录级快照，不含附件）；双设备待复核 |
| P1 | 二维码配对、手动 IP 降级 | 发现失败时的备用路径 | 隔离网络下也能配对 | 手动 IP 已实现；二维码未实现 |
| P2 | 手写擦除 | 云端图像编辑模型生成空白题图 | 空白题图随同步传播，组卷可选用 | 实验版已实现；效果取决于模型 |
| P2 | PDF 导入 | 需原生 PDF 页渲染 | — | 未实现 |
| P2 | Apple Pencil 手写批注 | 原图叠加笔迹 | — | 未实现；仅 iPad 硬件阶段 |
| P2 | 桌面端（可选） | 同一份 TypeScript 数据层 | — | 未实现 |
| iPad 阶段 | 大屏分栏、Apple Pencil、Bonjour、TestFlight 构建 | 同一份 TS 代码 + iOS 原生能力 | 测试者能在 TestFlight 收到并安装，两端可同步 | 未实现；需要 macOS/Xcode、Apple Developer 账号与 iOS 真机验证 |

Android 首期与 P1 的主要能力均已落地；未实现项集中在需要额外原生渲染能力、iOS/macOS 工具链或真机实拍校准的部分。

## 8. 风险与硬约束

| 约束 | 影响 | 缓解 |
| --- | --- | --- |
| iOS 不支持后台常驻 HTTP 服务 | 同步不能「后台自动完成」 | 前台同步；`autoRestart` 回前台重建；进后台主动关闭 |
| iOS 本地网络权限 + Bonjour 声明 | 未声明会被静默拒绝 | `Info.plist` 声明 + 系统 Bonjour + 权限引导文案 + 手动 IP 降级 |
| `react-native-nitro-http-server` 较新，README 未写明 Nitro 版本要求与新架构要求 | 可能与 RN 0.88 的兼容矩阵不匹配 | 接入前跑真机最小用例；备选 `react-native-tcp-socket` 自行实现 HTTP 层 |
| RN 版本兼容面广 | 升级 RN 时原生模块可能集体失效 | 锁版本、CI 固定 Node/JDK、`verify.yml` 覆盖依赖解析 |
| 全部 AI 走云端 | 断网不能录入新题；题目图片出设备；按图片 token 计费 | 设置页明确提示；压缩长边；失败保留原图与重试；已入库内容离线可用 |
| TestFlight 90 天过期 | 过期后 App 打不开 | 固定发版节奏，CI 每次合并主干产出构建 |
| 需要 Apple Developer 付费账号与签名材料 | 没有账号则 iPad 链路无法落地 | 先交付 Android 闭环，iOS 账号就绪后接 CI |
| Android 签名一致性 | 换 keystore 需卸载重装，数据丢失 | keystore 入 Secrets 并备份；提供本地导出 |
| GitHub API 未认证 60 次/小时 | 频繁检查被限流 | ETag 条件请求、每日间隔与冷启动必查（尊重开关与失败重试）、错误状态与「无更新」区分 |
| 参考项目 AGPL-3.0 | 复制代码会触发同许可证开源义务 | 只借鉴功能设计，不复制代码；本项目许可证待确认 |
| 无账号、无云端备份 | 设备丢失即数据丢失 | 首期提供完整导出/导入；同步本身构成第二份副本 |
| iPad 目标系统版本、设备型号 | TestFlight 要求 iPadOS 16+ | 待确认项 1 |

## 9. 待确认清单

1. **标识与设备**：仓库名、`applicationId` / Bundle ID（需自有域名，当前占位 `cn.example.errorworkbench`）、最低 Android 版本与目标机型；iPad 阶段的目标 iPadOS 版本与型号。
2. **许可证**：建议 MIT 或 Apache-2.0；若希望与参考项目一致则用 AGPL-3.0，需接受其开源义务。
3. **首发功能范围**：第 7 节 Android 首期与 P1 主要能力已实现。偏离原稿之处：备份改为单文件 JSON 归档而非 zip（见 6.4.1、第 7 节）；整页题目的分组用 `problem.parent_problem_id` / `is_group` 两级结构表达，没有独立的 `problem_group` 实体；自动拆分产生的题界是等分估算值而非版面还原。同步前快照为记录级（见 6.15），二维码配对未实现。题界的坐标系错位与坐标制式问题已在 6.11 修复，并提供「重画题界」人工兜底，但视觉模型在倾斜/翻拍照片上的定位精度仍需真机实拍校准。P2 与 iPad 阶段需要额外原生能力与 iOS 工具链，尚未启动。
4. **云端模型**：默认 Provider 与模型（影响 Prompt 模板与图片体积上限）、是否多 Provider 同时启用。
5. **冲突策略**：接受 LWW「较新写入覆盖较旧写入」，还是要求保留双方编辑（需改 CRDT，成本显著上升）。

## 10. 参考来源

- 智卷：<https://github.com/xiaozhejiya/error_correction>
- 错题台：<https://cuotitai.com/>
- Apple 本地网络隐私 TN3179：<https://developer.apple.com/cn/documentation/technotes/tn3179-understanding-local-network-privacy>
- Apple DTS 关于后台 HTTP 服务：<https://developer.apple.com/forums/thread/798468>
- `react-native-nitro-http-server`（双端 HTTP 服务、API 与已知限制）：<https://github.com/iwater/react-native-nitro-http-server>
- `react-native-tcp-socket`（RN 双端 TCP 监听能力）：<https://github.com/ancon-labs/react-native-tcp-socket>
- React Native 版本兼容矩阵：<https://reactnative.dev/>
- React Native 0.84（Hermes V1 默认、Node 22 最低）：<https://reactnative.dev/blog/2026/02/11/react-native-0.84>
- React Native 0.82（新架构成为唯一架构）：<https://reactnative.dev/blog/2025/10/08/react-native-0.82>
- React Native 新架构说明（JSI 取代异步桥接）：<https://reactnative.dev/docs/the-new-architecture/landing-page>
- React Native 渲染管线（Host View Tree）：<https://reactnative.dev/architecture/render-pipeline>
- `op-sqlite` 与 `expo-sqlite` 选型记录：<https://github.com/badrusiddique/noor/blob/main/docs/decisions/0003-op-sqlite-primary-expo-sqlite-fallback.md>
- TestFlight 概览：<https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/>
- TestFlight 内部测试：<https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/>
- TestFlight 测试者要求：<https://testflight.apple.com/>
- GitHub REST API 速率限制：<https://docs.github.com/zh/github-ae@latest/rest/overview/rate-limits-for-the-rest-api>
- GitHub Actions 计费与公开仓库免费额度：<https://cicdpipelinecost.com/github-actions-pricing>
- GitHub Actions iOS CI 到 TestFlight 流程：<https://techconcepts.org/blog/github-actions-ios>
- Android 应用内更新（FileProvider / 权限 / 签名）：<https://blog.gitcode.com/be201e384947a58a30192db8f4a06a25.html>
