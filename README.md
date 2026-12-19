# 错题工作台

基于 React Native 的 AI 错题工作台。首期交付 Android：拍照录入后由云端多模态模型结构化，题干、答案、解析与复习排程存本地 SQLite；同一 WiFi 下两台设备配对一次后在前台自动保持同步；Android 从 GitHub Releases 自更新，iPad 后续通过 TestFlight 分发。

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

`.github/workflows/verify.yml` 在推送与 PR 时跑类型检查、lint 和测试。`release-android.yml` 在 tag `v*` 时构建签名 APK，按 ABI 拆成 `arm64-v8a` 与 `armeabi-v7a` 两个包，并把两个 APK、各自的 SHA-256 校验文件与一份 `version.json` 附到 GitHub Release。4 个 Secrets（`ERROR_WORKBENCH_KEYSTORE_BASE64`、`ERROR_WORKBENCH_KEYSTORE_PASSWORD`、`ERROR_WORKBENCH_KEY_ALIAS`、`ERROR_WORKBENCH_KEY_PASSWORD`）齐备时使用正式 release keystore；未配置时退化到仓库内公开的 `debug.keystore`，同一签名在后续未配置 Secrets 的构建间保持一致，因此覆盖升级仍然成立。**首个版本是在未配置 Secrets 的状态下用该公开密钥签名的**；之后若切换为正式 keystore，已安装的旧版本无法覆盖升级，必须卸载重装且本地数据会丢失。App 内检查 `/releases/latest`，用 ETag 条件请求控制频率，下载后校验哈希并唤起系统安装器。发布工作流在安装 Android SDK 组件时保留 `sdkmanager` 输出并校验 `platforms;android-37.0`（或正式通道的 `android-37`）、`platforms;android-35`、`build-tools;37.0.0`、`ndk;27.1.12297006` 四个目录，缺件直接在该步骤报错；`assembleRelease` 失败时另有一步打印 SDK 目录与 JDK 版本快照，避免日志里只剩退出码。

## 首期功能

| 模块 | 落地内容 |
| --- | --- |
| 录入 | 拍照/相册取图压缩到长边 1600px、质量 0.8，云端模型一次返回多道题的题干、公式、答案、解析、知识点、难度、错因、题型标签与归一化题界；结果先进入校对页，候选题默认折叠成一行（含题型标签）、点开才展开编辑并可用 chips 改题型，右侧勾选 chip 折叠态也能直接切换；显式点「＋ 添加题界」后可在原图上拖拽补框，确认后才入库 |
| 存储 | SQLite（`app_setting` 表存设置，`attachment` 表按 SHA-256 内容寻址），API Key 只存 `react-native-keychain`，不写 SQLite、不写同步日志；会经加密会话同步到已配对设备 |
| 错题库 | 虚拟列表 + 按题界裁切的缩略图；「不分组 / 按时间 / 按题型」三选一切换，默认按时间分组且组默认折叠，组标题给出日期或题型、题目数与折叠箭头，可一次全部展开/收起，输入关键词时命中组自动展开；折叠只影响展示，筛选、排序、分页、多选与组卷仍按完整题目集合计算；关键词搜索、待复习/待巩固/已掌握筛选、错因筛选、四种排序（最近更新 / 最近录入 / 最早到期 / 掌握度低）、全部时间/今天/近 7 天/近 30 天的时间范围筛选（按 `updated_at` 的本地日历日 0 点起算）、当前学生与当前学科筛选；长按进入多选，可批量改归属与错因、批量组卷、批量删除；题目详情编辑归属、原图与题界叠图、云端错因诊断与分步解析 |
| 复习 | 卡片先显示题图与题干、点「看答案」再翻出答案与解析；三档自评「不会 / 模糊 / 会了」，按钮上直接预告下次间隔；排程 1/2/4/7/15/30 天，「不会」回第一档、「模糊」同档再练、「会了」进下一档；一轮结束显示完成小结；复习记录 append-only |
| 结构化错因 | 七类错因（概念不清、计算失误、审题偏差、方法不当、粗心大意、记忆遗漏、其他），云端诊断或手写错因文本自动归类，详情页可改；首页统计显示错因分布 |
| 组卷打印 | 从错题库多选或按当前筛选结果进入组卷页（最多带入 60 题 id 列表），页内复用错题库的全套筛选与分组：关键词、待复习/待巩固/已掌握、错因、时间范围、四种排序、不分组/按时间/按题型与折叠；筛掉的题不入卷，折叠只影响显示，收起的组仍按清单顺序参与打印；题目清单逐题可勾选 / 全不选，只打印勾选题且编号连续，单次最多 60 题；「练习卷」只印题干与题图并留作答空白、答案集中放在最后，「错题本」每题一张卡片含答案、解析、错因与掌握度；题图按题界裁切，有空白题图时可优先使用，大小分「自动 / 小 / 中 / 大」四档且默认自动：按题干与答案字数逐题调整，文字越多图越小，最大 85×46mm、最小 40×22mm，原图与空白题图都保留原始比例，一页能排下多题；交给系统打印框架，可接实体打印机或另存为 PDF |
| 每日复习提醒 | 设置页开关与时间（默认四个快捷时刻），到点检查当天到期题，有题才发一条通知，点通知直接进入复习；使用非精确闹钟，重启或改时区后自动重排；只存本机 |
| 原图查看 | 详情页与复习卡点题图进入全屏查看，双指缩放 1～5 倍、拖动平移、双击放大 2.5 倍 / 还原 |
| 新手引导 | 首次启动三步引导（配置云端模型 → 拍照录入 → 按遗忘曲线复习），完成标记只存本机；按钮按下有轻微缩放回弹，复习自评与批量操作有触觉反馈 |
| 同步前快照 | 每次第一次写入对端数据前自动拍一份记录快照（不含附件），保留最近 5 份、两份最少间隔 5 分钟，本机无新改动时跳过；同步页可逐份「回滚到此」，回滚前自动再存一份，回滚结果会同步给对端 |
| 手动 IP 连接 | 同步页显示本机局域网 IP 与端口，mDNS 发现失败时可手动输入对端 `IP:端口` 连接；手动连上的设备并入自动同步 |
| 去手写（实验） | 设置页配置 OpenAI 兼容 `images/edits` 图像编辑模型（地址与 Key 可沿用识别模型）；详情页「生成空白题图」把本题按题界裁出、擦掉作答与批改痕迹，结果作为空白题图保存并随同步传播，组卷可选用 |
| 局域网同步 | 协议 v2：首次六位 PIN 配对一次后持久化 256 位长期密钥；在配对时那个局域网网段里，打开 App、题库有变化、每天到点都会免码自动双向同步，另有 1 分钟兜底轮询；PBKDF2 + AES-256-GCM、字段级 LWW + 墓碑 + 游标、两轮全量收敛、附件按哈希补齐；大模型配置与 API Key 默认随数据同步；换 WiFi 暂停、进后台暂停、回前台恢复 |
| 自更新 | 每次打开 App 后台必查一次 `GET /releases/latest`，回前台与前台每小时唤醒按每日间隔自动检查（ETag 条件请求；检查失败或发现新版但网络条件不满足、下载未启动时 1 小时重试），按本机 ABI 挑对应架构的安装包（约 28~37 MiB，不再是四合一的 114 MiB），交给系统 `DownloadManager` 后台下载，退出 App / 锁屏也继续；断线续传与重试都交给系统下载器自己决定；仅 WiFi 由系统约束、SHA-256 校验后停在「待确认」卡片，包一落地或冷启动发现已下好的包都会直接弹窗问是否安装，**用户点「立即安装」才由 `FileProvider` 唤起系统安装器**；待确认状态落盘，每次打开 App 都重新提醒直到安装或跳过；可关闭自动下载、配置仅 WiFi、跳过指定版本；已校验的 APK 会复用不重复下载；冷启动清理下载目录里不再需要的历史安装包，并作废不比当前版本新的挂起下载与待确认包；资产域名（`github.com`）直连失败时可回退到用户配置的镜像，API 域名不受影响；**升级完成后自动重启**：只有 App 自己唤起安装器才写本机标记，`MY_PACKAGE_REPLACED` 广播消费标记后拉起 App，系统拦住后台启动时留一条「更新完成」通知兜底 |
| 备份 | 导出/导入单文件 JSON 归档（记录 + 附件 base64 + 整包 SHA-256），导入按 LWW 合并而非整库覆盖 |
| 云端模型诊断 | 设置页「测试模型连通性」发一条极短文本请求，展示成功/失败、耗时、HTTP 状态、请求与返回模型、结束原因、返回内容摘要及失败分类（401/403/404/429/5xx、超时、网络不可达、响应格式异常）；判定依据是「HTTP 200 + 合法 chat/completions 结构」，推理型模型返回空 content 也算连通；不上传图片、不写业务数据、15 秒超时 |
| 举一反三 | 题目详情按原题与错因生成 3 道变式题，写入 `generated_variation` 并关联原题；可填写作答并标记答对/答错/仅记录，作答写入 append-only 的 `variation_attempt` |
| 统计 Dashboard | 全部平铺在首页下半部，不再有独立统计 tab；从 `review_attempt` 聚合总正确率、按知识点/难度/学科/学生/最近 14 天的正确率，按当前划分过滤；可让云端模型基于聚合数字生成薄弱点总结（不上传题目原文与图片） |
| AI 流式讲解对话 | 题目详情按上下文开启 SSE 流式对话，RN 的 `XMLHttpRequest` 增量 `readystatechange` 逐字渲染；会话与消息写入 `ai_conversation` / `ai_conversation_message`，可恢复历史会话、停止生成并保留已生成文字；服务忽略 `stream:true` 时降级为一次性回答 |
| 导出 Markdown | 按知识点/难度/来源/学科/学生/大题分组导出单文件 `.md`，只导出当前划分下的题目，题面写明学科与学生；含题目原图引用；引用到的附件复制到同级 `attachments/` 目录，可选择是否包含图片与答案 |
| 题界精度微调 | 校对页对每个题界提供 x/y/width/height 的 0.01 步长微调、整页重置与清除，坐标始终夹在 0..1 且不越出图片；校对页与题目详情页共用等比布局与入库时记下的原图尺寸，框不会在两屏落到不同位置；「重画题界」可在照片上拖一次直接替换云端给的错框，不必重填题干；照片默认不接管手势（滑动只滚动页面），只有点「＋ 添加题界」或「重画题界」才进入一次性拖拽模式，橙框右上角 ✕ 直接删除整道候选题 |
| 录入错题页 | 首页只有一个「录入错题」入口，打开录入页；拍照识别 / 相册识别 / 手动录入在录入页里选，默认选中上次用的方式（只存本机）；识别范围、开始按钮、识别阶段与进度条、取消都在这一页，首页不再显示；识别成功后校对页叠在录入页之上，从校对页返回可直接重拍 |
| 识别等待控制 | 录入页显示已用时与超时上限，可随时「取消识别」，离开录入页也会中止识别；超时与网络失败不再发起第二次云端请求；设置页可选 30/60/120/180 秒上限，识别超时从照片上传完成后起算，上传阶段按同一秒数单独计时 |
| 手动录入回退 | 云端模型未配置或识别失败时，照片不丢弃，自动进入手动录入校对页；配置入口统一在「设置 → AI 设置」，拍照识别与相册识别都在打开相机 / 相册前检查配置；校对页顶部常驻「重新识别」，用同一张照片重跑云端识别 |
| 识别范围口径 | 在录入页选择「只收错题」或「整页全部」，记住上次选择（只存本机）；提示词以可独立判分的最小单位拆题，表格/田字格/填空按格拆，一个候选题只含一个待答项目；带编号的小题以整行为一道题，行内多个空格不按数字拆碎 |
| 听力与抄写不录入 | 提示词把听力题（听录音、Listen and…，不含「听写」）与抄写题（抄写、描红、临写、copy，不含看拼音写词语/组词）剔出候选并在 `skippedSections` 记明；`recognitionFilters.ts` 按大题标题与题干再兜底剔一遍；整页只有这两类题时返回空批次与跳过说明，不再报「云端未返回任何可识别的题目」 |
| 自动识别学科 | 提示词先判断整页学科写入 `subject`；`subjectRecognition.ts` 归一后按同名 → 规范名 → 唯一包含关系对到本机学科档案，对上时整批直接落到该学科并在校对页说明，对不上则保留当前选择并提示手选 |
| 题型标签与列表分组 | 第十一版提示词让云端在录入时给每道题打 `questionType`，`questionType.ts` 把英文枚举、中文标签与常见别名收敛到七类固定题型，认不出或手动录入为「未标注题型」；落 `problem.question_type`（schema 7）、随局域网同步与旧备份补齐传播；校对页可逐题改，错题库据此按题型分组；按时间分组用 `updated_at` 的本地日历日 |
| 合并结果自动拆分 | 云端仍把多个词语用分号或编号合进一道题时，解析层自动拆成独立候选并给出估算题界；校对页还能手动「拆分此候选」（允许按顿号切）、设为大题、指定所属大题 |
| 大题要求补进题干 | 云端逐题的 `sectionTitle` 优先、缺了回落整页 `groupTitle`，本地把「3. 找规律填数」这样的大题要求去掉大题编号后单独一行放在子题题干前（题干已含则不拼）；出卷、复习与详情页都能看到完整题目，不再只有编号那一行 |
| 题干去编号、去冒号、去 LaTeX | 大题要求与子题之间用换行分两行，不再有编号前缀和拼接冒号；第十三版提示词不再要求 `stemLatex`，解析层忽略旧响应里仍带的公式字段，详情页、出卷卷面与 Markdown 导出都不再显示公式行；`stem_latex` 数据列保留只为兼容旧库与同步 |
| 头像放大查看 | `ProfilePhotoViewer.tsx` 按 `photo_sha256` 查出附件相对路径，构造 `boundingBox: null` 的 `ImageViewerTarget` 复用 `ImageViewerScreen`；`ProfilePhotoPressable` 只在有已保存照片时包一层可点头像，四种尺寸与圆角仍由各屏自己渲染 | 顶栏、抽屉学生/学科行、档案划分列表卡与编辑页「当前预览」都能点照片放大；点头像不连带触发整行的抽屉/切换动作；未保存的 `data:` 照片不进查看器 |
| 组卷筛选与分组复用 | `problemListControls.ts` 收敛两屏共用的 chip 选项、时间范围换算、本地筛选/排序与字段适配；错题库把时间范围交给 `searchProblems()` 的 `updatedAfter` SQL 条件，组卷页对已带入的 `ProblemDetail` 数组用同一套本地判定。`buildComposerGroups()` 用带 `detail` 的适配对象复用 `problemGrouping.ts` 的组键、标题、顺序与搜索命中组展开；`GroupHeader` 抽到 `components.tsx` 两屏共用。筛选后的题才入卷，分组顺序即清单顺序，折叠不裁剪入卷集合 |
| 编号小题整行合并 | 第十二版提示词要求「(1)(2)(3)(4) 这样的编号行，一整行只给一道题与一个整行框」；`numberedRowMerging.ts` 再按题界把同一编号行水平相邻的短碎片并回整行，题干/答案/解析拼接、题界取并集并标为需复核；没有编号锚、碎片不足、跨行或跨大题时一律不动 |
| 大题/小题两级结构 | schema 3 给 `problem` 增加 `parent_problem_id` / `is_group`；云端给出整页标题且有多道小题时自动建立大题，大题不进入复习排程、不计入错题总数与掌握度分布，错题库可切换显示分组，详情页显示所属大题与子题列表 |
| 学科与学生档案 | schema 4 新增 `student` 档案表并启用既有 `subject` 档案表，`problem` 增加 `subject_id` / `student_id`；schema 5 给两张档案表加 `avatar_emoji` / `avatar_color` / `photo_sha256` 与 `icon_emoji` / `icon_color`，可自选 emoji 与配色并随局域网同步；schema 8 再给 `subject` 补 `photo_sha256`，学生与学科都能拍照或从相册选照片当头像；设置页「学科与学生」只列清单与新增入口，点「编辑」或「新增」跳到独立的 `src/app/screens/DimensionProfileEditorScreen.tsx` 编辑页（软删除保留题目归属；默认学生也可改名或删除），冷启动幂等写入一个默认学生与九门内置学科；顶栏、抽屉、档案划分列表与编辑页「当前预览」里有照片的头像都能点开全屏查看器放大（双指缩放、拖动、双击复位、返回键关闭），emoji 头像与编辑页刚选但没保存的照片不响应 |
| 维度筛选与录入归属 | 首页 / 错题库 / 复习三个主 tab 顶部是只读顶栏（圆形菜单按钮 + 当前学生 / 学科 / 同步状态），学生与学科统一在侧滑抽屉切换（全部 / 具体档案 / 未分类），学生组另有「＋ 新增学生」入口；录入批次按当前划分落到真实档案，没有学生时题目先不指定归属，校对页可整批改归属，详情页可逐题改；当前选择只存本机，档案本体参与局域网同步 |
| 产品级界面与品牌 | 统一设计令牌与深浅色板、语义状态卡、首页一套四格指标 + 统计区一行紧凑总览、知识点/难度/日期正确率进度条、首页单一「录入错题」主按钮、四项底部导航、中文应用名与自适应启动图标 |
| 题目详情题图 | 详情页默认按题界裁切放大：左右各留题界宽 12% 的上下文、上下各留题界显示高 1.2 倍，橙框按裁切窗口内的百分比重新定位；「▣ 查看整页 / ◎ 只看本题」可切换；点「点击放大」进全屏查看器时直接聚焦本题，查看器按原图像素尺寸解码再等比绘制，不再放大降采样位图 |
| 导航与返回键 | 单 Activity 内用一条路由栈记住来处：主 tab 是底座，二级页（局域网同步、档案划分、档案编辑、设置分类）与覆盖层（录入校对、题目详情、AI 讲解、侧滑抽屉、原图查看、组卷打印、新手引导）按打开顺序入栈；错题库多选等页内状态先消费返回键；Android 返回键与页内返回按钮共用 `goBack()` 逐层回退，返回按钮文案按来处生成；栈空且不在首页时先回首页，已在首页时两秒内再按一次才退出 |
| 大模型配置交换 | 设置页 API Key 明文显示并从钥匙串回填；「复制配置到剪贴板」只导出服务地址、模型名称与 Key 明文三项（不含温度与系统提示词），「从剪贴板导入配置」兼容 0.8.2 及更早的外壳格式，导入时校验 HTTPS 与非空模型名，本机原有温度与提示词保持不变 |
| 界面功能去重 | 录入、四格指标、统计与导出统一在首页；权限提示、云端配置引导、版本更新与本机信息统一收进设置页；权限中心只列「已开启 / 需要开启」，隐藏系统托管与不适用项 |

