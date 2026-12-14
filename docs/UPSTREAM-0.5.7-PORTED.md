# 上游 0.5.7 移植清单（2026-12-15）

本地原版本 0.5.2。上游 0.5.7 共改 300 个文件 / 7 个 commit。逐条核对后，移植如下。

## 已加进软件

| 功能 | 上游文件 | 本地落点 | 效果 |
|---|---|---|---|
| Windows/导出内存保护 | `packages/openfilm/src/browser-memory.mjs` | `packages/bobbyfilm/src/browser-memory.mjs` 整文件替换 | 浏览器进程内存超 2–8 GB 自动停，导出报明确错误；加 CDP 进程追踪、失效会话丢弃、最小占用过滤。调用方 `browser.mjs:47` 的 `guard(browser, marker)` 不变。测试 2/2 通过（3 项中 1 项环境跳过）。 |
| 社区 Featured 排序 | `studio/ui/src/lib/community-featured.ts` 的 `featuredFirst()` | `packages/bobbyfilm/editor/ui/src/lib/community-featured.ts` 新增函数；`components/library/PluginsPane.tsx` 改用 | 精选按编辑摆放顺序排（原版只做"精选在前、内部无序"）；主页 10 个 hero、影片/技能/素材按精选优先。类型检查通过。 |
| 版本号 | 三个 `package.json` | 0.5.2 → 0.5.7 | doctor / 窗口标题 / 安装器版本对齐。 |
| 更新说明 | 上游 CHANGELOG 0.5.7 段 | `docs/UPSTREAM-0.5.7-CHANGELOG.md` | 保留上游原文供查。 |

## 没加（原因）

| 功能 | 上游改动 | 为什么没加 |
|---|---|---|
| 导出器 AV1 / 码率 / 硬件降级 | `encoders.mjs` 364 → 748 行 | 整体重写，改了类型（`ChipCodec` 加 av1）和大量 API；本地调用链按旧签名，直接换会破坏 h264_qsv 导出。核心 h264/hevc 本地已可用。 |
| 严格读源文件 / 磁盘调度 | 新增 `windows-storage.mjs` 157 行 | 需接入 `seekable.mjs`、`encoders.mjs`（300 行级改动）才生效；单独放文件不影响任何行为，故不放。 |
| 选区导出为独立文件 | Cut 插件改动 | 本地 `plugins/cut` 与上游 Cut 结构不同，需单独适配。 |
| 批量关闭时间轴标签 | 同上 | 同上。 |
| 字幕分割保留花字 | 同上 | 同上。 |
| 空白对话 6 秒重载 | `apps/desktop/chat/src/App.tsx` +301/-175 | 本地 App.tsx 1635 行与上游差异大，改动跨聊天状态机。 |
| HEIC 方向 / FCP 变速 | `media-tools.mjs` +227/-47 | 本地 media-tools 343 行，改动跨导入与导出。 |
| ElevenLabs 搜索词计数 | 服务端 | 本地用自有 byok 链路，不接官方语音网关。 |
| Intel Mac 停更 | 发布配置 | 本项目只出 Windows 包。 |

## 验证

- `verify_features.py` 44/44
- `verify_app.py` 21/21
- `browser-memory.test.mjs` 2/2（3 项 1 跳过）
- `tsc --noEmit -p editor/ui/tsconfig.json` 无错误


## 追加移植（2026-12-15 15:00，0.5.3–0.5.6 逐版核对后）

基线确认：本地是 0.5.2（`seekable.mjs` 819 行 / `encoders.mjs` 364 行，与上游 v0.5.2/v0.5.3 一致；v0.5.4 起 seekable 1230 行）。

| 功能 | 来源版本 | 本地落点 | 效果 |
|---|---|---|---|
| 空白/黑窗自动重绘重载 | 0.5.6 + 0.5.7 | `apps/desktop/src/page-presentation.mjs` 整体升级到 0.5.7（新增 `keepPainted` / `keepPaintedOnce` / `createPictureChecks`）；`apps/desktop/src/main.mjs` 接线：窗口 focus/show 时检查当前页，黑了先重绘再重载 | 电脑唤醒、切屏、加屏幕、切回对话后画面丢失，自动恢复。旧 API 全保留，调用方不变 |
| 小文件波形优先生成 | 0.5.6 (#641) | `packages/bobbyfilm/editor/server/derived.mjs` 移植 `soundAhead` / `nextAhead` + `ahead` 队列 + `makingWaves` | 导入一批素材时，小文件先出波形和可播放副本，不再被多 GB 大文件堵住 |

未移植（逐版核对后判定）：
- 0.5.3：Cut 检查器窄布局、葡语字幕断句——用不上（不做葡语）
- 0.5.4：社区 Films 页面重做、agent 大升级、Canvas 协作、右键加预设——跨多文件、与本地 Cut/社区结构不同，风险高
- 0.5.5：对话隔离、慢网装插件、切对话不闪——改动在 UI 状态机，你以单对话为主，收益低
- 0.5.6：缓存清理（本地已有同款）、ComfyUI（不用）、黑窗重绘（已加）、soundAhead（已加）、换账号重连（无官方账号）
- 0.5.7：ElevenLabs（按要求排除）、AV1/选区导出/硬件码率（跨层大改，已记原因）
- 窗口关闭进托盘（0.5.7 window-lifecycle）：需 tray.mjs 配套且改函数名，跳过

验证：verify 44/44 + 21/21；browser-memory.test 2/2（3 项 1 跳过）；tsc --noEmit 无错误。
