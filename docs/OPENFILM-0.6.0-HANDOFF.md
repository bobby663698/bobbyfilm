# OpenFilm 0.6.0 第 0 批交接包（WorkBuddy → Codex）

- 交接日期：2026-12-28
- 交接方：WorkBuddy（唯一正式仓库 `D:/bobbyfilm` 与安装目录 `F:/新建文件夹/bobbyfilm` 写入方）
- 对应任务书：`C:/Users/JIKU/Documents/ChatGPT/AI剪辑/outputs/BobbyFilm_总任务书与分工_Codex_WorkBuddy_v2.md`

## 1. 当前基线与可回滚包

| 项 | 值 |
|---|---|
| 分支 / 提交 | `dev/v2-first-batch` / `13895b9`（UI phase 1，工作区干净） |
| GitHub main | `68156617c5f1`（与本轮改动前一致；第 0 批文档提交后更新） |
| 日常安装目录 | `F:/新建文件夹/bobbyfilm`，程序版本 2.0.5 |
| 日常版 app.asar | 74,776,527 B，sha256 `b1408b37dfe50585…` |
| 当前候选安装包 | `D:/bobbyfilm/release/bobbyfilm-Setup-x64.exe`，574,423,758 B，sha256 `f60318c2f3ba9d1cfed505a639e14dcbc418673d684a790aae6352d4e5d73b1b` |
| 回滚包（当前，13895b9） | `D:/bobbyfilm-build-tmp/verified-backup/bobbyfilm-Setup-x64.v2.0.5-phase1.exe`（同哈希） |
| 回滚包（阶段一前，4523ec5） | `D:/bobbyfilm-build-tmp/verified-backup/bobbyfilm-Setup-x64.v2.0.5-verified.exe`，sha256 `ca0da5da…619d2` |
| 配置目录 | `C:/Users/JIKU/AppData/Roaming/bobbyfilm`（`agents.json`、`editor-secrets`、`agent-skills`、`Local Storage` 等，恢复步骤见 `verified-backup/anchor.json`） |
| 旧工程兼容 | 旧项目可直接打开；阶段一仅新增 `bobbyfilm.ui.v1` 偏好键并兼容原 `memoryOpen`，未改项目格式 |

## 2. 上游比较基线

- OpenFilm Release `v0.6.0`，published `2026-12-26T13:14:27Z`，tag commit `2407c6a23380218858031daca49f53d9bbd66928`，对比范围 `v0.5.8...v0.6.0`。
- 官方说明标注 tag 还含安装包构建后的少量修复，本清单以 tag 源码为准。
- 逐项差异清单见 `docs/OPENFILM-0.6.0-DIFF.md`（59 项，含来源、现有实现与证据、状态、缺口、批次、验证方法）。

## 3. 已接入 / 部分具备 / 待接入（摘要）

- **已具备（6）**：版本历史不依赖本机 git（`history*.mjs`）、未发送消息草稿（`ChatTurn.unsent`）、问题卡片（`TurnQuestionCard.tsx`）、本地模型服务（`local-models.mjs`、`providers/local.mjs`）、社区搜索（`community-search.mjs`）、额度不足提示（`BalanceNotice.tsx`）。
- **部分具备（15）**：Chat/Studio 双模式、Avatar（仅 lipsync 工具入口）、Assets、Screening（ReviewCenter/ReviewPanel + screening 工作台）、速度曲线（`trim-advanced.mjs speedCurve` 纯计算）、自动配色（`color-audio-refine.mjs shotMatch` 纯建议）、蒙版关键帧（`mask-composite.mjs`）、运动模糊（`exportMotionBlur` 已接导出）、主体跟踪（`tracking-composite.mjs` 纯计算）、人声避让（`ducking()` 纯规则）、画布存入素材库、免账号公共源（pexels/pixabay 已有 2）、检查器分组、低音量波形、代理变更重读。
- **待接入（13）**：Remake、100+ 连接器核对、本地人声修复/TXT 口播稿、`film captions` 词级命令、回复引用评论、Fish Audio/Kling 4.5/Firecrawl、社区每周活动（外部依赖）、Windows GPU 抠像导出、多片段抠像提速、GBK 字幕、抠像/美颜模型按需下载、manifest `home`、search `takes`。
- **待核（21）**：列于差异清单，按批次用真实 60 条实测后定论。
- **平台不适用（2）**：Linux `.deb` 更新提示、Intel Mac 停更。

## 4. 受影响接口（Codex 开发独立模块时的对接点）