## 学科与学生划分

数据模型：`student` 表（id、name、grade、note、avatar_emoji、avatar_color、photo_sha256）与 `subject` 表（id、name、sort_order、icon_emoji、icon_color、photo_sha256）都带同步元数据与墓碑，`problem` 有可空的 `subject_id TEXT` / `student_id TEXT`。两张表都登记进 `SYNCHRONIZED_TABLE_NAMES` 与 `entityDefinitions.ts`，档案外观与照片摘要列全部纳入 `fieldColumns`；schema 5 加学生照片列、schema 8 加学科照片列，都只加列，不改变题目归属，也不触发 `assignLegacyProblems`。schema 9 删掉 `subject.grade`：学科档案不再有年级，学生档案的年级与备注保留；已有库靠 `TABLE_REBUILD_MIGRATIONS` 重建 `subject` 表删列，同步字段与旧备份归一化同步去掉该字段。

冷启动 `ensureDefaultDimensions()` 幂等写入固定标识：默认学生 `default-student`（显示名「默认学生」），内置九门学科 `default-subject-chinese / mathematics / english / physics / chemistry / biology / history / geography / politics`。九门学科种子带固定 `iconEmoji` / `iconColor`，默认学生带固定头像 emoji 与配色；升级后已有的档案行外观列保持 `NULL`，由展示层按名称映射兜底，不会在升级瞬间改写用户档案。固定 id 保证两台设备各自首次启动后同步不会产生重复档案。默认学生与内置学科一样可改名或删除，`softDeleteDimensionProfile()` 只写墓碑；`ensureDefaultDimensions()` 用 `recordExists()` 查标识，行仍在表里就不会重新 INSERT 或复活它。新录入归属改由 `captureAssignment.ts` 决定：当前选中的真实学生优先，选「全部」「未分配」或选中档案已删除时回落到列表第一个学生，没有学生时题目先不指定归属；学科只在选中真实档案时写入。仅当从 schema 3 及更早版本升级（`appliedVersion > 0 && appliedVersion < 4`）时，把 `student_id IS NULL` 的旧题一次性归入默认学生，并更新 `updated_at` / `modified_by_device_id` / `version` 且逐题登记变更日志，让这次归属能同步到另一台设备；全新安装不执行回填，学科一律留空由用户指定。

筛选口径由 `dimensionFilter.ts` 统一生成：`__all__` 不加条件、具体档案 id 走等值匹配、`__unclassified__` 走 `IS NULL`。`countProblems()`、`countDueReviews()`、`getWorkbenchStatistics()`、`searchProblems()`、`listDueReviewProblems()` 都接受 `DimensionSelection`；涉及 `review_schedule` / `review_attempt` 的查询 `JOIN problem p` 才能按 `p.student_id` / `p.subject_id` 过滤。统计 Dashboard 的 `bySubject` / `byStudent` 来自 `listReviewAttemptDetails()` 的 `LEFT JOIN subject / student`，纯 JS 侧再按当前划分过滤。

当前学生 / 当前学科存 `app_setting` 的 `local_active_student_id` / `local_active_subject_id`，`local_` 前缀由 `isLocalOnlySetting()` 排除，不参与局域网同步：每台设备可以有自己的查看口径，档案本身仍然同步。抽屉选择「全部」或「未分配」时新录入不会写入 `__all__` / `__unclassified__`，而是由 `captureAssignment.ts` 落到列表第一个学生（没有学生时留空），学科留空；校对页整批归属与详情页逐题归属可覆盖。档案被软删除或同步移除后，当前选择自动回落到「全部」。

旧 `.ewbbackup` 兼容：`normalizeLegacyBackupRecords()` 对 schema < 4 的 `problem` 记录补 `subject_id = null` / `student_id = DEFAULT_STUDENT_ID`（schema 1 / 2 同时补 `parent_problem_id = null` / `is_group = 0`），对 schema < 5 的 `student` 记录补三个外观列为 `null`、`subject` 记录补两个外观列为 `null`，schema >= 5 原样返回，已带字段不覆盖；校验和仍按归档内记录的 `schemaVersion` 计算。补齐外观列是必需的：`recordStore.writeRecord()` 遇到 `fieldColumns` 缺字段会直接抛错并拒绝该条记录。同步协议要求两端 `schemaVersion` 一致，混用 v0.6.2（schema 4）与 v0.7.0（schema 5）会被能力协商拒绝，两端需一起升级。

## 档案图标与配色

`student.avatar_emoji` / `avatar_color` 与 `subject.icon_emoji` / `icon_color` 是可编辑的业务数据：设置页「学科与学生」的每张卡片显示当前图标与配色，表单里可以填一个 emoji 或单个字符、点选预设 emoji、从固定六色色板挑配色，也能选「自动」把字段清空。九门内置学科首次写入就带固定图标与配色；同一份档案改了名字、出现同名学生，图标都不再跟着变。`photo_sha256` 现在是学生与学科共有的照片摘要列：编辑页并排给「拍照」「从相册选」，有照片时还能「移除照片」回到 emoji / 配色。取图压到长边 512、质量 0.8，选中的图片先留在内存里，只有保存时才由 `src/feature/dimensions/profilePhoto.ts` 算 SHA-256、写进内容寻址的 `attachments/` 目录并登记 `attachment` 表（`source_type='profile-photo'`）；取消编辑不会留下孤儿附件。登记后照片自动进入 `listAttachmentInventory()`，随局域网同步与 `.ewbbackup` 备份传播，档案表只存摘要，同步协议与附件载荷格式都不用改。展示时 `resolveProfilePhotoUri()` 按摘要查 `mime_type` 拼出 `file://` 路径，有照片就盖住字形；摘要非法或附件还没同步到位时回退到 emoji。编辑页预览、档案划分列表卡片、侧滑抽屉学生/学科行与三个主 tab 的顶部摘要条（只显示当前学生照片）共四处都按这个口径显示。

写入前由 `src/feature/dimensions/dimensionAppearance.ts` 归一化：emoji 去掉首尾空白、最多 8 个 Unicode 码点、拒绝控制字符；颜色只接受 `DIMENSION_COLOR_CHOICES` 里的六个加深语义色（白色前景均满足 WCAG AA 4.5:1），非法值按 `null` 处理。展示层 `resolveStudentAvatar()` / `resolveSubjectIcon()` 优先用字段值，字段为空或同步过来非法值时回退到 `dimensionPresentation.ts` 的按名称映射：学生取首字并按稳定哈希取底色，学科按名称关键词匹配 emoji、其余按哈希取兜底图标；同名档案在两台设备上仍然得到相同的视觉结果。

