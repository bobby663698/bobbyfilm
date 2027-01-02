<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a></p>

<p align="center">
  <img src="docs/site/showreel.svg" alt="BobbyFilm · Edit alongside an AI agent on one timeline." width="100%">
</p>

<h2 align="center">Edit alongside an AI agent on one timeline.</h2>

<p align="center">
  <a href="https://github.com/bobby663698/bobbyfilm/releases/latest"><strong>Get BobbyFilm ↗</strong></a> &nbsp;·&nbsp; <a href="docs/bobbyfilm.webp">Watch the demo</a> &nbsp;·&nbsp; <a href="https://github.com/bobby663698/bobbyfilm/releases">Releases</a> &nbsp;·&nbsp; <a href="https://github.com/bobby663698/bobbyfilm/issues">Report an issue</a>
</p>

## First cut

Open the desktop app, import your clips, then give the agent a specific edit.

> Keep the original sound. Start with a wide shot, cut to the lighthouse, and hold on the light for two seconds.

Check the cut in the timeline. Adjust the timing, review your captions and export a preview.

**Try a local rough cut in R39.** Open a project and choose **执行 → 先出方案** in the chat panel. Pick the videos, check the proposed time ranges and confirm to append them. **成果** keeps the task record and links to project history. The five roles in **我的智能体** share 13 skills. Free-form model instructions stay in a draft until you send them.

[Developer setup](CONTRIBUTING.md) · [Project format](plugins/film/SPEC.md) · [License](LICENSE)

## About

BobbyFilm turns any coding agent into a video agent, with editors to change anything it makes.

You and the agent work on the same film, together and live. Whatever the agent changes, you see as it happens; whatever
you change, the agent sees too. The agent does most of the work; you point at anything and ask for a change, or make it
yourself.

- **The agent makes the film.** Use Claude Code, Codex, any other coding agent, or the one built into the desktop
  app. It finds footage, music and voices, writes each shot and cuts them together while you watch.
- **Point at anything.** A clip, a moment, a stretch of the timeline, a spot in the frame, a line of subtitles, a card
  on the canvas. Point at it, say what you want, and the agent knows exactly what you mean.
- **Change it by hand.** Inside any shot, move, scale and rotate any element, retype its text, restyle its color, font
  and size, and animate it, even word by word. On the timeline, trim, split and reorder clips, change their speed,
  volume and fades, crop, grade and cut out the background, and edit subtitles and voice-over. Your edits land in the
  same files, and the agent builds on them.

## Installation