| 领域 | 接口 / 落点 |
|---|---|
| 界面偏好 | `apps/desktop/chat/src/lib/ui-prefs.ts`（localStorage `bobbyfilm.ui.v1`，现有字段 `memoryOpen`）；第 1 批加 `mode` 与面板偏好 |
| 审片 | `ReviewCenter`、`ReviewPanel`、`plugins/film/server/review.mjs`（报告 `output:{fps,durationMs,variable}`、`offsetMs`）、`ExportTray.tsx` |
| 时间线 / 检查器 | `plugins/cut/src/components/ProjectView.tsx`、`FilmInspector.tsx`（Section：`picture`/`sound`/`speed`/`timing`/`transition`/`export-motion-blur` 等）、`KeyframesSection.tsx`、`VolumeKeysLine.tsx`、`Timeline.tsx` |
| 调色 / 音频 | `inspector-color.tsx`、`adjust/Wheels.tsx`、`plugins/film/server/color-suite.mjs`、`color-audio-refine.mjs` |
| 能力目录 | `plugins/film/src/lib/capability-catalog.ts`、`plugins/film/server/capability-bridge.mjs`、`capability-apply.mjs`（纯规则模块，注释明确 no DSP runtime） |
| 导出 / 续跑 | `plugins/film/server.mjs`（`POST /projects/:project/export-preview` 等）、`plugins/film/server/perf-resilience.mjs`（`exportResume`） |
| 历史 / 版本 | `packages/bobbyfilm/editor/server/history.mjs`、`history-store.mjs`、`history-deleted.mjs`、`history-migrate.mjs`、`history-previews.mjs`、`auto-versions.mjs` |
| 素材库 | `asset-library.mjs`、`library.mjs`、`library-transfer.mjs`、`MediaPool.tsx`、`LibraryDrawer.tsx` |
| 连接器 | `plugins/<service>/plugin.json` + `server.mjs`；现有 50+ 目录 |
| 剪映草稿 | `plugins/film/server/jianying.mjs` |
| 本地模型 | `apps/desktop/src/local-models.mjs`、`providers/local.mjs` |
| 聊天 | `apps/desktop/chat/src/App.tsx`（`ChatTurn.unsent`）、`TurnQuestionCard.tsx`、`BalanceNotice.tsx`、`Markdown.tsx` |
| 画布 | `plugins/canvas/`（clip 工具、`canvas-clip.ts`、`canvas-presets.ts`） |
| CLI | `bobbyfilm.cmd`，打包脚本 `apps/desktop/scripts/extract-cli.mjs`；`film captions` 待补 |
| 审片入口 | 播放器条重复按钮已收（`4523ec5`），主要入口在导出栏；`ReviewCenter` 仍可用 |

## 5. 字段示例（项目 / 素材 / 片段 / 版本 / 审核 / 任务关联）

第 1 批先验证状态保存与恢复；第 4 批接完整返修。以下为约定字段，Codex 用跨版本返修案例核对后反馈：

```json
{
  "project": { "id": "mashup-1208-1223", "name": "混剪_1208至1223_14条", "folder": "E:/AI剪辑/bobbyfilm-v2-phase0/real-batches/mashup" },
  "asset": { "id": "a06", "file": "06_三只中号包怎么选.mp4", "sha256": "<sha256>", "durationMs": 0, "fps": 25 },
  "clip": { "id": "clip-06", "assetId": "a06", "colorLabel": null, "trackIds": ["v1", "a1", "c1"] },
  "version": { "id": "v1", "projectId": "mashup-1208-1223", "kind": "delivery", "basedOn": null, "createdAt": "2026-12-28T09:00:00Z" },
  "review": {
    "id": "rv-06-1",
    "projectId": "mashup-1208-1223",
    "filmId": "clip-06",
    "versionId": "v1",
    "status": "pending",
    "timeMs": 12340,
    "rangeMs": [12340, 13400],
    "box": { "x": 0.12, "y": 0.08, "w": 0.30, "h": 0.12 },
    "anchor": { "assetId": "a06", "sourceMs": 12340, "clipId": "clip-06" },
    "note": "只移动遮脸这组文字，其余不动",
    "author": "user",
    "result": null
  },
  "task": {
    "id": "exp-0001",
    "projectId": "mashup-1208-1223",
    "versionId": "v1",
    "kind": "revise",
    "targets": ["clip-06"],
    "status": "queued",
    "progress": { "done": 0, "total": 1 },
    "outputs": []
  }
}
```