新列同时进入 `COLUMN_MIGRATIONS`（旧库冷启动 `PRAGMA table_info` + `ALTER TABLE`）与 `entityDefinitions.ts` 的 `fieldColumns`，所以自定义图标会随局域网同步传播；`normalizeLegacyBackupRecords()` 保证旧归档可导入。回归约束见 `__tests__/dimensionAppearance.test.ts`、`__tests__/synchronizationInvariants.test.ts`、`__tests__/archiveFormat.test.ts`。

## 大模型配置与凭据交换

设置页的 API Key 输入框去掉 `secureTextEntry`，进入页面时从 `react-native-keychain` 读回明文回填，保存后仍保持明文可见。配置本体存在 `ai_provider_config` 表并参与局域网同步，Key 只存钥匙串、不写 SQLite、不写同步日志。

剪贴板交换用 `src/feature/settings/providerConfigTransfer.ts` 的纯格式层：导出内容只有三项 `{ "baseUrl", "modelName", "apiKey" }`（apiKey 为明文），温度与系统提示词不导出；解析时校验 HTTPS、非空模型名与三项均为文本，并兼容 0.8.2 及更早版本带 `format = error-workbench-provider-configuration` 外壳的旧格式（只取其中三项）。设置页「复制配置到剪贴板」与「从剪贴板导入配置」调用 `readProviderConfigurationTransfer()` / `applyProviderConfigurationTransfer()`；导入只改这三项，本机原有温度与提示词保持不变，Key 为空则不覆盖已有凭据。剪贴板是系统共享区域，UI 明确提示用完覆盖。

## 后台下载更新包与确认安装

自动检查的触发点是冷启动、回到前台、前台每小时唤醒。冷启动带 `startup` 标记：绕开上次成功检查后的每日间隔，每次打开 App 都发一次后台条件请求；自动检查开关仍生效，上次检查失败后的 1 小时重试窗口也不绕过。回前台与前台唤醒由 `shouldRunAutomaticCheck()` 按每日间隔节流（硬下限 30 分钟），失败或「有新版但网络条件不满足、下载没启动」时按 1 小时重试。用户点「立即检查」传 `forced=true`，连开关与节流一起绕过。冷启动若已有有效的挂起系统下载，会先附着并把它下完，此时不额外发检查请求。检查到新版且 `shouldDownloadAutomatically()` 放行后，下载交给 Android 系统 `DownloadManager`，而不是留在 App 进程里：`UpdateDownloadManagerModule.kt` 提供 `enqueue` / `query` / `remove` / `supportedAbis`，用 `setDestinationInExternalFilesDir(context, "update", "<apk>")` 把包写到与 `RNFS.ExternalDirectoryPath/update` 和 `FileProvider` 一致的位置。目录必须放在 `dirType` 参数、`subPath` 只能传文件名：系统内部用 `Uri.withAppendedPath` 拼接整个 `subPath`，含 `/` 会被编码成 `%2F` 而不会形成子目录。`wifiOnly` 时 `setAllowedNetworkTypes(NETWORK_WIFI)`，切到蜂窝网络由系统自动暂停。下载由系统进程承担，App 里没有前台服务，也不需要 `FOREGROUND_SERVICE` 或 `POST_NOTIFICATIONS` 授权；进度与完成通知由系统下载器显示。

挂起任务记在 `local_background_update_download`（`local_` 前缀不参与局域网同步）：下载 id、Release 信息、目标相对路径、`wifiOnly` 与入队时间。解析时严格校验字段类型、下载 id 与路径前缀，坏 JSON 或含路径穿越的状态一律丢弃；`abi` 与 `apkSizeBytes` 是 v0.8.6 新增字段，旧状态缺了也能恢复，只是退化成「架构未知、长度未知」。冷启动和回前台时 `useAutomaticUpdate` 先读这个状态再走常规检查：同一版本直接附着既有下载不重复入队，换了版本就取消旧任务、删掉旧文件再重新入队；单次前台轮询最多等 1 小时，超时返回「后台下载中」但保留挂起状态，下次回前台继续。

下载是一个整包任务：目标直接写 `update/<包名>.apk`，App 不插手传输过程。断线要不要续、从哪里接着下、重试几次，全部由系统决定——`DownloadManager` 自己记 ETag 并在重试时发 Range。系统判定失败后 App 不再另起炉灶重入队，而是清掉挂起状态与残包，交给下一轮自动检查。

v0.8.8 之前这里是 App 自己拆分片：每轮只下 `update/<包名>.chunk.apk`，结束后用原生 `appendFile` 追加进 `update/<包名>.part.apk`，下一轮带 `Range: bytes=<已有字节>-` 续传。这套做法在把 AOSP `DownloadThread` 换成厂商内核的 ROM 上会出事。MIUI 用的是迅雷内核（日志里是 `DMS_XLDownloadThread`），它从续传响应的 `Content-Range: bytes 30000000-38138001/38138002` 里取**整包长度**当本次任务目标，而分片实际只传剩余那一段，于是任务永远到不了目标：状态恒为 `running`、不上报成功，界面停在「正在后台下载更新包… 100%」；随后它会丢掉 `Range` 从 0 把整包重下一遍（真机取证：分片文件开头变成 `PK\x03\x04`，长度一路涨到 30 MB+）。省下的那点流量最后连本带利还了回去，于是整套分片续传连同原生层的 `Range` 请求头与 `appendFile` 一并删除。不带 `Range` 的整包任务在同一台设备上一直是正常的。

### 资产下载镜像

检查更新要连两个域名：`api.github.com` 取 Release 列表，`github.com` 取 `version.json` 与 APK。这两条链路互相独立，实测存在前者 5/5 返回 200、后者 0/5 全部超时的网络（两台不同厂商的设备、同一 WiFi 下表现一致，而同一时刻设备上 `curl` 直连 `api.github.com` 10/10 成功）。这种情况下整条更新链路都卡在第二步，而两步失败时抛的都是 okhttp 的 `Network request failed`，所以失败消息里会写明环节：「连接 api.github.com 失败：…」与「下载 version.json 失败：…」。

设置页的「资产下载镜像」可以填一个 ghproxy 一类「前缀 + 完整原始地址」的加速站，留空表示只走直连。策略是**直连优先**：网络正常时不会碰镜像，只有直连这一步失败才改走它；一旦 `version.json` 是从镜像取到的，`apkDownloadUrl` 也会一并改写成镜像地址——两者在同一个域名上，没理由认为 APK 单独能通。两条路都失败时消息会把两边的原因都带上（「直连 … ，镜像 …」），免得排查时误以为另一条没试过。镜像是否可信由使用者自行判断，下载完成后仍按 `version.json` 里的 SHA-256 校验；安装包字节数始终取自 `api.github.com` 返回的资产 `size`，不受镜像影响。镜像前缀存在 `release_asset_mirror_prefix`，属于用户偏好而非本机状态，会随局域网同步带到其它设备。

系统下载器报告成功后，App 会重新算一次 SHA-256，然后停在设置页 GitHub 自更新分类里的「更新包已就绪，等待确认」卡片；下次冷启动恢复出这个包时会直接弹窗问是否安装，同样**不会自动唤起安装器**；进程在下载途中被回收也不影响这一步。`DownloadManager.remove()` 明确会删除已下载文件（部分或完整），且文件清理由系统服务异步执行，所以顺序是：先用 `RNFS.moveFile()` 把包从 `update/<版本>.apk` 搬到 `update/error-workbench-install.apk`（系统下载器不再管理、仍在 `FileProvider` 允许的目录内），再 `remove()` 清掉系统下载记录，最后用 `verifyDownloadedApk()` 校验。搬迁失败时跳过 `remove()`、直接从原路径校验，宁可保留一条系统下载记录也不把包删掉。入队前会清掉目标路径上的残留包，避免系统下载器拒绝覆盖；原生模块缺失或入队抛异常时自动退回原来的 RNFS 前台下载，不会让自动更新停摆。

下载完成、复用已校验包、回前台恢复挂起下载、手动点「下载更新包」四条路径的终点完全一致：返回 `ready-to-install`，由 `useAutomaticUpdate` 把待确认包同时放进内存 state 与 `app_setting`，GitHub 自更新分类页显示版本号、校验结果与「立即安装 / 稍后再说」两个按钮。只有 `confirmInstall` 会调用 `installDownloadedApplicationUpdate()` → `verifyDownloadedApkAndInstall()`，它重新校验 SHA-256、检查「安装未知应用」权限、再 `installApk()` 唤起系统安装器；下载链路里没有任何一处调用安装。缺少安装权限时确认卡保留，开启权限回来再点一次即可；校验不通过会删包并清掉确认卡。

覆盖安装会杀掉原来的进程，系统安装器完成页不会自动拉起 App。`ApkInstallerModule.install()` 在成功唤起安装器后由 `UpdateRestartController.prepare()` 写一份本机标记（从 APK 读出的目标 `versionCode` + 发起时间），静态注册的 `UpdateRestartReceiver` 收到 `android.intent.action.MY_PACKAGE_REPLACED` 时消费并清掉标记：时间窗 30 分钟、当前已装版本不低于目标版本才认为装成功，然后启动 `MainActivity`。adb 覆盖安装与应用商店更新不写标记，不会被弹起。Android 10+ 限制后台启动 Activity，API 34 起 `PendingIntent` 的创建方与发送方都要用 `ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED` 显式 opt-in；被系统拦住时不会抛异常，所以同时发一条「更新完成」通知兜底，`MainApplication.onCreate()` 在 App 成功启动后把它取消。这条链路不改变「不允许静默安装」的前提：用户仍要在系统安装器里点一次确认。

待确认状态写进 `local_pending_update_confirmation`（`local_` 前缀不参与局域网同步：另一台设备上并没有这个 APK 文件）。冷启动时 `useAutomaticUpdate` 先恢复它，**不受每日检查节流的限制**——包已经躺在磁盘上，每次打开 App 都应该被问一次要不要装。恢复前会重新算一遍 SHA-256，包被清理过、被换过或根本不是这个版本时就丢弃记录；用户已经「跳过此版本」的也不再提醒。持久化的只是「有个包等你确认」，不是安装动作本身：退出 App 或进程被回收都不会自动安装。冷启动恢复成功、以及本次会话里下载完成（`applyDownloadResult()` 的 `ready-to-install`，含自动检查、回前台附着系统下载器与手动下载）都用 `Alert` 弹一次窗，三个动作与设置页确认卡共用同一组回调：`稍后再说` / `跳过此版本` / `立即安装`，弹窗文案由 `pendingUpdatePrompt.ts` 生成；点弹窗外部关闭等同于「稍后再说」。同一个版本在一次会话里只问一次，避免点完「稍后再说」被复用的安装包反复打断；记录仍留着，下次打开 App 会再问。「稍后再说」只关掉本次会话的确认卡、记录保留，下次打开继续提醒；「立即安装」成功、校验失败或「跳过此版本」才清掉记录。

挂起的下载与待确认的安装包都记在本机，App 升级或用户「跳过此版本」之后它们不会自动消失：旧记录指向的版本可能已经不比当前版本新了，接着下完或照常提醒，最后只会得到一张装不上的降级确认卡。两处共用同一个判据——记录里的 `versionCode` 不高于已装版本、或已被跳过即作废。恢复待确认时命中就丢掉记录不再提醒；挂起下载命中则取消系统任务、清掉状态并删掉残包，这一步排在目录清理之前，那个包这时才算没用，清理正好把它一并带走。

恢复完待确认状态之后，冷启动还会清理一次 `update/` 目录：保留待确认的安装包与在途下载正在写的那个文件，其余 `.apk` 全部删除，v0.8.8 及更早留下的 `.chunk.apk` 与 `.part.apk` 也在此一并清掉。清理按白名单而不是「删掉旧版本」来做，按版本号猜会误删正在下载的包；排在恢复之后，是因为恢复过程可能判定记录作废，那个包这时才算真的没用。这一步是真机实测补上的——前台回退下载按「一个版本一个文件名」写盘，装完也不会删，设备上实测堆到过 494 MiB 的历史安装包。

## 安装包按 ABI 拆分

v0.8.5 的 APK 是 114.3 MiB 的四合一通用包，其中四份原生库压缩后占 105.7 MiB、整整 93%，非 `lib/` 的 dex、assets、res 加起来只有 7.9 MiB。真正能把体积降一个数量级的只有按 ABI 拆包，开 R8 最多再省两三兆还要冒 RN 反射被裁的风险，不值得。