**Desktop app**  [Open the latest release ↗](https://github.com/bobby663698/bobbyfilm/releases/latest)

Expand **Assets** and choose the installer for your system. For Windows x64, look for `bobbyfilm-Setup-x64.exe`. Other platforms depend on the release.

> Agent, model and export options vary by installation. Check what your provider receives and charges before sending media.

**Your own coding agent.** Add the skill (needs Node 22.2+ and ffmpeg), then ask for a film:

```bash
bobbyfilm skill add bobby663698/bobbyfilm
```

> Make a 20-second launch video for my CLI, with music.

### Install as an agent plugin

From [`.agents/plugins/marketplace.json`](.agents/plugins/marketplace.json) (BobbyFilm skills):

```bash
codex plugin marketplace add bobby663698/bobbyfilm
codex plugin add bobbyfilm@bobbyfilm
```

Claude Code: `/plugin marketplace add bobby663698/bobbyfilm`, then `/plugin install bobbyfilm`.

## Editors

Each editor is a different way to work on the same film, and in every one you and the agent work together. BobbyFilm
comes with four, and more official editors are in development for different kinds of people: simple enough for anyone
to pick up, and professional workbenches for those who want them. Editors follow the Community's open standard, so
anyone can build one and share it.

- **Screening**: watch the film full size. Click a moment, drag across a stretch or circle part of the frame, and the
  agent knows what you are pointing at.
- **Edit**: a full timeline of clips, text, captions, voice-over and sound. Move, scale and restyle anything inside a
  shot. Export a video, or take the timeline to Final Cut Pro, Premiere Pro or DaVinci Resolve.
- **Canvas**: a board for planning, with notes, images, clips and voices side by side. Generate each with your
  services, then send them to the timeline in order.
- **Color**: grade every clip with scopes, color wheels and curves, from camera log footage or with `.cube` LUTs. What
  you preview is what you export.

All four share one library: your own footage in folders, linked rather than copied and found again when you move it,
alongside BobbyFilm's free music, sound effects, voices and stickers.

## Community

The Community is an open standard for everything you can add to BobbyFilm, and anyone can build for it.

- **Plugins** extend BobbyFilm itself with new editors and connectors to outside services. BobbyFilm's own editors are
  plugins, built the same way as anyone's.
- **Skills** teach the agent a way of making a kind of film.
- **Assets** are music, sound effects, transitions, effects, text styles, stickers and templates.
- **Examples** are complete projects to learn from and remix.

Each is a plain folder. Add one from the Community window, [build a plugin](plugins/README.md) or [write a skill](skills/bobbyfilm/SKILL.md). Projects and drafts stay on this computer by default. To submit work for review, connect to a shared directory and check the [sharing and permissions guide](docs/CREATOR_DIRECTORY.md) (in Chinese).

## How it works

A film is a folder with a `bobbyfilm.html`: tracks of clips, styled with CSS.

```html
<meta name="viewport" content="width=1920, height=1080">
<section>
  <iframe src="title.html#t=0,4"
          overrides='[{"at":"h1","text":"Aura Pods","style":{"color":"#7fd4ff"}}]'></iframe>
</section>
<section>
  <video src="assets/footage.mp4#t=12,18" at="4" style="left: 160px; top: 90px; width: 1600px; height: 700px"></video>
</section>
<section>
  <audio src="assets/music.mp3" volume="0.6"></audio>
</section>
```

Each shot is a web page whose one function, `draw(t)`, draws any moment with anything a browser can draw (three.js,
WebGL, canvas, SVG, CSS, GSAP, video) and always the same picture for the same `t`, so it renders the same on any
machine, the agent can check every frame, and no framework such as Remotion or HyperFrames is needed.

```js
window.bobby = {
  draw(t) { /* draw the complete picture at t seconds */ },
};
```

**Your changes stay yours.** When you change something inside a shot by hand, such as its text, color, position or
size, BobbyFilm saves it in the clip's `overrides` rather than in the page's code. The agent can rewrite the page and
your changes still apply. The full format is in [SPEC.md](plugins/film/SPEC.md).

## Contributing

To run BobbyFilm from source or send a pull request, read [CONTRIBUTING.md](CONTRIBUTING.md). Report bugs in
[Issues](https://github.com/bobby663698/bobbyfilm/issues) with the report from Settings → Developer → Copy report, and
security issues as [SECURITY.md](SECURITY.md) describes.

<details>
<summary>Windows build notes in Chinese · Windows 构建与验证</summary>

以下保留历史构建记录，脚本和验收项目随版本变化，请以当前分支的 [开发指南](CONTRIBUTING.md) 为准。

### 完整版（原版 Editor + 智能体对话栏）

仓库里带着完整的桌面应用：`apps/desktop`（Electron 主进程、多标签、更新、ffmpeg、智能体管理）、
`packages/bobbyfilm/editor`（编辑器服务与 UI）、`apps/desktop/chat`（对话面板）。

```bash
corepack pnpm install --frozen-lockfile --registry=https://registry.npmmirror.com
cd apps/desktop
corepack pnpm exec vite build --config shell/vite.config.ts   # 出 shell/dist（Editor + chat 同页）
corepack pnpm exec electron .                                  # 起窗口，本机验证
cd ../.. && python scripts/release_win.py                      # 出 Windows 安装包
# 历史脚本（本分支未附带） python verify_app.py .                              # 完整版 21 项验收
node scripts/check-all.mjs                          # 发布前的全部检查（一句话跑完）
```

`node scripts/check-all.mjs` 一次跑完发布前该查的：五语种词表一致、界面用到的词都在、文档里的数字与实现相符、
定时器与临时目录不留下东西、社区在上游不在时照样能用、发布的包内容完整、README 承诺的两套验收。
带 `--full` 时还会用 CDP 看运行中的每一页（需要应用以 `--remote-debugging-port=9222` 启动）。

产物在 `apps/desktop/.release/win-x64/out/`：`bobbyfilm-Setup-x64.exe`（NSIS，按用户安装，不要管理员）
与 `latest.yml`。安装后 `win-unpacked` 就是安装目录内容，`resources/runtime` 自带
`ffmpeg` + `ffprobe`（`BOBBYFILM_FFMPEG_DIR` 从本机复制）、`node.exe`（`BOBBYFILM_NODE_DIST` 走 npmmirror）、
`ms-playwright/chromium_headless_shell`（`BOBBYFILM_BROWSERS_DIR` 从本机缓存复制）。
跑起来时 Editor 服务监听 `127.0.0.1:4747`（安装版），页面由应用内的壳加载。

安装目录里补 CLI：打包时 `apps/desktop/scripts/extract-cli.mjs` 已在 `afterPack` 把 `bobbyfilm` 包从 asar
解到 `resources/cli`，并写好 `bobbyfilm.cmd` 与 `seed-projects.cmd`，所以 `bobbyfilm-Setup-x64.exe` 装完自带命令
行，不用再单独跑一步。验证：

```bash
cd apps/desktop/.release/win-x64/out/win-unpacked && ./bobbyfilm.cmd doctor
```
`doctor` 应显示 ffmpeg、ffprobe、Browser、Node、Editor 五项全 ✓。

`scripts/release_win.py` 做三件事：清空 `shell/dist` 与 `editor/ui/dist`（避免旧产物）、给 corepack 的
pnpm 生成 `pnpm.cjs` 入口（Node 22 不允许直接 spawn `.cmd`）、按 `--platform=win --arch=x64 --official` 调
`apps/desktop/scripts/release.mjs`。品牌取自 `apps/desktop/src/flavor.mjs`（`bobbyfilm` /
`com.bobbyfilm.desktop`）。默认出官方构建：更新源取 `packages/bobbyfilm/product.official.json` 的
`desktop.updates`（当前为 GitHub Releases 最新版的资产目录
`https://github.com/bobby663698/bobbyfilm/releases/latest/download`，布局见 CONTRIBUTING.md），`--feed=https://…` 或环境变量
`BOBBYFILM_UPDATES_URL` 可临时覆盖；`--no-official` 出不带更新源的本地构建（设置 → 关于里显示更新关闭）。
出包后用 `node apps/desktop/scripts/publish-github.mjs <版本号>` 把安装包、`.blockmap`、`latest.yml`/`beta.yml`
传成该版本的 GitHub Release（草稿 → 传完 → 发布），已装的软件即可在设置里在线升级。

#### 首次运行：从零到出片

1. 双击 `bobbyfilm-Setup-x64.exe`。NSIS 按用户安装，不要管理员；装完开始菜单里有 `bobbyfilm`。
2. 双击安装目录里的 `seed-projects.cmd`。项目库（`~/Videos/BobbyFilm/Projects`）会多出 8 套项目：
   产品片、马赛克揭示、2D 场景、竖屏广告、教学图表、幻灯片、数据图表、卡点剪辑。已有同名项目会保留，不覆盖。
3. 打开 bobbyfilm → 左侧「项目」→ 选「产品片」。它自带 3 个镜头页，按 `bobbyfilm.html` 的 `<section>` 播放。
4. 对话栏底部点模型按钮选一个：先用 bobbyfilm 自带的，或在终端装好 Claude Code / Codex 后选它（19 个 ACP 智能体的清单见 `docs/MODELS.md`）。
5. 发一句「给产品片加一个结尾页」。消息流里会出工具步骤卡（输入 / 输出 / 耗时）和变更卡，可逐项撤销。
6. 导出：在项目目录打开命令行，跑 `bobbyfilm.cmd render . --fps 30`，得到 `<项目名>.mp4`。
   本机实测 90 帧 / 3 秒 / 1920×1080 / h264 + aac / `h264_qsv` 硬编，详见 `docs/EXPORT.md`。

#### 模型配置

三条路：本机已登录的 ACP 智能体（推荐）、自有密钥（`byok`）、本机开源模型。
凭据由 `safeStorage` 加密存在应用数据目录，不进项目和对话。字段、路径、排错顺序见 `docs/MODELS.md`。

#### 导出

`bobbyfilm.cmd render <项目目录> [--fps 30] [--4k] [--blur] [--loudness -14] [--workers N]`。
整片写到项目目录，`a-b` 区间写到 `.bobbyfilm/cache/render/`。
格式、clip 契约（`window.film` + `window.bobby.frame`）、ffmpeg 4.x 兼容改动见 `docs/EXPORT.md`。

### 便携版（自研轻量壳）

```bash
corepack pnpm install --frozen-lockfile   # 安装 workspace 依赖
node scripts/fetch_electron.mjs           # 取 Electron Windows 运行时
node scripts/build_shell.mjs              # 构建新编辑器界面到 dist/
python scripts/pack.py                    # 产出 release/bobbyfilm-win-x64-v1.0.0.zip
# 历史脚本（本分支未附带） python verify_features.py .    # 44 项功能与品牌清零验收
```

桌面壳入口 `apps/desktop/src/main.mjs`（见 `apps/desktop/package.json` 的 `main`），界面由 `apps/desktop/shell/` 构建，
前端源码在 `apps/desktop/src/` 与 `apps/desktop/chat/src/`。设计语言沿用中性色阶
（`#141414` / `#191919` / `#202020`）、Inter/PingFang、13.5px 字号密度、12px 圆角与片段类型色板。

启动即打开内置示例项目。左导航「编辑器 / 项目 / 模板 / 资源库 / 社区」切主视图；
编辑器区为镜头库 + 舞台 + 时间轴，右列是智能体窗口，最右是检查器。
智能体窗口输入一句自然语言就调用 9 个 MCP 工具里的一个或几个，消息流里显示工具步骤卡
（工具名、输入、输出、耗时），工具结果直接写回项目、舞台、时间轴或触发渲染。
「打开项目」读 `project.bobby.json` 与 `shots/<id>/index.html`；空格播放、逐帧调 `draw(t)`、
导出逐帧 PNG 再由 FFmpeg 合成 mp4。

规格见 `docs/SPEC.md`，功能对照表见 `FEATURES.md`，智能体手册见 `AGENTS.md`，
模型密钥在 `models.json` 里自填、直连服务商。

</details>
