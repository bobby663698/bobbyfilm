# OpenFilm 0.6.0 差异清单（第 0 批）

- 核对日期：2026-12-28
- 上游比较基线：GitHub Release `v0.6.0`，published `2026-12-26T13:14:27Z`，tag 指向 commit `2407c6a23380218858031daca49f53d9bbd66928`；对比范围 `v0.5.8...v0.6.0`。官方说明注明「标签还含安装包构建后的少量修复」，因此以 tag 源码为比较对象。
- 本地基线：分支 `dev/v2-first-batch`，提交 `13895b9`（工作区干净），日常安装版 `F:/新建文件夹/bobbyfilm`，`app.asar` 74,776,527 B，sha256 `b1408b37dfe50585…`，程序版本 2.0.5。
- 核对方法：`git grep` 全仓库扫描（tracked 文件，排除 `node_modules`、`i18n/locales`、`bench`、测试夹具）加关键模块阅读；扫描脚本 `D:/bobbyfilm-build-tmp/phase0-scan.mjs`、`phase0-scan2.mjs`，原始输出 `phase0-scan.json`、`phase0-scan2.json`。
- 状态定义：**已具备**（现有实现可承担该条）；**部分具备**（有基础或纯计算/规划，未接通渲染、界面或真实数据）；**待接入**（无实现或仅外部声明）；**待核**（有命中但未逐行确认是否覆盖官方条目，留待对应批次复验）；**外部依赖**（缺账号/硬件/上游数据）；**平台不适用**。
- 重要说明：`plugins/film/server/*` 下多份能力模块（`trim-advanced.mjs`、`color-audio-refine.mjs`、`tracking-composite.mjs`、`advanced-effects.mjs`、`mask-composite.mjs` 等）文件头注明「Pure decisions on fixed numeric samples; no DSP runtime」——是规则/规划函数，不等于渲染与界面已接通。本表据此判为「部分具备」。

## Highlights

| 编号 | 官方条目 | 本地实现与证据 | 状态 | 缺口 | 批次 | 验证方法 |
|---|---|---|---|---|---|---|
| H1 | Chat / Studio 双模式（侧栏顶部切换） | `apps/desktop/chat` 为聊天首页，`packages/bobbyfilm/editor/ui` 为编辑器；`ModeSwitcher.tsx` 只切工作台（edit/canvas/screening），不是 Chat/Studio | 部分具备 | 侧栏顶部双模式切换、Chat 结果直达对应视频与时间点、切换保留状态 | 1（01） | 精剪暂停→切 Chat 提问→返回，项目/版本/时间点/选区/未保存修改不变 |
| H2 | Remake 任意视频 | 无。仅 `ProjectView.tsx:2591` 字幕重做步骤名 `stepRemake`，与参考视频无关 | 待接入 | 链接/本地参考视频读取、0.5s 抽帧镜头分析、`remake.json`、映射时间线 | 2（04） | 快切与长镜头样本、关重开、改剪点与颜色后导出 |
| H3 | Avatar 编辑器 | 仅 `plugins/canvas` 有 `lipsync` 工具入口（`canvas-clip.ts`、`plugins/fal/fal.mjs`），无形象/声音选择器、TTS、口型驱动、字幕对齐 | 部分具备 | 形象与声音资产、授权范围、多语言脚本、字幕同步、进 Cut 与导出 | 2（05） | 生成视频进 Cut、混剪导出、重开工程、口型/断句/末句核对 |
| H4 | Assets 统一素材库（七类） | `asset-library.mjs`、`library.mjs`、`library-transfer.mjs`、`MediaPool.tsx`、`LibraryDrawer.tsx` | 部分具备 | 文件/角色/品牌/音乐/贴纸/特效/模板七类统一检索、先试后放、本地与社区区分 | 1（02） | 取消试用不改工程；应用可撤销；并发同搜索只查一次 |
| H5 | Screening 独立审片播放器 | `ReviewCenter`、`ReviewPanel`、`workbench-windows.mjs`（含 screening 工作台）、审片报告与联动检查已存在 | 部分具备 | 独立窗口与项目内共用一份批注/进度、画框批注、五态记录、返修单 | 4（12） | 两处打开同版本批注同步；第 06 条案例 |
| H6 | 新增 100+ 连接器 | `plugins/` 现有 50+ 服务插件（含 openai/openrouter/groq/dashscope/doubao/elevenlabs/frameio 等） | 待接入 | 按官方新增清单逐项核对服务/动作/凭据/错误处理；不能用目录数代替 | 1（03） | 逐项记录发现、授权、真实调用、失败处理；缺账号单独标明 |