`gradle.properties` 的 `reactNativeArchitectures` 只保留 `armeabi-v7a,arm64-v8a`（x86 / x86_64 只有模拟器用得上，发行版不分发），`app/build.gradle` 开 `splits.abi` 且 `universalApk false`，每个版本产出两个包：

| 产物 | 体积 |
| --- | --- |
| `error-workbench-<version>-arm64-v8a.apk` | 约 36 MiB |
| `error-workbench-<version>-armeabi-v7a.apk` | 约 27 MiB |
| 原先的四合一通用包 | 114.3 MiB |

两个 split **共用同一个 `versionCode`**：刻意不设 `output.versionCodeOverride`，因为自更新靠「`versionCode` 严格递增」判断有没有新版，一旦给架构加偏移，换架构安装就会出现版本号倒退。本地要跑模拟器时用 `-PreactNativeArchitectures=x86_64` 在命令行覆盖即可。

`version.json` 用 `variants` 列出全部产物（`abi` / `apkFileName` / `sha256`），顶层的 `apkFileName` 与 `sha256` 仍然指向 arm64-v8a 包——v0.8.5 及更早的客户端不认识 `variants`，只会读这两个顶层字段。新客户端通过原生 `supportedAbis()` 拿到 `Build.SUPPORTED_ABIS`，按系统给出的优先级顺序在 `variants` 里取第一个匹配项；拿不到设备架构或元数据没有 `variants` 时回落到顶层包，有 `variants` 却一个架构都对不上时如实报「与本机架构不匹配」，不下发一个装上就崩的包。安装包字节数取自 GitHub 资产的 `size` 字段，断点续传据此判断下完没有。发版流水线还有一道闸门：任何单包超过 70 MiB 就直接失败，防止 `splits.abi` 哪天失效又悄悄退回通用包。

## 一次配对与前台实时同步

同步协议从 v1 升到 v2，`SESSION_ADDITIONAL_AUTHENTICATED_DATA` 同步改为 `protocol-v2`；两端协议版本不一致会被 `fetchCapabilities()` 直接拒绝，请把两台设备都升级到同一版本。

每台设备首次使用时生成并持久化三个 `local_` 本机设置：`local_pairing_secret`（256 位长期密钥）、`local_pairing_salt`、`local_pairing_code`（六位配对码），重启不变。没有已配对设备时临时服务走 `code` 模式，用「六位码 + 盐」派生会话密钥；首次 `/pair` 成功后，两端在加密响应里交换各自的长期密钥并写进 `local_paired_peers`，服务重启即切到 `persistent` 模式，用「长期密钥 + 广播盐」派生会话密钥，不再需要人工输码。服务端在首次配对后并不会重启、仍广播 `code` 模式，所以配对响应同时下发持久配对码，配对请求也带回本机的 `clientPairingCode`，客户端把对端配对码连同长期密钥一起保存：`findPairedPeerService()` 对 `persistent` 服务用长期密钥、对 `code` 服务用已保存的配对码，同一会话内就能免输入重连，不必等任一端重启。`pull` / `push` 始终携带 `credentials`，不再有两端开关；凭据只落钥匙串。

前台循环由 `src/app/useRealtimeSynchronization.ts` 管理：App 冷启动且数据库就绪后自动启动临时服务并持续 NSD 扫描，两端都在前台时按 `deviceIdentifier` 字典序选出发起方；`shouldInitiateSynchronization()` 保证同一时刻只有一个方向发起，避免并发全量收敛。自动同步有四类触发：打开 App（扫描到已配对设备就立刻发起，不等轮询间隔）、题库有本机新写入、距上次成功同步满一天、1 分钟兜底轮询。触发策略在 `src/feature/synchronization/automaticSynchronizationPolicy.ts`，`shouldRunAutomaticSynchronization()` 统一判定前台状态、忙碌、配对、发现结果、发起方、网段与游标；本机状态由 `automaticSynchronizationState.ts` 用三个 `local_` 键保存：`local_automatic_synchronization_network`（配对时的 IPv4 /24 网段）、`local_automatic_synchronization_last_synced_at`、`local_automatic_synchronization_cursor`，都不参与局域网同步。

「对应 WiFi」用 `src/platform/networkAddress.ts` 的 `listLanAddresses()` 给出本机 IPv4（`NetworkAddressModule.kt` 只读网卡，无需位置权限），取前三段作 /24 网段：配对成立时记一次，之后每次触发都比对当前网段，不同就暂停自动同步并在同步页事件里提示一次。旧版本已有配对但没有网段记录时，数据库就绪后按当前局域网补记一次，避免升级后永久停摆。题库变化靠 `changeLog.ts` 的 `getCurrentSynchronizationCursor()` 与上次成功同步时的游标比对；同步成功自身也会刷新界面，此时游标已对齐，不会自激。App 没打开时不会后台同步，下次打开按「打开 App」触发，并在日志里标明距上次同步已满一天。进后台立即停服务、停扫描并中止在途请求，回前台自动恢复，不引入 Android 后台常驻服务。同步页只展示状态与首次配对入口，不再各自启停服务或单独扫描。清除配对记录会同时更换六位配对码，并让服务退回 `code` 模式。

## 同步前快照、回滚与手动 IP

客户端第一次拿到非空的 pull 结果、或服务端第一次收到非空的 push 时，先调用 `beforeApplyingRemoteRecords(对端名称)` 拍一份快照再写库；拍快照失败则中止本轮同步（服务端返回 500），不会在没有退路的情况下写入对端数据。快照由 `src/feature/backup/synchronizationSnapshot.ts` 写到 `DocumentDirectory/synchronization-snapshots/`，格式与备份归档一致但只含记录；保留 5 份、最小间隔 5 分钟，变更日志游标自上次快照以来没变时跳过，系统时间被往回调时照拍。

回滚不能直接把旧记录写回去：普通导入走 LWW，旧时间戳一定输给当前数据。`planSnapshotRestore()` 因此用新时间戳（`max(now, 当前 updatedAt + 1)`）与新版本号重写快照里的每条记录并登记变更日志，快照之后新增的记录写墓碑，追加型实体（复习记录、变式题作答等）只补缺失的；整批在一个事务里执行，对端下次同步时也会跟着回滚。回滚前会先补拍一份「回滚前自动保存」，可以再回滚回来。

设备标识、配对密钥、同步游标等 `local_*` 设置由 `isDeviceLocalRecord()` 在推送、全量读取、接收、快照与回滚各处过滤，不会离开本机，也不会被对端覆盖。

同步页显示本机 `IP:端口`（原生 `NetworkAddress` 模块读网卡，WLAN / 热点优先，过滤蜂窝与回环）。mDNS 发现不到对端时可手动输入对端地址：`parseManualHostAddress()` 只接受 IPv4，容忍 `http://` 前缀、结尾斜杠与全角冒号；先明文 GET `/capabilities` 探测（5 秒超时），再拼成与扫描结果同形的服务对象并入服务列表，之后的配对与自动同步与 mDNS 发现的设备完全一致。

## 去手写（实验）

AI 设置页「去手写（实验）」配置图像编辑模型：模型名称留空即关闭；服务地址与 API Key 留空时沿用识别用的云端模型。地址与模型名称存 `app_setting`（`image_edit_base_url` / `image_edit_model_name`）并随同步传播，API Key 存钥匙串标识 `image-edit-provider`，和大模型凭据一起经加密信封同步。

详情页「生成空白题图」的链路在 `src/feature/handwriting_removal/`：原生 `ImageCrop` 模块按 EXIF 旋正、按题界外扩 2% 裁出单题、长边缩到 1536px 存成 JPEG → multipart POST 到 `<地址>/images/edits`（地址写成 `/v1`、`/v1/images/edits` 或 `/v1/chat/completions` 都能识别）→ 兼容 `b64_json` 与 `url` 两种返回 → 按魔数判断图片类型、算 SHA-256 落盘 → 以 `role = 'handwriting-removed'` 关联到本题。每道题最多一张空白题图，重新生成时旧图写墓碑，对端同步后也会换成新图；删除空白题图不影响原图。生成可随时取消，超时 3 分钟。组卷打印的「优先使用空白题图」只对练习卷生效。

## 界面与品牌

界面令牌集中在 `src/app/theme.ts`（主色 `#6C4CF1`、浅底 `#F1ECFF`；图形填充色成功 `#10B981`、警示 `#EF5350`、暖橙 `#F59E0B`、信息 `#3B82F6`；浅底上的语义文字色是加深版 `#0A7353` / `#C93B3B` / `#A1600A` / `#2159C7`，间距 4/8/12/16/20/28，圆角 8/12/16/20/pill，卡片与浮层两级阴影），`src/app/styles.ts` 保留原有 `applicationStyles` 属性名并 re-export 令牌，`src/app/components.tsx` 提供品牌 Logo、页头、二级页统一圆形页头（圆形返回箭头 + 居中标题）、统计卡、语义 pill、提示条、进度条、空状态与快捷入口等组件。

首页为品牌头 + 「录入错题」按钮 + 四格统计 + 统计与导出，不再重复展示权限、云端配置、版本更新与本机信息，也不再有独立的统计 tab。录入只有一个整宽的「＋ 录入错题」按钮，打开 `CaptureScreen`（录入错题页）；拍照识别 / 相册识别 / 手动录入三种方式、识别范围与识别进度都在那一页，原来的「拍照录入 + ▧ 选照片 + 手动录入」三个入口已合并；原来的快捷录入区（从相册、手动录入、快速入库、其它录入方式）整块删除；`captureAndStoreAllProblems()` 作为底层不经校对直接入库的能力仍保留，但当前界面不再提供入口。首页上半部只保留一套四格指标（累计错题、今日待练、已掌握、今日复习），下半部 `HomeStatisticsSections` 用一行紧凑总览（累计作答 · 答对 · 正确率 · 涉及题目）+ 语义色 pill 与进度条展示知识点、难度、学科、学生与最近 14 天的正确率，薄弱点总结与 Markdown 导出也一起平铺在首页，避免再放第二套四格卡。首页 / 错题库 / 复习三个主 tab 顶部共用 `DimensionSummaryBar` 顶栏（圆形菜单按钮，大字当前学生，小字当前学科与同步状态，整行点击打开侧滑抽屉），不再在这些页面放置可点选的学生 / 学科 chip，录入校对、题目详情、同步、档案管理等 overlay 页连顶栏也不显示；设置页的「学科与学生」入口或侧滑抽屉「＋ 新增科目」进入 `DimensionManagementScreen`，从设置页进入时底部仍高亮「设置」，返回目标按来处生成。底部导航四项（首页 / 错题库 / 复习 / 设置），局域网同步入口收进设置页；设置页承载明文 API Key、剪贴板配置交换、GitHub 自更新与权限中心（只列「已开启 / 需要开启」）。`docs/ui-preview.html` 是十五屏静态预览（首页录入入口、错题库、首页 · 统计与导出、校对、学科与学生档案、设置分类入口、局域网同步、学科与学生抽屉、档案图标与配色、更新包待确认、复习三档、组卷打印、原图查看与空白题图、每日提醒与去手写设置、录入错题）与色板，直接用浏览器打开即可查看，不需要编译 App。页面位置由 `src/app/navigationStack.ts` 的一条路由栈统一管理，Android 返回键与页内返回按钮共用 `goBack()`，逐层回到真实来处；返回按钮文案按来处生成（从复习 tab 进题目详情显示「返回复习」）；所有二级页与覆盖层页统一由 `CircularPageHeader` 渲染左上角圆形箭头 + 同排居中标题 + 居中副标题，文案转为无障碍标签，主 tab 页仍用品牌竖条页头。全屏原图查看器固定深色底，用白底圆按钮；录入错题页识别中点圆形箭头会取消，并在副标题里注明。栈退空后非首页 tab 先回首页，已在首页时两秒内再按一次返回键才退出，并提示「再按一次返回键退出」。

**设置分类**：设置主页只列七个入口，`src/app/settingsCategories.ts` 是分类的唯一定义；点进去由 `navigationStack.ts` 的 `settings-category` 路由打开各自的二级页，学科与学生、局域网同步沿用原有页面。五个分类页由 `src/app/screens/settings/SettingsCategoryScreen.tsx` 统一分发（圆形返回页头 + 分类标题），各自读自己需要的设置，切页即刷新；主页不再平铺表单、开关与状态卡。自更新徽标直接显示在主页的「GitHub 自更新」入口上，进分类页再检查、下载与确认安装；新手引导完成与录入页「去设置 AI 设置」直达 AI 设置分类页。回归见 `__tests__/settingsCategories.test.ts`。

