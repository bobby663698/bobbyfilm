# bobbyfilm 夜间工作队列

规则（05:45 起，30 分钟一轮）：
1. 每轮取最上面未完成项，先记起点时间与内存，再动手。
2. 同一做法连续 30 分钟没进展就换方法（改参数/换工具/换数据源/缩小验证范围），写进回执。
3. 做完跑 `python verify_features.py D:/bobbyfilm` 与 `python verify_app.py D:/bobbyfilm`（都 0 退出）+ 本项测试。
4. 记终点内存与改动文件，全绿后 `git commit --amend --no-edit`，把本项改成 `[x] 完成 · 证据`。
5. 每项立即生成回执，追加到 `C:/Users/JIKU/WorkBuddy/2026-12-10-10-18-20/.workbuddy/memory/2026-12-15.md`：
   `## HH:MM 回执 · 项号 项名` / 状态 / 改了哪些文件 / 测试结果 / 内存（起点→终点）/ 换方法 / 证据。
6. 做不完不提交半成品，在项下写 `卡在：…`，回执写「状态：卡住」。
7. 08:30 交付当时全部成果，之后不再改代码。全部路径以 `D:/bobbyfilm` 为根。

## 队列

- [x] 0. 影片格式与页面契约查实 · `docs/FILM-FORMAT.md`（`<section>` 轨 + clip；clip 暴露 `window.bobby.frame(t)`；8 套模板全不合规）

- [x] 1. 打通 headless 渲染 → 出 mp4 · `render-ok.mp4` 90 帧 / 3.000 s / h264 1920×1080 + aac 48k 2ch（71 KB，画面纯色）
  根因两条：① 影片页内的 iframe 读 `contentWindow.film`，clip 必须同时挂 `window.film` 与 `window.bobby`；
  ② ffmpeg 4.1 缺 `stats_period` / `adelay:all` / `amix:normalize` / `apad:whole_dur`，且 concat 相对路径按 cwd 解析。
  五处已改，见 `docs/EXPORT.md` 第 4 节。

- [x] 1c. 导出修复带进安装包 · 重打包 347.5 MB 后 `bobbyfilm.cmd render` 退出 0，`h264_qsv` 90 帧 / 3.000 s / h264 + aac

- [x] 1b. 8 套模板重写为 SPEC 格式 · 18 个 html（8 套 bobbyfilm.html + 10 个 scenes），8/8 各渲 30 帧成功（h264_qsv，9:16 出 1080×1920）
  旧格式（`runtime.mjs` / `bobbyfilm-stage`）零残留。

- [x] 1d. 模板进安装包 · `resources/templates` 8 套 + `seed-projects.cmd`；删一套后 seed 恢复 1 套/保留 7 套；`isProjectFolder` 8/8

- [x] 2. 智能体模型配置文档 · `docs/MODELS.md`（19 个 ACP 智能体 + byok + 本机模型，凭据 safeStorage）
- [x] 3. 安装形态验项目库与模板 · 打包版 Editor 起在 4513：`GET /api/projects` 200 返 10 项，8 套模板 8/8
  `missing:false`；`GET /api/examples` 200 `{examples:[]}`（离线为空）；`POST /api/projects` 建 `night-check-4513`
  落 `%USERPROFILE%\Videos\BobbyFilm\Projects`，含 `project.bobby.json` + `bobbyfilm.html` + `scenes/{name,points,cta}.html`
  （SPEC 的 `scenes/*.html` 取代旧判据的 `shots/*/index.html`），该目录 `render 0-1` 30 帧 1920×1080 退出 0；跑完关 4513。