## Added

| 编号 | 官方条目 | 本地实现与证据 | 状态 | 缺口 | 批次 | 验证方法 |
|---|---|---|---|---|---|---|
| A1 | 速度曲线 0.1×–10× 六种形状 | `plugins/film/server/trim-advanced.mjs:113 speedCurve()` 分段变速纯计算；`capability-catalog.ts` 有 `edit.speedCurve` | 部分具备 | 六种形状（linear/easeIn/easeOut/easeInOut/S/hold）、0.1–10× 边界、接 `KeyframesSection.tsx` 与渲染 | 3（06） | 多次变速后时长、音频、字幕、关键帧、剪点一致；极慢/极快/骤变 |
| A2 | 自动配色、自定义预设、Log 色轮 | `color-audio-refine.mjs shotMatch/localColor` 为纯建议；`color-suite.mjs` 调色；`ColorWheel`（`adjust/Wheels.tsx`）已有 | 部分具备 | 自动校色、参考片段/图片匹配、自定义预设、Log 色轮 | 3（07） | 原片/参考图/导出对照；脸部红黄、高光、黑包暗纹、五金颜色 |
| A3 | 颜色与蒙版全关键帧；钢笔蒙版跟随主体 | `KeyframesSection.tsx` 已有颜色关键帧；`mask-composite.mjs maskPath` 写 `clip-path`；`capability-catalog` 有 `mask.animation` | 部分具备 | 所有颜色控件与蒙版关键帧、钢笔绘制 UI、逐帧跟踪、手动修正 | 3（08） | 手遮挡、目标交叉、镜头外重入；边缘与跟错对象 |
| A4 | 降噪去闪烁、运动模糊、光流慢动作 | 运动模糊导出已有：`FilmInspector.tsx` `exportMotionBlur`（samples/shutter，Section `export-motion-blur`）；`advanced-effects.mjs frameInterp` 纯计算 | 部分具备 | 降噪、去闪烁、光流慢动作真实渲染；预览与导出一致 | 3（09） | 相邻片段独立开关；拖影、闪边、重影、导出外溢 |
| A5 | 按镜头切分、检测节拍、主体跟踪 | `tracking-composite.mjs tracking()` 纯计算；`capability-catalog` 有 `edit.jlCut`（跳剪，非场景检测） | 部分具备 | 场景切换检测（scdet）、能量包络节拍、主体逐帧轨迹接抠像/蒙版 | 3（10） | 快切与闪光分开判断；节拍可改；切分可撤销；多人持续跟住 |
| A6 | 人声出现时压低音乐 | `color-audio-refine.mjs:57 ducking()` 生成可编辑包络，纯规则，未接音频轨与 `VolumeKeysLine.tsx` | 部分具备 | 真实人声区间检测、写入音乐增益关键帧、分轨与导出生效 | 3（11） | 说话下降、停顿恢复、不吞尾音、不抽动；保留人工关键帧 |
| A7 | 本地 AI 人声修复、TXT 口播稿 | 0 命中 | 待接入 | 本地人声修复模型与界面、导出附带 TXT | 4（16） | 实听修复效果；TXT 随成片输出 |
| A8 | 画布支持 10 倍长短边比 | `plugins/canvas` 存在；长短边比上限未核 | 待核 | 极宽/极高画幅上限与预览/导出 | 1（画布） | 10:1 与 1:10 项目创建、保存、重开、导出 |
| A9 | `film captions` 词级字幕命令 | `CaptionBatchTools.tsx`、`caption-batch.ts` 保留词级样式；无 `bobbyfilm film captions` 命令 | 待接入 | 词级时间生成字幕命令与导出 | 4（16） | 词级时间戳、随成片导出 |
| A10 | 画布文件/结果存入素材库 | `clip-tools.mjs`、`LibraryInspector.tsx` 有 `saveToLibrary` 入口 | 部分具备 | 画布右键/命令保存覆盖范围待核 | 1（画布） | 右键与命令各存一次，素材库出现且可再用 |
| A11 | 回复词句引用或评论 | 0 命中 | 待接入 | 选中词句引用、评论线程 | 2（配套服务） | 引用片段、回复、长对话继续 |
| A12 | Fish Audio、Kling 4.5 Preview（fal.ai）、Firecrawl | `plugins/fal`、`plugins/dashscope` 等存在；无 fish-audio / kling / firecrawl 独立插件；`get.mjs` 有 web-search 定义 | 待接入 | 三个服务的接入、动作、错误处理与依赖 | 2（配套服务） | 逐服务真实调用；缺账号/超时/失败提示 |
| A13 | 三个免账号公共图片/视频来源 | `plugins/pexels`、`plugins/pixabay` 已有 2 个 | 部分具备 | 第 3 个公共来源；免账号可用性核对 | 2（配套服务） | 三个来源各检索一次并取回素材 |
| A14 | 社区每周活动（带奖品） | 0 命中 | 外部依赖 | 上游活动数据与页面 | 1（社区） | 无真实数据时记为待验，不编造热度或活动 |