Android 15+ 强制 edge-to-edge，内容默认画到状态栏下面。根布局用 `react-native-safe-area-context` 的 `SafeAreaProvider` + `SafeAreaView` 处理上下左右 inset（顶部避开状态栏、底部避开系统手势条），`StatusBar` 的图标配色跟随系统深浅色；诊断页不依赖这个原生组件，用 `react-native` 自带的 `StatusBar.currentHeight` 做纯 JS 顶部留白。`react-native` 内置的 `SafeAreaView` 在 Android 上只是普通 `View`，不能替代。

品牌标记「圈中的小纸片」：一张折了角的奶油色错题纸片，带着「哎呀」的小脸，被老师批改用的红笔圈像行星环一样环绕（上半圈在纸片后、下半圈在纸片前，收笔越过起笔向外散开）。折角对应收进错题本，红圈对应圈定题界，越过起笔的收尾对应错题会再回来复习。

| 资源 | 位置 |
| --- | --- |
| 矢量源稿 | `assets/brand/logo.svg` |
| 品牌 PNG | `assets/brand/logo-1024.png`、`logo-mark-1024.png`、`play-store-512.png`、App 内使用的 `logo-192.png` |
| 再生成脚本 | `python scripts/generate_brand_assets.py`（Python 3 + Pillow）；同时把 Logo 以内嵌 data URI 同步到 `docs/ui-preview.html`，预览页可离线打开 |
| Android 启动图标 | `android/app/src/main/res/mipmap-*/ic_launcher.png` 与 `ic_launcher_round.png`（五档密度）；Android 8.0+ 走 `mipmap-anydpi-v26/ic_launcher.xml` + `drawable/ic_launcher_foreground.xml` |
| 通知栏小图标 | `drawable/ic_notification_review.xml`（单色剪影：折角纸片 + 镂空的脸） |
| 应用名与主题色 | `android/app/src/main/res/values/strings.xml`（错题工作台）、`colors.xml`、`styles.xml` |

所有形状只在生成脚本里定义一次：先在 0～1 单位坐标里算成多边形，再分别输出 PNG、SVG、自适应图标前景与通知栏剪影两份 vector drawable；App 内的 `BrandLogo` 直接显示 `logo-192.png`。改形状只改脚本，重新运行即可，`__tests__/brandAndTopBar.test.ts` 会检查生成物的颜色、前后图层顺序与路径闭合。

底部导航栏按 `BOTTOM_TAB_BAR_HEIGHT`（`src/app/theme.ts`）定高，图标与标签不参与系统字体缩放；所有滚动页共用的 `applicationStyles.content` 把下边缘内边距取成「栏高 + `SPACING.large`」，保证滚到底时最后一块内容能完整露在栏上方。此前栏高由 flex 撑开、内边距写死 48，系统字体放大后栏高可达 183，设置页「保存模型配置」「复制配置到剪贴板」「从剪贴板导入配置」三个按钮会永久压在栏下面点不到。`__tests__/bottomTabBarLayout.test.ts` 锁住这条约束。

## 学科与学生抽屉

三个主 tab 的顶栏左边是圆形菜单按钮（上长下短两道横线），右边大字写当前学生，小字写当前学科、同步状态圆点与「已同步 / 待首次同步 / 仅本机」，整行点击打开 `src/app/DimensionDrawer.tsx` 的侧滑抽屉：遮罩压暗后面的页面，抽屉是固定深蓝品牌面（`DRAWER_COLORS`，不随明暗主题变化），点遮罩、右上角 ✕ 或 Android 返回键（由全局路由栈弹出栈顶）关闭。上半部是「家庭成员切换」，顺序为「全部学生 → 真实档案」，末尾是 `＋ 新增学生`，真实档案每行圆形头像 + `姓名 · 年级`，当前项整行浅紫底 + 紫色描边 + 右侧勾选；下半部是学科列表，顺序为「全部学科 → 真实档案 → 未分类学科」，真实档案每行一个带配色的 emoji 图标，当前项整行紫色圆角高亮；学科组末尾的 `＋ 新增科目` 与它共用 `DrawerAddRow`，两个入口都跳到已有的「档案划分」页，不在抽屉里再做一套增删改。特殊筛选值用固定字形与中性底色，同样会被高亮。

头像与学科图标优先读 `student` / `subject` 上的 emoji 与配色字段，字段为空或值非法时才由 `src/feature/dimensions/dimensionPresentation.ts` 按名称推导：学生取名称首字并按稳定哈希从六色色板取底色，九门内置学科与科学、音乐、美术、体育、信息技术等常见名称有固定 emoji，改名后含关键词仍沿用原图标，其余自定义学科按哈希取兜底图标。字段优先的解析在 `dimensionAppearance.ts`，会随局域网同步与备份一起走；白色首字与所有头像底色都通过 WCAG AA 4.5:1 对比度回归。

档案划分页 `DimensionManagementScreen.tsx` 只列学生 / 学科卡片、题目数与「编辑 / 删除」，并给每组一个「＋ 新增学生档案 / 新增学科档案」入口。点「编辑」或「新增」都由 `onOpenEditor` 走 `dimension-profile-editor` 路由打开独立的 `DimensionProfileEditorScreen.tsx`：`profileIdentifier === null` 是新增，非空是编辑；名称、年级与备注（仅学生）、emoji 预设、圆形色板与当前预览都在那一页，保存、取消、删除后回到列表。标题、emoji 与配色的文案由 `dimensionProfileForm.tsx` 共用，`DimensionKind` 放在 `dimensionConstants.ts` 供导航栈复用；提交前仍由 `normalizeDimensionEmoji()` 校验、`normalizeDimensionColor()` 只收六色白名单。删除仍留在列表页的确认弹窗里，编辑页也提供同样的删除卡片；默认学生与其它档案一样可删除，删掉后新录入按 `captureAssignment.ts` 的口径回落。回归见 `__tests__/dimensionProfileEditor.test.ts` 与 `__tests__/captureAssignment.test.ts`。

抽屉是学生与学科的**唯一切换入口**，点一行即切换并收起；「全部学生 / 全部学科 / 未分类学科」也在这里，学生组不再列「未分配学生」，改成「＋ 新增学生」入口。选项列表由 `dimensionAppearance.ts` 的 `buildStudentDrawerChoices()` / `buildSubjectDrawerChoices()` 统一生成，摘要条用 `buildStudentSummaryChoices()` 多补一个「未分配学生」行，只为把本机或同步残留的旧筛选值翻成中文；两处不会出现不同文案或各自维护一份筛选状态。底部状态按配对与最近同步时间显示 `已同步` / `待首次同步` / `仅本机` 加 `共 N 道错题`，没有配对设备时不会谎报已同步。

## 拍照录入与云端模型配置

打开相机之前会先只读检查服务地址、模型名称与钥匙串凭据。未配置时不会白拍一张：录入页顶部先用警告条说明并给出「去设置 AI 设置」，继续开始则拍照后直接进入手动录入校对页，填好题干即可入库；配置入口统一在设置页，首页不再重复展示。云端已配置但识别失败（网络异常、401、响应格式错误等）同样保留照片并退回手动模式，校对页顶部会写明失败原因。只有「快速录入（跳过人工校对）」需要云端模型可用，否则会给出明确提示并跳转设置页。

校对页顶部常驻「重新识别」按钮，与上次云端识别成功还是失败无关：`reRecognizeCapturedImage()` 复用 `captureProblemCandidates()` 的云端链路，通过 `CaptureOptions.asset` 跳过取图并关闭手动回退；成功后 `replaceTopRoute()` 换掉栈顶批次并换 `key` 让校对页按新结果重新挂载（未入库的修改会被替换），失败只显示原因、保留当前编辑内容，从校对页返回会中止在途请求。整批归属的「学生」只列已有档案，需要新增到「学科与学生」。候选题默认折叠成一行（题号 + 题干摘要 + 题型标签 + 勾选状态），点整行展开题干、答案、题界微调等完整表单，展开后可用「收起」折回，还能用题型 chips 改云端打的标签或选「未标注题型」；题界需要复核的题在折叠行上仍标红，删除候选题会一并清掉它的展开状态。题型来自云端逐题返回的 `questionType`（第十一版提示词引入），`normalizeQuestionType()` 认不出的值按未标注处理，不按题干规则临时推断。

手动录入入口不读取云端配置、不发起任何网络请求、不发送图片。连通性测试也只发一条极短文本请求，可在配置后先验证 401/404/网络等问题，再开始拍照录入。

### 识别范围与题目粒度

录入页「识别范围」有两个口径（记住上次选择，存在本机 `local_capture_scope`，不参与同步；手动录入不调用模型，不显示这一项）：

| 口径 | 云端返回 | 适用 |
| --- | --- | --- |
| 只收错题（默认） | 学生答错、有批改标记或与参考答案不一致的格子；答对的排除 | 整理错题本，一页 24 格只入库写错的那几个 |
| 整页全部 | 页面上所有可独立判分的项目，答对的也入库 | 要把整页练习逐格留档，一页 24 格就是 24 道题 |

两种口径都按「可独立作答、可独立判分的最小单位」拆题，表格、田字格、方格、填空、词语格按每个格子或每个空拆成独立候选题；一个候选题只含一个待答项目，题干、答案、解析都不能用分号或编号把不同词或不同小问合并。带编号的小题例外：例如「3. 找规律填数」下面的 (1)(2)(3)(4)，或 1. 2. 3. 这样的编号行，以一整行为一道题，同一行里的多个数字、空格、下划线都属于这一道题的题干，只给一个候选和一个左右贴住该行外沿的框；「(1) 8、9、__、12、__」是一道找规律填数题，不是五道题。这条优先于「按每个待答项目拆」，田字格、方格、词语格仍逐格给框。

云端仍返回合并结果时，`capture/problemSplitting.ts` 会自动按分号、编号、换行拆开，答案按对应项分配、去掉词名前缀，题界按原框纵向等分并标记为「估算」——校对页会提示「重画题界」或用 0.01 步长微调。自动拆分不认顿号，避免误切选择题选项；用户在校对页主动点「拆分此候选」时才允许按顿号切。

模型反过来把编号行拆成一堆只框单个数字或空格的碎题时，`capture/numberedRowMerging.ts` 在自动拆分之后、题界校验之前兜底合并：按 `sectionTitle` 分组，只在组内有带编号的题干锚和至少两个短碎片时启用，用两框中心的纵向差不超过较高框高度 60%、且碎片位于锚右侧 0.85 页宽以内判定同一行，多个锚同时命中时归纵向最近的一行。合并按版面从左到右拼回题干、答案、解析、错因、知识点与题型，题界取并集并标成需要复核，答错状态按「有一个答错即答错」收敛；没有编号锚、碎片不足、跨行、跨大题、长段落或没有题界都不动，田字格与口算算式不会被按行合并。回归见 `__tests__/numberedRowMerging.test.ts`。

云端逐题给出的 `sectionTitle`（所属大题要求，例如「3. 找规律填数」）原本只用于跳过听力/抄写题、判断题干在格子哪一侧、给编号行分组，并没有写进题干；入库的 `stem_text` 只剩「(4) __，17，15，__」这样的子题信息，出卷打印、复习与详情页都看不到大题要求。`capture/sectionRequirement.ts` 在题界后处理之后、转成可编辑候选之前把这段要求补到每道题的题干前：优先用本题 `sectionTitle`，为空时回落整页 `groupTitle`，题干已包含这段要求就不重复拼，标题截断到 120 字、去掉尾随冒号与「1.」「一、」「(1)」这类大题编号。要求单独占一行，与子题题干用换行分开，不再有冒号。换行会被 `problemSplitting.ts` 的 `splitBySeparator()` 当并列项，所以 `separateSectionRequirementLine()` 先剥掉要求行：校对页只对剩余题干判断能否「拆分此候选」，`splitEditableCandidate()` 也在剥离后拆分、再把要求行作为共同前缀补回每一道小题。子题题干里的编号不清理，`numberedRowMerging.ts` 仍靠它判定整行锚。回归见 `__tests__/sectionRequirement.test.ts`。