- 五态：`pending` 待审核、`needs_fix` 需返修、`fixing` 返修中、`recheck` 待复查、`approved` 已通过。
- 快捷三态映射：待审核 = `pending + recheck`；需返修 = `needs_fix + fixing`；已通过 = `approved`。
- 规则：批注绑定项目 / 影片 / 版本 / 时间点或区间 / 画面相对坐标（0–1）；导出任务绑定入队时工程版本；`colorLabel` 只作标记不改审核结论；镜头已删或对应不明时提示重新定位，不静默贴到另一镜头；首次查看不自动通过；修正版为新版本且状态为 `recheck`，原版审核记录保留。

## 6. 可复现实例与测试素材

- **最重要验收案例**：打开混剪 14 条，对第 06 条（`06_三只中号包怎么选.mp4`）某时刻框选遮脸文字，要求只移动这组文字；先预览，确认后仅重导第 06 条；原版可回看，其余 13 条文件哈希不变；关闭重开仍回到该条批注并可对比两版。
- **真实批次（60 条，740 条字幕）源目录**：
  - `F:/主播视频/1208_最终交付`：20 条 MP4 + 20 SRT，1.2 GB
  - `F:/主播视频/1212_剪辑交付_复检版`：9 条 MP4 + 9 SRT，564 MB
  - `F:/主播视频/1223_总交付_专柜实拍版`：17 条 MP4 + 17 SRT，1.7 GB
  - `F:/主播视频/混剪_1208至1223_14条`：14 条 MP4 + 14 SRT，1.6 GB
- **独立测试副本**（已复制）：`E:/AI剪辑/bobbyfilm-v2-phase0/real-batches/{1208,1212,1223,mashup}`（60 条，4.9 GB）；单独输出目录 `E:/AI剪辑/bobbyfilm-v2-phase0/out/`。原目录与副本互不改写。
- 每条视频均为 1080×1920 MP4（混剪与 1208/1212 成片），字幕为同名 SRT；1223 目录含原始 MOV 与成片混合，以成片 17 条为批次对象。

## 7. 测试基线（第 1 批前）

| 项 | 基线 |
|---|---|
| 启动（热启动，本机 2026-12-28 17:16） | window visible +1040 ms；main interactive +2977 ms；5 进程 / 1 窗口；4747、4510 监听 |
| 资源 | 总 WorkingSet 815.7 MB；句柄合计 2995 |
| 全链路体检 | `health-check.mjs` 11/11 PASS（`D:/bobbyfilm-build-tmp/phase0-health.log`）；C 盘空闲需 ≥4 GiB 阈值，已把测试/更新残留移入 `D:/bobbyfilm-build-tmp/c-quarantine/` |
| 桌面端测试 | 历史基准 742 项（阶段一实测 718 pass / 2 fail（单独复跑通过）/ 1 cancelled（沙箱禁 reg.exe）/ 17 skip） |
| 剪辑插件 e2e | 79 项，历史 53 pass / 3 fail（三项单独复跑 15/15 通过）/ 23 skip，满载时序抖动已记录 |
| 静态检查 | `check-main-api` 16/16；`check-imports` 2740 导入 / 525 文件；五语 4867 词一致；`tsc -p plugins`、`tsc -p chat`、`tsc -p shell` 通过 |

## 8. 请 Codex 核对的事项（第 0 批）

1. 对照官方 release 与 tag 源码复核 `docs/OPENFILM-0.6.0-DIFF.md` 的 59 项状态，重点标出「有界面/有声明但未接通」的项。
2. 用跨版本返修案例核对第 5 节字段示例，给出需要增删的字段。
3. 核对「已具备」6 项与「部分具备」15 项的证据是否成立，特别是能力目录模块仅为纯计算、未接渲染的判定。
4. 给出旧版问题样例与真实测试素材索引（按任务书第 0 批 Codex 交付）。

## 9. 已知限制

- 本清单为源码级核对，未逐项在安装版实测；标「待核」的 21 项需按批次实测后定论。
- C 盘在核对时一度剩 3.87 GB（低于色彩归一化 4 GiB 阈值），已把 2455 个 `bf-*` 测试临时目录（1.1 GB）、`bobbyfilm-desktop-updater`（548 MB）、`update-backup`（266 MB）及 21 个 fixture/stale 更新残留移入 `D:/bobbyfilm-build-tmp/c-quarantine/`（可逆，未删除）；迁移后复跑体检。
- 60 条批次按交付成片计；4K、HEVC、多机位、横屏、特殊字幕样本缺，标「未测」，待第 4 批补样本。