## Changed

| 编号 | 官方条目 | 本地实现与证据 | 状态 | 缺口 | 批次 | 验证方法 |
|---|---|---|---|---|---|---|
| C1 | 4K 拖动更快；Windows 多机位 HEVC 预览走显卡 | `capability-catalog` 有 `multicam.sync/export`；真实 4K/HEVC GPU 预览未核 | 待核 | 硬件加速预览路径与基准 | 4（14） | 同机同项目耗时、CPU/内存/显存峰值、降级结果 |
| C2 | Windows 抠像导出走显卡 | 0 命中 | 待接入 | GPU 人像抠像导出路径 | 4（14） | 有/无显卡两路径对比与输出质量 |
| C3 | 多片段抠像导出与预览更快 | 同上 | 待接入 | 多片段缓存/合并 | 4（14） | 多片段抠像耗时对比 |
| C4 | 检查器按画面/声音/速度/运动/色彩分区 | `FilmInspector.tsx` 现有 Section：`film-stage`、`film-rate`、`export-motion-blur`、`film-info`、`picture`、`position`、`text`、`sound`、`source`、`timing`、`speed`、`fades`、`transition`、`page-changes` | 部分具备 | 按五区重排、默认展开当前项、快速调色三滑块 | 4（13） | 切换分组不整页重绘；三滑块与完整调色共用参数 |
| C5 | 媒体面板多文件拖入按顺序 | 未核 | 待核 | 拖入顺序与多文件插入 | 1/3 | 一次拖 3 个文件，时间线顺序与选择顺序一致 |
| C6 | 低音量波形更易读 | `derived.mjs`、`BlockWaveform.tsx` 有波形生成与归一化峰值；注释写明静音段仍贴底 | 部分具备 | 低音量增益显示 | 3（回归） | 低音量片段波形可读且不误改音频 |
| C7 | 美颜减弱红斑同时保留肤色纹理 | `beauty-presets.mjs`、`vision-config.mjs` 有美颜预设 | 待核 | 红斑减弱参数与效果 | 3（回归） | 减弱红斑后保留肤色与商品纹理 |
| C8 | 剪映/CapCut 草稿对 MKV/FLV 免转码 | `plugins/film/server/jianying.mjs` 存在 | 待核 | MKV/FLV 中 H.264/HEVC 直接复制 | 4（16） | 导入 MKV/FLV 草稿核对不转码 |
| C9 | 版本历史保留恢复前内容、大素材更省空间 | `history.mjs`、`history-store.mjs`、`history-deleted.mjs`、`history-migrate.mjs`、`history-previews.mjs`、`history-turns.mjs`、`auto-versions.mjs` 完整；不依赖本机 git | 已具备（待核细节） | 恢复前保留、占用优化、30 天找回 | 4（15） | 不装 Git 还原历史；恢复前内容可找回 |
| C10 | 未发送消息按项目与对话分别保留；长对话继续 | `apps/desktop/chat/src/App.tsx` `ChatTurn.unsent`；`chat-store` | 已具备（待核细节） | 按项目/对话隔离与长对话续接 | 4（15） | 切项目不串草稿；重开恢复 |
| C11 | 网络跟随系统代理无需重启 | `ProjectView.tsx:389` 注释代理变更后重读；`updates.mjs` `setProxy` | 部分具备 | 全链路代理变更即时生效 | 2（配套服务） | 切换代理后不重启完成一次请求 |
| C12 | 无响应 agent 终止并可重发 | `main.mjs unresponsivePages` 为页面级；agent 级未核 | 待核 | 超时终止、重发入口 | 2（配套服务） | 模拟无响应后终止并重发 |
| C13 | 问题卡片显示各选项标题、关闭后可恢复 | `TurnQuestionCard.tsx`、`local-agent-run.ts` | 已具备（待核恢复） | 关闭重开后的恢复 | 2（配套服务） | 关闭再打开恢复选项 |
| C14 | 本机 Rapid-MLX 服务命名并标记不能读图的模型 | `local-models.mjs`、`providers/local.mjs`（Ollama/LM/vLLM/llama.cpp） | 已具备（待核细节） | Rapid-MLX 命名与能力标记 | 2（配套服务） | 接入本机服务，核对名称与模型标记 |
| C15 | 社区按标签、模型、描述搜索 | `community-search.mjs` | 已具备（待核字段） | 三个字段的检索覆盖 | 1（社区） | 按标签/模型/描述各搜一次 |
| C16 | 分享影片视频与其他文件各 4 GB 上限 | `zip.mjs` 支持 Zip64；分享上限未核 | 待核 | 两个 4 GB 上限与服务资格返回 | 1（社区） | 边界与超限提示 |
| C17 | `media get web-search --objective` | `get.mjs`、`bobbyfilm.schema.json` 有 `web-search` | 部分具备 | `--objective` 参数与 `takes` 声明 | 2（配套服务） | 带 objective 调用并核对返回 |
| C18 | Linux .deb 更新提示 | 只发布 Windows 安装包 | 平台不适用 | — | — | 不验 |