第十三版提示词（`PROMPT_VERSION = '13'`）不再要求 `stemLatex`，并要求 `sectionTitle` 不带大题编号、数学公式直接写普通文本；`cloudClient.ts` 的解析层把旧模型或缓存响应里仍带的 `stemLatex` 一律忽略，`createEditableCandidate()` 也只给空串。详情页「题干」只读 `stemText`、编辑页不再有「题干公式（LaTeX）」输入框，出卷 `renderStem()` 不再输出 latex 块，Markdown 导出不再写 latex 代码块，`countFigureSizingCharacters()` 只统计题干与答案。数据层的 `problem.stem_latex` 列、`entityDefinitions.ts` 同步字段与备份兼容都保留，不升 schema，两端仍可同步。`repository.ts` 的 `cleanLegacyStemTexts()` 在每次冷启动幂等整理历史题干：把「1.口算。：1+5=」改成「口算。」与「1+5=」两行、清空 `stem_latex`，并更新 `updated_at` / `version` / `modified_by_device_id` 与登记 `logLocalChange()`，让配对设备按 LWW 收敛；清洗只认第一段无换行、不超过 120 字且后面还有内容的第一个全角冒号，已经是两行、没有冒号或冒号前含分号的题干不动。回归见 `__tests__/stemTextCleanup.test.ts`。

### 不录入听力题与抄写题

两类题在错题本里没有留存价值：听力题离开音频就无法复习，抄写题的答案就是题目本身。提示词要求模型先把这两类大题剔出 `problems`，在 `skippedSections` 里记一条 `{title, reason, itemCount}`，`reason` 为 `listening` 或 `copying`。

`artificial_intelligence/recognitionFilters.ts` 在收到结果后再按大题标题与题干兜底剔一遍，模型漏判时也能拦住：

| 类别 | 命中条件 | 不命中（照常录入） |
| --- | --- | --- |
| 听力 | 大题标题或题干含「听录音」「听音」「听一听」「听力」「听对话」「听短文」「听句子」「听后」、英文 `Listen and…` / `Listening` | 「听写」（老师报读、学生默写） |
| 抄写 | 含「抄写」「抄一抄」「照抄」「描红」「描一描」「临写」「临摹」、英文 `copy` | 看拼音写词语、看词语写拼音、组词、拼读后写音节 |

同一个大题里只有一部分是照抄时（例如「拼一拼，写一写」第一行照着 `b p m f` 再写一遍），提示词要求只跳过照抄的那部分，其余小题照常录入。

「只收错题」口径下整页全对也不再算失败：模型返回空 `problems` 时提示「这一页没有找到答错或有批改标记的题目」，并建议改用「整页全部」重新识别；只有「整页全部」口径下既没有题目也没有跳过说明，才按响应格式错误处理。

整页只有听力题或抄写题时，识别不再报「云端未返回任何可识别的题目」：`capturePipeline.ts` 返回一个空候选批次并带提示，校对页顶部显示跳过说明，例如「按规则不录入听力题和抄写题，已跳过：听力「Listen and tick」 4 题；抄写「抄写生字」 48 项」。只有既没有题目也没有跳过说明时才算真正的响应格式错误。

### 自动识别学科

提示词要求模型先判断整页学科，写入顶层 `subject`。识别结果由 `capture/subjectRecognition.ts` 归一后对到本机学科档案：先去「学科：」前缀、括号里的年级说明与引号，再按同名 → 规范名 → 唯一包含关系匹配（`语文` / `Chinese` / `语文（三年级）` 都能对上「语文」）。匹配成功时这批候选直接落到该学科，校对页「整批归属」下方显示「已按照片内容自动识别为「数学」，如不对可在下面改选。」；对不上（例如自定义学科名或模型返回了档案里没有的学科）则保留当前选择的学科，只提示「学科档案里没有对应项，请在下面手动选择」。可选学科名由 `listSubjectNamesForPrompt()` 从档案去重后传给模型，档案为空时退回九门内置学科。

云端返回整页标题（例如「看词语，写拼音」）且保存 2 道以上小题时，会自动建立一条大题记录，`parent_problem_id` 指向它。大题只作分组容器：不创建 `review_schedule`，不出现在复习队列，不计入错题总数和掌握度分布。校对页也可以把某个候选「设为大题」、给其它候选指定「所属大题」。错题库默认只列小题，打开「显示大题分组」后可点进大题查看子题列表。

### 已验证的视觉模型

用 12 张真实练习册照片（语文拼音、数学口算、英语阅读、全听力页、整页抄写页，含横置与倒置各一张）× 两种口径 = 24 个用例，按当时的图片参数（长边 1400px、质量 0.7）和第八版提示词跑离线评测，结果如下；当前参数已改为 1600px / 0.8、提示词为第十二版（题界口径沿用第十版，第十一版新增逐题题型标签，第十二版明确编号小题整行一道题），这份数据只作模型能力基线，不能直接当作新参数下的结果。「真失败」指既没有返回题目也没有返回跳过说明的用例；学科命中按页面实际学科核对；跳过命中看全听力页与整页抄写页是否被正确排除。

| 模型 | 真失败 | 输出截断 | 学科命中 | 跳过命中 | 平均耗时 | 24 次总费用 |
| --- | --- | --- | --- | --- | --- | --- |
| `bytedance-seed/seed-2.0-mini` | 0 / 24 | 0 | 24/24 | 4/4 | 24.9s | $0.043 |
| `qwen/qwen4-35b-a3b` | 1 / 24 | 0 | 23/23 | 4/4 | 20.9s | $0.039 |
| `moonshotai/kimi-k3.1-pro` | 2 / 10 | 2 | 8/8 | 4/4 | 65.3s | $0.892 |
| `deepseek/deepseek-v4.1-flash` | 8 / 24 | 8 | 14/14 | 3/3 | 38.7s | $0.169 |
| `z-ai/glm-5.3-flash` | 9 / 24 | 9 | 13/13 | 4/4 | 93.5s | $0.079 |

后两个模型把输出预算几乎全部消耗在思维链上，三分之一以上的用例以 `finish_reason: length` 收场，不适合整页识别。`kimi-k3.1-pro` 能跑通但平均耗时是前两名的 2.6 倍、费用高约 20 倍。

两个推荐模型的差异在「只收错题」口径：`qwen4-35b-a3b` 判断保守，照片上没有批改标记时如实返回 0 题；`seed-2.0-mini` 判断宽松，会把字迹潦草的也挑出来。宽松一侧在产品上更安全——多出来的候选可以在校对页取消勾选，漏掉的题则不会出现。

上面的评测没有覆盖题界精度：`bytedance-seed/seed-2.0-mini` 在一张语文词语过关测上给的橙框偏高且跨行，右上框同时框住「江南」「天气」两道题。`scripts/evaluate_bounding_boxes.py` 用来补这一项：把同一套样本按 App 当前的图片参数与提示词发给指定模型，输出题目数、可疑框数、面积中位数与最大值、耗时与 token 用量；可疑框沿用 `boundingBoxValidation.ts` 的阈值（面积超过整页 6%，或与另一框重叠超过较小框的 25%）。把原始照片放进 `samples/`（不要放带 UI 或橙框的截图），设好 `OPENROUTER_API_KEY` 后运行 `python3 scripts/evaluate_bounding_boxes.py --models bytedance-seed/seed-2.0-mini,qwen/qwen4-35b-a3b`，报告写到 `bounding-box-report.json`。传 `--ground-truth scripts/bounding_box_ground_truth.json` 时，样本名命中的那条额外输出平均 IoU、真值框覆盖率、题干覆盖率，以及按 App 的安全扩框复刻后的同一组指标。样本与报告都不入库；API Key 只从环境变量读。

#### 题界精度实测（第九版提示词、1600px / 0.8）

样本 51 是「第五单元词语过关测（一）」，样本 51 倒置是同一页旋转 180°，样本 55 是 3 列 8 行的看词语写拼音。整页口径下两页的正确题数分别是 25 和 24。

| 样本 | 模型 | 题目数 | 可疑框 | 面积中位数 | 高度中位数 | 耗时 |
| --- | --- | --- | --- | --- | --- | --- |
| 51 | `bytedance-seed/seed-2.0-mini` | 25 | 0 | 0.0135 | 0.090 | 54.22s |
| 51 | `qwen/qwen4-35b-a3b` | 25 | 0 | 0.0081 | 0.045 | 20.84s |
| 51 | `moonshotai/kimi-k3.1-pro` | 25 | 0 | 0.0080 | 0.049 | 98.52s |
| 51 倒置 | `bytedance-seed/seed-2.0-mini` | 22 | 4 | 0.0160 | 0.080 | 30.50s |
| 51 倒置 | `qwen/qwen4-35b-a3b` | 25 | 0 | 0.0096 | 0.060 | 35.39s |
| 55 | `bytedance-seed/seed-2.0-mini` | 24 | 6 | 0.0225 | 0.085 | 31.07s |
| 55 | `qwen/qwen4-35b-a3b` | 24 | 0 | 0.0093 | 0.038 | 29.55s |

`seed-2.0-mini` 的面积中位数与高度中位数约为另两个模型的两倍，样本 55 有 6 个可疑框，倒置样本少给 3 题并有 4 个可疑框，与真机截图里偏高、跨行的橙框一致。正向样本 51 上它给足 25 题且没有可疑框，说明第九版提示词与图片参数改善了这一页，但倒置拍摄仍会暴露定位问题。`qwen4-35b-a3b` 与 `kimi-k3.1-pro` 在三张整页样本上都给足题数、没有可疑框；`kimi-k3.1-pro` 单次耗时是 `qwen4-35b-a3b` 的 2.8～4.7 倍。

另跑一轮只收错题口径（2 张样本 × 2 个模型）：`seed-2.0-mini` 给 4 / 5 题、`qwen4-35b-a3b` 给 1 / 0 题，四组都没有可疑框，与旧评测的宽松/保守差异一致。密集格子或倒置拍摄时 `qwen4-35b-a3b` 的题界更贴合版面；只收错题口径下它偏保守，可以改用整页录入后在校对页取消勾选。

可疑框只按面积和重叠两个阈值判定，0 可疑不等于框精确；这一轮没有人工标注真值框，因此不提供 IoU 或像素级精度。样本是 2 页原始照片加 1 次旋转，未覆盖横置、翻拍到上下两页等其他拍摄方式。真机截图随后证实了这个 caveat：样本 51 配 `qwen4-35b-a3b` 时 25 题、0 可疑框，但框只框住手写答案格，拼音与词语题干全在框外。

#### 题界真值框评测（第十版提示词）

`scripts/bounding_box_ground_truth.json` 手工标注了样本 51 的 25 个整题真值框（题干 + 答题格）与 25 个题干区域，边界误差约 ±0.005 归一化，两份坐标都归一化到整张照片。指标用贪心最大 IoU 匹配后求均值：`meanIoU` 是预测框与真值框的 IoU，`meanBoxRecall` 是真值框被预测框覆盖的面积比，`meanStemCoverage` 是题干区域被预测框覆盖的面积比。

| 提示词 | 模型 | 题目数 | 可疑框 | IoU | 真值框覆盖 | 题干覆盖 | 耗时 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 第九版（离线复现） | `qwen/qwen4-35b-a3b` | 25 | 0 | 0.5095 | 0.5095 | 0.0000 | 25.31s |
| 第九版 + 安全扩框 | `qwen/qwen4-35b-a3b` | 25 | 0 | 0.6826 | 0.6842 | 0.3327 | — |
| 第十版 | `qwen/qwen4-35b-a3b` | 25 | 0 | 0.8006 | 0.8270 | 0.7738 | 21.95s |
| 第十版 | `moonshotai/kimi-k3.1-pro` | 25 | 0 | 0.7727 | 0.8076 | 0.7766 | 53.72s |
| 第十版 | `bytedance-seed/seed-2.0-mini` | 25 | 6 | 0.5778 | 0.8093 | 0.6624 | 29.38s |

第九版把「题界」定义成「待答格子」，题干覆盖率是 0；第十版改成「题干与待答格子一起框」，`qwen4-35b-a3b` 与 `kimi-k3.1-pro` 的题干覆盖率都在 0.77 左右、IoU 约 0.77～0.80。`seed-2.0-mini` 的框仍偏大，6 个可疑框、只有 24 个框能与真值匹配。安全扩框对第九版的框把 IoU 从 0.5095 提到 0.6826、题干覆盖率从 0 提到 0.3327；第十版三个模型给出的框已经占满行距，`expandedBoxCount` 都是 0，扩框不再触发，作为旧口径结果与个别模型的兜底存在。真值只覆盖样本 51 一页，未覆盖倒置、横置、透视拍摄。

### 推理型模型兼容

Chat Completions 里 `max_tokens` 是推理与可见输出的共享预算。推理型模型把预算全部用在思维链上时，会返回 `content: null` 或空串、`finish_reason: "length"`，DeepSeek 等模型也可能把内容放在 `reasoning` / `reasoning_content`。这些都属于接口已达可达，连通性测试不会误判为失败：结果卡片会显示「连接成功」，并注明模型未返回可见文字及 `finish_reason`。