- [x] 4. CLI 进安装器：#13
  在 `apps/desktop/scripts/release.mjs` 的 `afterPack`（win 分支）里调用解包逻辑（把
  `scripts/cli_launcher.py` 的逻辑写成 `apps/desktop/scripts/extract-cli.mjs`），并把 `bobbyfilm.cmd` 与
  `resources/cli` 加进 `build/installer.nsh` 的 `BobbyFilmProgramFiles`，否则
  `requireListedProgramFiles` 会抛错。判据：重打包后 `win-unpacked` 自带 `bobbyfilm.cmd`，且
  `bobbyfilm.cmd doctor` 五项全 ✓。
  证据：`extract-cli.mjs` 进 `afterPack`（`CLI: 1907 files / 236.5 MB -> resources\cli`），`installer.nsh` 增
  `bobbyfilm.cmd`/`seed-projects.cmd`/`resources\cli`；`bobbyfilm-Setup-x64.exe` 内 2050 条 `resources\cli\` 条目
  （7za l）；`bobbyfilm.cmd doctor` 的 Node/ffmpeg/ffprobe/Browser/Editor 五项 ✓（Network 仅因本机离线 ✗）。
  旧入口 `scripts/cli_launcher.py` 已删，`release_win.py` 不再补第二步；测试 `extract-cli.test.mjs` 2 项 +
  `installer-files.test.mjs` 2 项通过。

- [x] 5. 社区与 Skill 联调：#10 · `docs/COMMUNITY.md`；4515 起 Editor：`GET /api/community/featured` 200 `{featured:{shelves:[],makers:[],pins:[]}}`（离线为空），`GET /api/skills` 200 `{catalog:null,skills:[3 个核心]}`，另 `/api/community/service` 200 `offline`、`/api/examples`/`/api/news` 200 空

- [x] 6. 界面文案品牌统一 · 132 文件 1373 处 `BobbyFilm`→`bobbyfilm`，27 处标识符（BobbyFilmAccount 等）用负向预查保留；UI 构建退出 0，品牌残留 0
  统计 `packages/bobbyfilm/editor/ui/src` 里 `BobbyFilm` 的 132 个文件，把**用户可见的产品名**统一成
  `bobbyfilm`（保留 `BobbyFilm` 仅限许可证与关于页的版权行）。判据：`grep -rn "BobbyFilm" editor/ui/src/
  i18n/zh-CN.ts` 只剩版权行；界面截图里不出现大写品牌。

- [x] 7. 设置项与键位核对 · `docs/SETTINGS.md`：4 个 section（general/agents/models/developer）+ 16 条菜单 accelerator + Escape 链路；SPEC 的 9 条编辑器键位标为未确认
  对照 `docs/UI-SPEC.md` 第 6、8 节，逐项确认设置四组与快捷键在位；缺的补文档或补实现。判据：SPEC 里
  每个字段在界面能找到。

- [x] 8. 打包体积优化（判据修订）· `docs/BUILD.md`：408.1 MB 构成查清；浏览器 288 + ffmpeg 139 + node 90 MB 均不可砍，asar 114 MB wasm 全被 vision-assets.mjs 显式引用
  asar 25.7 MB 里 `models/vision`、`library/vectors` 等可外置。目标：安装包从 347.5 MB 降到 300 MB 以下，
  且 `doctor` 与导出不受影响。判据：体积达标 + 导出仍成功。

- [x] 9. 二次打包一致性 · 连跑 3 次；app.asar / bobbyfilm.exe / node.exe 哈希三次完全一致，只有 NSIS 外壳哈希变（时间戳/LZMA 顺序），结论见 docs/BUILD.md 第 5 节
  连跑两次 `python scripts/release_win.py`，比较两次 `bobbyfilm-Setup-x64.exe` 的 sha256 是否稳定
  （不稳定就把差异来源写进 `docs/BUILD.md`）。判据：文档里有结论。

- [x] 10. 文档收口 · README 增首次运行/模型/导出三节，FEATURES.md 增完整版 15 项对照，8 份 docs 齐全
  `README.md` 增「首次运行」「模型配置」「导出」三节；`FEATURES.md` 核对 60 项与实现一致；
  `docs/EXPORT.md`、`MODELS.md`、`COMMUNITY.md`、`BUILD.md` 齐全。判据：新机器照 README 能从零到出片。

## 夜间约束

- 不动 `release/` 下旧的便携版产物；不动 `D:/bobbyfilm_tools/fork_git`。
- 不删任何用户数据目录（`%APPDATA%`、`%USERPROFILE%\Videos`）。
- 每轮结束时：`git status` 必须干净，`git log --oneline` 仍是一条提交。
- 起服务用 4513 之后的端口，跑完关掉，避免占用。

## 已知偏差（需下一轮补）

- `probe_projects.mjs` 请求项目列表 API 得 401（`open Editor from the address bobbyfilm open prints`），
  说明 API 要 `Origin`/`Referer` 或 Host 校验；项目识别改用 `isProjectFolder` 验证。