## Fixed

| 编号 | 官方修复 | 本地实现与证据 | 状态 | 批次 | 验证方法 |
|---|---|---|---|---|---|
| F1 | 拖到播放头的片段落在播放头处（#852） | 未核 | 待核 | 3 回归 | 拖到另一片段上方，落点=播放头 |
| F2 | 时间线边缘裁剪拉回即停（#832） | 未核 | 待核 | 3 回归 | 边缘拖动后回拉即停 |
| F3 | 模糊填充铺满整个舞台（#753） | `FilmInspector.tsx` 有 `blurFill` 属性；`inspector-look.tsx` 引用 | 部分具备 | 3（17） | 横竖混排、缩放移动后不露空边、不模糊前景 |
| F4 | 复制片段保留已校字幕；分割两半各自定位（#859/#860） | 0 命中 | 待核 | 3 回归 | 复制与分割后字幕与位置 |
| F5 | 半透明模板色在配色方案中保持（#847） | 未核 | 待核 | 3 回归 | 半透明颜色预览与导出 |
| F6 | 损坏时间线不影响其他项目，可找回最近有效版本（#850） | `perf-resilience.mjs` `BAD_FILE`；`history.mjs recoverVersions` | 部分具备 | 4（15） | 损坏单个时间线隔离并恢复 |
| F7 | GBK 字幕保留正文（#851） | 仅系统路径/注册表 GBK 处理（`environment.mjs`、`locations.mjs`），字幕解码无 GBK | 待接入 | 4（16） | GBK 字幕导入正文一致 |
| F8 | WebVTT 保留头部与首条字幕（#786/#841） | `transcripts.mjs`、`files.mjs` 有 vtt 处理 | 待核 | 4（16） | 带头部 VTT 导入核对首条 |
| F9 | 韩语词间空格保留（#835） | `subtitle-segments.mjs`、`transcripts.mjs` 有 Korean 分支 | 待核 | 4（16） | 韩语字幕空格比对 |
| F10 | 同起点双行字幕与 FCP 标题保留两行（#822） | 未核 | 待核 | 4（16） | 同起点双行导入导出 |
| F11 | 磨砂面板不再模糊底片（#836） | 未核 | 待核 | 3 回归 | 磨砂面板叠在素材上导出检查 |
| F12 | ffprobe 额外输出不中断预览/草稿（#779） | 未核 | 待核 | 4（16） | 注入额外输出行 |
| F13 | 裁后预览到末尾不回跳（#764） | 未核 | 待核 | 3 回归 | 裁剪后播放到末帧 |
| F14 | 倒放复合片段拆分组对部分（#803） | 未核 | 待核 | 3 回归 | 倒放复合片段拆分 |
| F15 | 时间显示 1:00 与「1 小时前」（#820/#849/#824） | `relative-time.test.mjs`、`formatTimecode` | 待核 | 4（13） | 60 秒/60 分钟边界 |
| F16 | 素材库添加后撤销保留原内容（#858） | 未核 | 待核 | 1（02） | 添加后撤销核对原内容 |
| F17 | 并发相同搜索只执行一次（#765） | `chat-store.ts` inFlight、`community-cache.ts` | 部分具备 | 1（02） | 并发同搜索只发一次 |
| F18 | 传输中断不退出 Studio、所选服务不被额度替代（#857/#856） | `providers/common.mjs`、`service-fetch.mjs` | 待核 | 2（配套服务） | 断流与额度边界 |
| F19 | 额度不足时提示（#740） | `BalanceNotice.tsx`、`lib/balance.ts` | 已具备 | 2（配套服务） | 余额不足提示 |
| F20 | 粗体内链接/代码可用、表格代码块完整渲染（#834/#795/#817/#823） | `Markdown.tsx` | 待核 | 2（配套服务） | 富文本渲染样例 |
| F21 | 更新检查无应答自行结束（#673） | `update-controller.mjs` 超时与直连重试 | 已具备（待核） | 2（配套服务） | 断网/无应答时检查自行结束 |