探测请求使用 `max_tokens=64`，且不传 `temperature`（部分推理模型拒绝显式的温度参数）。题目结构化识别与流式讲解共用 `chatCompletionContent.ts` 的字段解析：优先取 `message.content` / `delta.content` / `choices[0].text`，取不到才降级到推理字段；流式请求返回 4xx/5xx 时会把响应体里的 `error.message` 带进错误提示。若某个模型因为参数不兼容持续报 400，可换用非推理模型，或在设置页调整温度。

### 识别等待与题界校准

整页识别用推理型视觉模型时可能要等几十秒。录入页在照片拍完或从相册选完之后才启动计时：打开相机 / 相册期间只显示阶段文案，照片就绪后显示识别阶段、「已用时 N 秒 · 上限 M 秒」进度条和「取消识别」按钮。`captureProblemCandidates()` 的 `onImageReady` 回调带出本次 `buildCloudRequestOptions()` 的实际 `timeoutMilliseconds`，App 用它启动计时并把上限传给录入页，界面不再自己另读一次设置；相机 / 相册停留时间不算进上限。上传阶段与模型识别阶段各按这个上限单独计时，因此进度到 100% 后仍可能在等待上传或模型返回。点取消或返回上一页都会中止在途请求，不写入任何题目，也不再发起第二次请求。以前多题请求失败会无条件再发一次单题请求（同样等满超时），最坏等待翻倍；现在只在「服务返回了内容但 JSON 格式不兼容」时用 20 秒短上限重试一次，超时、网络中断、401/403、用户取消都直接保留照片退回手动录入。设置页「识别超时」可选 30 / 60 / 120 / 180 秒，默认 60 秒，只存本机不同步。带照片的识别请求走 `src/feature/artificial_intelligence/cloudImageUploadRequest.ts` 的 `XMLHttpRequest`：`fetch` 拿不到请求体发送进度，平台侧会在请求体写满 `contentLength` 时发一次上传进度 `done` 事件，响应头到达再兜一次底；`cloudClient.ts` 据此把超时切成两段，上传阶段与识别阶段各拿满同一份设置值，上传耗时不吃模型推理预算。上传阶段超时单独报「照片上传超时」，识别阶段超时仍报「识别超时」，两者都不触发单题重试。纯文本云端请求继续用 `fetch`；没有平台 XHR 实现的运行环境退化为 `fetch` 并按请求发出时起算。图片压缩到长边 1600px、质量 0.8（密集田字格的格子边框更清楚，代价是上传体积与耗时上升），第十版提示词要求解析与错因各一句话，减少生成耗时。

题界方面修过两处坐标系问题：校对页与详情页原来把图片固定画成 240dp 高、却用 260dp 高的容器算归一化坐标，框会随 y 值越靠下偏得越多；详情页还用 `contain` 留白，等于又多一层偏移。现在两屏共用 `capture/imageDisplay.ts` 的 `computeImageDisplayLayout()`：按原图比例给出容器宽高，高度受 200～600 约束时宽度一起缩放并居中，图片不再被 `stretch` 非等比拉伸；外层只测可用宽度，容器自己的 `onLayout` 仍供拖拽手势换算，题界、手势与照片共用一套坐标。尺寸来源也统一：校对页用 image picker 报告的 `asset.width/height`，详情页曾另外用 `Image.getSize(file://)` 读尺寸，带 EXIF 方向的照片两者可能不一致；现在入库把同一份尺寸写进 `attachment` 表（旧行重复录入时补齐），详情页优先读它，读不到才回退 `Image.getSize`，局域网同步与备份的可选尺寸字段让对端也用同一套坐标系。云端返回的题界由 `boundingBoxNormalization.ts` 统一换算：支持 0 到 1 归一化小数、百分比、0 到 1000 网格，以及带原图尺寸时可识别的像素坐标；无法判断制式时丢弃该框，而不是像旧实现那样把值截到 1、把框画到右下角。提示词明确禁止百分比/像素/千分格；第十版要求框包住「题干 + 待答格子」的完整一题，并对「看拼音，写词语」（拼音题干在上、田字格在下）与「看词语，写拼音」（拼音格在上、词语题干在下）分别举例，同时保留逐格给框、不框到上下相邻行或左右相邻列的约束。第九版把框收紧成「只框待答格子」，虽然解决了跨行框，却让裁出的题图只有手写答案、没有题干。

整页照片缩到一屏时，题界内那一行字只剩几十像素高，详情页看起来就是插图模糊。`src/feature/image_viewer/detailImageCrop.ts` 是不含原生依赖的纯逻辑层：按题界算出带一圈上下文的归一化裁切窗口（左右各 12% 题界宽、上下各 1.2 倍题界显示高，容器高度夹 160～600），复用 `computeThumbnailLayout()` 让整张图片以更大比例渲染，容器 `overflow: hidden` 裁掉窗口外的部分；橙框按窗口内百分比重新定位，与图片渲染像素严格一致。没有题界或读不到原图尺寸时回落到 `computeImageDisplayLayout()` 的整页等比显示。点「▣ 查看整页 / ◎ 只看本题」切换两种视图；点「点击放大」传 `focusProblemOnOpen`，`ImageViewerScreen` 打开即应用 `focusOnBoundingBox()`，并按原图像素尺寸解码、内层 transform 用 `computeContainedScale()` 等比缩到 contain 尺寸，避免 Android 图片组件按显示尺寸降采样后，「只看本题」把一张小位图放大而糊成一片。拍照长边仍是 1600px、质量 0.8，本次不提高分辨率：裁切后本题区域源像素约 660×80、显示约 340×42，仍是下采样。回归见 `__tests__/detailImageCrop.test.ts`。

识别结果先过 `boundingBoxExpansion.ts`：按 `sectionTitle` 推断题干在答题格上方还是下方，按大题分组，规则密集网格里框高小于同列行距 72% 就认为漏了题干，只吃相邻间隙的 45% 向题干侧补框，扩完按面积与重叠阈值校验，不过就回退并标成需要复核。再过 `boundingBoxValidation.ts`：面积超过整页 6%，或与另一框的重叠超过较小框的 25% 时标成「题界需要复核」。后者只打标记，不改坐标也不丢题，校对页提示用「重画题界」修正；自动拆分产生的估算框、云端给了坐标但制式无法识别而被丢弃的框、以及扩框回退的框沿用同一个标记。用户清除、微调、重置整页或重画题界后标记一起清掉；拖拽框选的坐标先夹回照片容器，不会在下游被截成整页框。

倾斜拍摄、带透视或翻拍到上下两页时，视觉模型给出的框仍可能不准。校对页每道题都有「重画题界」：点一下后在照片上拖出新矩形，题干与答案会保留，框和「估算」标记一起更新；也可以直接「清除题界」。

照片上的拖拽默认是关闭的：`PanResponder` 只在 `BoundingBoxDrawMode` 为 `add` / `redraw` 时接管 touch down，`onMoveShouldSetPanResponder` 恒为 false，非编辑态的滑动交回 `ScrollView`，不会因翻页或轻点误加新框。两个模式拖完都自动回到 `off`；框太小时只提示重试，不退出也不加题。橙框右上角的 ✕ 与候选卡底部的「删除这道题」共用 `removeEditableCandidate()`：删掉整道候选，并解除挂在被删大题下的子题关联。编辑模式下删除按钮暂时隐藏，避免与拖框冲突；按钮缩到 18dp 且中心落在框右上角角点，只占框内很小一角，不再像原来 24dp 整颗压在框内那样挡住手写答案。操作反馈统一显示在照片旁边，不再放在页面最底部。

## 性能与容错

本地 SQLite 在打开时设置 WAL、`synchronous = NORMAL` 与 `busy_timeout`，不支持这些 PRAGMA 的厂商 SQLite 会静默沿用默认配置。`POST_MIGRATION_STATEMENTS` 增补覆盖实际查询主导谓词的复合 / 部分索引：`problem` 按 `(is_group, updated_at)`、`(student_id, subject_id, is_group)`、`(is_group, mastery_level)`、`(is_group, error_cause_category)` 与 `(is_group, question_type)`，外加 `review_schedule`、`review_attempt`、`problem_attachment`、`ai_conversation_message` 的活跃行索引，统一带 `WHERE deleted_at IS NULL`，不给软删除墓碑维护索引项。冷启动建索引都是 `IF NOT EXISTS`，覆盖升级幂等。批量写入（历史题干清洗、批量删除、批量改归属、批量变式题、建档）把业务语句与同步日志语句放进同一事务，日志由 `buildLocalChangeLogStatements()` 生成，避免业务已提交而日志还在逐条自动提交。

组卷页进页时按传入的 id 批量取详情：`getProblemDetailsByIdentifiers()` 把主表、识别结果、复习排程、附件、父题与子题各自合成一条 `IN` 查询，按 400 个 id 一组分块（`chunkIdentifiers()`，避开 SQLite 999 个绑定变量上限），再在内存里按 id 归组，共用 `mapProblemDetail()` 字段映射；以前 60 题会跑约 360 次同步查询，现在固定 6 类查询。档案划分页的「题目数」也由逐档案 `countProblems()` 改成一条 `GROUP BY` 的 `countProblemsByDimension()`。头像照片的 relative path 由 `profilePhoto.ts` 的内存缓存复用，只缓存成功解析的摘要，附件刚同步过来时不会被缓存成「没有照片」。

渲染侧：识别计时的每秒刷新从 App 根组件下移到 `useCaptureElapsedSeconds()`，只让录入屏重渲染；`useRealtimeSynchronization` 与 `useAutomaticUpdate` 的返回对象按字段 `useMemo`；更新下载进度用 `shouldReportPercentProgress()` 去重并每 250ms 节流，起点与 100% 仍立即上报。错题库搜索词 250ms 防抖，输入框即时响应而 SQLite 用延迟后的关键词；错因分布聚合与搜索解耦，只跟着划分与数据版本重算；`renderItem`、`ListHeaderComponent`、`ListEmptyComponent` 与 footer 都稳定化。组卷页题目清单整段 `useMemo`，卡片改传稳定的按 id 回调，让 `React.memo` 真正生效。

资源释放与容错：纯文本云端动作（错因诊断、分步解析、生成变式题）走 `useCancellableCloudRequests()`，独立于图片识别的 45 秒上限、卸载时 `abort()` 全部在途请求，并用 `isMounted()` 守卫避免卸载后写状态；AI 流式对话同样有卸载守卫，失败若发生在会话创建之前会把问题放回输入框。`Root` 只在 `isFatal` 为真时整屏替换诊断页，非致命软异常不再打断当前页面，render 期异常仍由 `StartupErrorBoundary` 兜底；启动初始化失败给出「重试初始化」按钮，`initializeDatabase()` 幂等可重跑。导入备份、删除快照、删除问答会话、重新识别都加二次确认；查看器读不到原图文件时提示「可能还没从其它设备同步过来」；网络异常与连通性失败分类统一换成可照着做的中文短句（`cloudErrorMessages.ts`、`CONNECTIVITY_FAILURE_LABELS`），不再把 `Network request failed` 或 `network-unavailable` 直接显示给用户。难度 / 掌握度输入夹在 0-5 的整数，筛不出结果时两个列表页都提供「清空筛选」。

视觉与无障碍：`chip` 与紧凑按钮保持原有视觉高度，靠 `hitSlop` 把实际触控热区补到 44×44dp，左右扩展量与筛选条的 8dp / 6dp 间隙对齐；`ChoiceChip`、`CompactButton`、`GroupHeader` 暴露 `accessibilityState`，`ToggleRow` 用 `accessibilityRole="switch"`。固定深色底的查看器提示文字从 `#64748B`（4.23:1）提到 `#94A3B8`（7.86:1），抽屉弱化文字 `DRAWER_COLORS.muted` 提亮到 `#B7B2D4`，在抬升行与选中行也都过 WCAG AA 4.5:1。回归集中在 `__tests__/performanceHardening.test.ts` 与 `__tests__/designSystem.test.ts`。

## 权限与启动

启动路径只读取本机 SQLite 和已安装版本信息，不申请任何权限。`INTERNET`、`ACCESS_NETWORK_STATE`、`ACCESS_WIFI_STATE`、`CHANGE_WIFI_MULTICAST_STATE` 是安装即授予的普通权限；拍照通过系统相机 Intent、选图通过系统照片选择器，不需要运行时相机授权。合并后的 Manifest 还包含依赖库声明的 `USE_BIOMETRIC` / `USE_FINGERPRINT`（`react-native-keychain`）与 `READ/WRITE_EXTERNAL_STORAGE`（`react-native-fs`）：App 不请求也不依赖它们，附件只写应用专属目录，且 Android 13 起外部存储读写权限已不再生效。`REQUEST_INSTALL_PACKAGES` 要在系统设置里开启，只影响版本更新；Android 17 起的 `ACCESS_LOCAL_NETWORK` 是运行时权限，可在同步页 / 权限中心直接申请，也可在系统设置里开启，只影响局域网同步。全部权限关闭时仍可打开 App、查看错题库、复习和导出备份。

设置页「权限与系统设置」只显示「已开启 / 需要开启」两类状态、用途与引导，系统托管、无需授权与本设备不适用的条目不再列出；只有用户点击时才发起授权或跳转系统设置，从系统设置返回时自动重新检测。录入、安装、同步入口在权限不可用时给出具体引导，不阻塞本地功能。

未捕获的 JS 异常不会结束进程：`index.js` 替换 RN 的 fatal handler，根组件订阅全局异常；判定为 fatal 的异常渲染带错误信息与调用栈的诊断页和「重试启动」按钮，非致命软异常不打断当前页面，render / 生命周期异常由 ErrorBoundary 兜底。启动初始化失败时可点「重试初始化」，自动更新与复习提醒在重试成功后才开启。

## 已知边界

- 全部 AI 调用出设备：题目原图会发往用户配置的第三方模型服务；断网时只能查阅与复习已入库内容。
- 局域网同步需要两台设备同时前台、同一 WiFi 且路由器未开启 AP 隔离；同步协议为 v2，两端 App 版本不一致会被能力协商直接拒绝。明文 HTTP 上的机密性由应用层 AES-GCM 保证，端点路径与流量大小仍可见。自动同步由打开 App、题库变化、每日到点与 1 分钟兜底轮询共同触发，不是毫秒级推送，也不是后台定时任务；只在配对时那个 /24 网段里执行，不同 WiFi 下同一网段仍会视为同一局域网；两端 API Key 不一致时以最后一次同步的对端为准，且空凭据不会覆盖已有 Key。
- API 37 及以上把 `android.permission.ACCESS_LOCAL_NETWORK` 列为运行时权限。未授予时 NSD 注册与发现会被系统拒绝（`Missing local network permission` / `permission denied`），前台临时服务保持「未启动」，同步页显示权限引导与失败日志；这不影响本地录入、复习与备份。在同步页或权限中心发起授权后，系统权限弹窗带来的前后台切换会让服务与扫描自动重建，无需重启 App；若跳转系统设置手动开启，返回前台同样恢复。
- 附件走加密 JSON 的 base64 通道，单次同步最多补齐 200 个附件。同步前快照只存记录、不存附件（附件按 SHA-256 存储，回滚不会删文件），快照文件在应用私有目录 `synchronization-snapshots/`，卸载 App 会一起清掉；需要长期保留请从设置页导出备份。
- 手动 IP 连接只接受 IPv4；对端必须停留在同步页让临时服务保持运行，路由器开启 AP 隔离时手动连接同样不通。
- Android 不允许静默安装：下载完成后必须先在冷启动弹窗或设置页的 GitHub 自更新分类里点「立即安装」，之后才会校验并唤起系统安装器，系统弹窗里仍需再确认一次；回前台不会自动安装，但确认安装完成后的覆盖安装会由 `MY_PACKAGE_REPLACED` 广播自动重启。部分 ROM 会拦截后台启动 Activity 或未授予通知权限，此时仍停在系统的安装完成页，需要手动点图标打开。唤起安装器后若用户在系统弹窗里取消，本机标记会留 30 分钟；这段时间内若通过 adb 等方式覆盖安装到不低于目标版本的包，广播可能把这次安装误判成自更新而拉起 App。更新包须与已装版本使用同一签名；首个版本由仓库内公开的 `debug.keystore` 签名，后续若切换正式 keystore 会导致旧版本无法覆盖升级、必须卸载重装且本地数据丢失。
- 后台下载覆盖的是「已经发现的新版」这一阶段，App 完全没打开时不会主动检查 GitHub；检查仍依赖冷启动 / 回前台 / 前台轮询。系统下载器会在通知栏显示进度，若用户在系统下载管理里手动删掉任务，下次回前台会提示「下载记录已丢失」并重新入队。仅 WiFi 时若一直不连 WiFi，下载会保持暂停，不会改走蜂窝流量。极少数情况下把包搬到安装路径失败，App 会跳过 `remove()`、直接校验系统下载器原路径下的包再进入待确认，通知栏可能因此留下一条已完成的下载记录。
- 发版 tag 必须打在 main 的最新提交上；品牌形状改动后先跑 `python scripts/generate_brand_assets.py` 重新生成全部图标，再提交、打 tag。`versionCode` 取 tag 所在提交的 `git rev-list --count HEAD`，`/releases/latest` 只认非 draft / 非 prerelease 的 Release，发布途中查询可能读到旧结果，等资产上传完成再验。
- Android 15+ / `targetSdk 36` 强制 edge-to-edge，`android:statusBarColor` 与 `setDecorFitsSystemWindows(true)` 都不再让系统替 App 预留状态栏空间；状态栏区域背景由根容器绘制，图标颜色由 `StatusBar barStyle` 设置。安全区失效时表现为品牌头被状态栏图标压住，回归约束见 `__tests__/safeAreaLayout.test.ts`。
- 返回键依赖 RN 的 `BackHandler`：`AndroidManifest.xml` 未启用 `android:enableOnBackInvokedCallback`，系统返回因此走 `onBackPressed` → `hardwareBackPress` 事件；若后续 targetSdk 升级后系统强制 predictive back，需另行适配 `OnBackInvokedCallback`，否则返回键可能重新变回直接退出。真机手势返回与首页二次退出的观感仍待复核。
- `react-native-quick-crypto` 的 base64 依赖由 `src/platform/base64.ts` 纯 JS 实现替代（Metro 与 Jest 同步重定向），加密仍走 Nitro 原生模块；大附件 base64 转换会比 C++ 实现慢。
- 数据库当前是 schema 9。schema 2 新增 `variation_attempt`、`ai_conversation`、`ai_conversation_message` 三张表；schema 3 给 `problem` 增加 `parent_problem_id` / `is_group` 两列；schema 4 新增 `student` 表并给 `problem` 增加 `subject_id` / `student_id` 两列；schema 5 给 `student` 增加 `avatar_emoji` / `avatar_color` / `photo_sha256`、给 `subject` 增加 `icon_emoji` / `icon_color`；schema 6 给 `problem` 增加 `error_cause_category`、给 `review_attempt` 增加 `recall_grade`、给 `problem_attachment` 增加 `role`（`original` / `handwriting-removed`），并新建 `index_problem_error_cause`；schema 7 给 `problem` 增加可空的 `question_type`（云端录入时打的题型标签），并新建 `index_problem_question_type`；schema 8 给 `subject` 增加可空的 `photo_sha256`，与学生已有的同名列一起承载头像照片；schema 9 删掉 `subject.grade`（学科不再有年级，学生档案的 grade 保留），新库建表不带该列，旧库靠 `TABLE_REBUILD_MIGRATIONS` 建新表、复制十列、删旧表、改名，整组在一个事务里完成。新表靠 `CREATE TABLE IF NOT EXISTS` 补齐，已存在的表靠 `openDatabaseClient()` 在冷启动时用 `PRAGMA table_info` 判断后补列或重建，依赖新列的索引在迁移之后才创建；升级安装不需要导数据，仅从 schema 3 及更早版本升级时把旧题一次性归入默认学生。同步协议要求两端 `schemaVersion` 与 `protocolVersion` 一致（当前协议 v2），schema 9 与更早版本的设备混用会被拒绝同步，请把两端都升级；照片走既有附件清单，不改协议。schema 1～8 导出的 `.ewbbackup` 仍可导入：校验和按归档内记录的版本验证，导入前由 `normalizeLegacyBackupRecords()` 补齐缺失列（schema 6 的三列补 `null`，分别按「未归类 / 二档作答 / 原图」解释；schema 7 的 `question_type` 补 `null`，按「未标注题型」解释；schema 5/6/7 的 `subject.photo_sha256` 补 `null`，按「回到 emoji 图标」解释），并从 schema ≤ 8 的 `subject` 记录副本里移除已经删掉的 `grade`，原始归档不被改写。
- 复合索引优化的是带 `deleted_at IS NULL` 的活跃行查询；错题库关键词搜索仍用 `%关键词%` 前置通配 `LIKE`，SQLite 用不上 B-tree 索引，超大题库下搜索仍以分页 50 题与 250ms 防抖控制开销。同步载荷仍是 14 张表的 `SELECT *` 两轮全量推拉，没有按记录分页；Markdown 导出与同步合并的逐条查询尚未改成批量。
- 纯文本云端动作固定 45 秒上限、可在离开页面时取消，与图片识别的 30 / 60 / 120 / 180 秒设置无关；特别慢的推理模型可能在这三个动作上提前超时，图片识别不受影响。
- 历史题干清洗只认全角冒号「：」与单行结构，半角冒号、冒号前含分号或原本就有换行的题干保持原样；清洗产生的题干变更会更新记录版本并登记同步日志，随下一次同步传给已配对设备，两端都升级到同一版本后再核对结果。

- 题图清晰度受源照片限制：裁切与查看器按原图像素解码只解决显示尺度的降采样，重拍或对焦不实造成的模糊无法复原；题界本身偏大或框错时，裁切窗口会包含更多无关内容，需在校对页重画题界。页边弯曲、透视拍摄下裁切区域仍是矩形，不会做透视校正。
- 云端题界与自动拆分的等分题界都是估算值，不是版面还原；倾斜拍摄时偏差更明显，需在校对页用「重画题界」拖一次，或按 0.01 步长微调。整页格子的真实位置仍需真机实拍校准。
- AI 流式对话依赖 RN 的 `XMLHttpRequest` 增量事件。若服务既不返回 SSE 也不返回 OpenAI 兼容 JSON，会报「云端返回内容为空」；停止生成时已生成的部分会作为一条助手消息写入历史。
- 去手写是实验功能：效果完全取决于所配置的图像编辑模型，可能改动或丢失印刷内容（尤其是公式、细线图形），打印前请核对；每次生成都会把裁切后的题图发往第三方服务并产生费用，单次超时 3 分钟。没有原生裁剪模块的环境会上传整张原图。
- 组卷打印依赖系统打印框架与离屏 WebView；单次最多 60 题（按勾选题计数），高清原图很多时排版需要几秒。题图固定档上限为 `small` 55×30mm、`medium` 85×46mm、`large` 120×70mm；默认 `auto` 档按题干与答案的非空白字符数逐题插值，12 字以内给中档 85×46mm、160 字以上给 40×22mm，文字越多图越小，上限锁在中档。裁切容器宽度取 `min(maxWidth, maxHeight × aspectRatio)`，竖高题图不会超高也不会被拉伸，题界比例始终保留；原图与去手写空白题图走同一条尺寸链路。PDF 文件由系统「另存为 PDF」生成，App 不直接写 PDF。
- 组卷页的筛选只在带入的题目 id 列表（最多 60 题）里做，不会重新查全库；想扩大范围需回错题库先调整筛选再点「⎙ 组卷」。时间范围按 `updated_at` 的本地日历日 0 点起算，近 7 天含今天共 7 个日历日；题目归属或错因等变更会更新 `updated_at`，从而被新的时间范围收进来。分组折叠只裁剪展示行，收起的组里勾选的题仍按清单顺序打印。
- 头像放大复用错题原图查看器，因此只会显示 `attachment` 清单里已登记且文件落地的照片；附件刚从对端同步过来但文件还没补齐时，头像回退到 emoji 且不可点。编辑页里刚拍 / 刚选但还没保存的照片是内存中的 `data:` URI，查看器只吃 `file://` 附件路径，所以不放大，保存后回到编辑页才生效。点头像与整行的抽屉 / 切换动作靠 RN 触摸响应由内层按钮独占，两个主 tab 顶栏与抽屉行的嵌套热区仍待真机确认。
- 每日复习提醒使用非精确闹钟，可能比设定时间晚几分钟；部分国产系统需要在系统设置里允许自启动与通知，否则提醒可能不出现。
- P2 与 iPad 阶段尚未落地：PDF 导入需要原生 PDF 渲染，Apple Pencil 手写批注、桌面端、iPad 大屏分栏、Bonjour 发现与 TestFlight 构建需要 iOS/macOS 工具链；前置条件与逐条状态见设计文档第 7 节。
- 覆盖升级与真机题界校准仍需真机验证；设计稿与实现的逐条偏差记录在 6.4.1 节。

许可证待定。