## Upgrade notes

| 编号 | 官方升级注意 | 本地现状 | 状态 | 批次 |
|---|---|---|---|---|
| U1 | 人像抠图与美颜模型首次联网下载（huggingface / googleapis），失败提示，之后离线 | 0 命中（人像抠像未接） | 待接入 | 4（16） |
| U2 | Canvas 命令需 `rev`，`canvas apply --base`（#797） | 未核 | 待核 | 1（画布） |
| U3 | Seedance 2.6 取代 2.5，480p 请求按 720p 执行并提示 | 未核 | 待核 | 4（16） |
| U4 | 阿里不再提供音乐生成 | 未核 | 待核 | 4（16） |
| U5 | 版本历史不再依赖本机 git，删除版本 30 天内可恢复 | `history.mjs` 自有存储 | 已具备（30 天待核） | 4（15） |
| U6 | Intel Mac 停留在 0.5.6 | 仅 Windows | 平台不适用 | — |

## Plugin developers

| 编号 | 官方条目 | 本地现状 | 状态 | 批次 |
|---|---|---|---|---|
| P1 | 插件 manifest 可声明 `home` | 无 | 待接入 | 1（03） |
| P2 | 搜索服务可声明 `takes`（objective） | 0 命中 | 待接入 | 2（配套服务） |

## 汇总

| 状态 | 条数 | 说明 |
|---|---|---|
| 已具备 / 已具备（待核细节） | 6 | C9 C10 C13 C14 C15 F19（另 F21 待核） |
| 部分具备 | 15 | H1 H3 H4 H5 A1 A2 A3 A4 A5 A6 A10 A13 C4 C6 C11（另 F3 F6 F17 待核） |
| 待接入 | 13 | H2 H6 A7 A9 A11 A12 A14 C2 C3 F7 U1 P1 P2 |
| 待核 | 21 | A8 C1 C5 C7 C8 C12 C16 C17 F1 F2 F4 F5 F8 F9 F10 F11 F12 F13 F14 F15 F16 F18 F20 U2 U3 U4 |
| 外部依赖 | 1 | A14（上游活动数据） |
| 平台不适用 | 2 | C18 U6 |

## 待验与风险

- 本表为源码级核对，未在安装版逐条实测；标「待核」的条目要在对应批次用真实 60 条批次（1208 20 条、1212 9 条、1223 17 条、混剪 14 条，共 60 条、740 条字幕）复验后才算有结论。
- 60 条批次源目录：`F:/主播视频/1208_最终交付`（20 条，1.2 GB）、`F:/主播视频/1212_剪辑交付_复检版`（9 条，564 MB）、`F:/主播视频/1223_总交付_专柜实拍版`（17 条，1.7 GB）、`F:/主播视频/混剪_1208至1223_14条`（14 条，1.6 GB），各自带 `字幕/*.srt`（20/9/17/14 个）。
- 独立测试副本与单独输出目录见 `D:/bobbyfilm-build-tmp/phase0-handoff/handoff.md`。
