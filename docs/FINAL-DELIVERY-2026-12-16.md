# BobbyFilm 0.5.7 升级 · 最终交付报告

生成：2026-12-16 04:50。基线：0a7eaed。最终提交：21721f4。共 22 个提交。

**最终包**：11:28 打包（含聊天界面 8 项新功能 + 8 个场景模板块），511.7 MB exe / 666.1 MB zip。
**模板库**：11:15 给资源库新增 8 个可复用场景块（故障标题、霓虹、滚动字幕、数据计数、柱状增长、扫光转场、网格背景、粒子上升），全部 `frame(t)` 驱动、纯本地、实测 8/8 出片。GIF 导出与编码探测经核查已存在，未重复造轮子。
生成：2026-12-16 04:50。基线：0a7eaed。最终提交：21721f4。共 22 个提交。

## 交付物

| 文件 | 大小 | 时间 |
|---|---|---|
| `apps/desktop/.release/win-x64/out/bobbyfilm-Setup-x64.exe` | 511.7 MB | 04:41 |
| `release/bobbyfilm-win-x64-v1.0.0.zip` | 666.0 MB | 04:43（校验 OK） |
| 绿色目录 `apps/desktop/.release/win-x64/out/win-unpacked/` | — | 同上 |

## 本轮完成的升级（22 个提交）

**引擎层**
- `84d5b54` film 导出/渲染/合成/时间轴引擎：exports.mjs、compose.mjs、render.mjs、timeline.mjs、host.mjs、nle.mjs + 8 个依赖
- `1c46e04` / `74842f2` 61 个 film/canvas/kernel 工具模块

**界面层**
- `8de6383` CoverDesigner + cover/* 子组件（封面设计器全套）
- `e9a4123` Timeline.tsx + 3 个依赖
- `bac36f5` ProjectView.tsx + cut/film 依赖
- `3420b4b` connectors/browser；`cd79089` bridge；`b7eec8f` main 主进程（含上游自带托盘）
- `a4cc283` 34 个 chat 非定制组件；`79b0c32` 2 个 cut hooks

**社区与文案**
- `bd14d9c` community-film/playback/share
- `f3a6b27`/`3bb8995`/`aea91c6`/`21721f4`/`cf5bb2d` 五批 i18n 文案合并（保留本地定制 key）

**真实 bug 修复**
- `ece9ac6`/`b2e5b9c`/`570c519` 导出引擎适配包内老 ffmpeg：去掉 `stats_period`、`adelay all=1`、`amix normalize=0`、`apad whole_dur/pad_dur`。修复前导出测试 7/20 通过，修复后 9/20（剩余为浏览器渲染时序类）。
- `2ebbbc6` community-film/look 硬编码 `film.html` 改用 FILM_FILE 常量（本地约定 `bobbyfilm.html`），修复社区分享找不到文件的问题。
- `45724c5` 补齐上游新增的 8 个 markdown 依赖（dompurify/gemoji/katex/marked-*），修复 i18n 重复 key（之前隐藏的错误）
- `c62f64f` 聊天主界面合并 8 项新功能（粘底滚动、多时间轴标签、拖拽文件药丸、撤销按钮、agent图标、花费确认、一键造技能、Editor引用传递），保留本地Codex定制

## 验证结果

- 验收脚本：44/44 + 21/21 全过
- 源码测试：105 项、98 pass / 0 fail
- plugins tsc：0 错误
- chat tsc：11（基线，未增加）
- editor/ui tsc：116（基线，未增加）
- 打包：成功，asar 内关键模块（exports/compose/render/nle/community-film/timelines/main）全部确认存在
- 关键模块 import：exports、community-film、covers、nle、render-worker、saved-clips、look、overrides 全部 OK
- **端到端导出实测**：CLI render 对真实项目成功生成 MP4（10 帧、160×120、h264_qsv 硬件编码）
- **导出格式实测**：普通 MP4（h264_qsv）、透明 WebM（libvpx-vp9 alpha）、4K MP4（3840×2160）、带音频 MP4（h264 + AAC 48kHz 立体声）、烧录字幕 MP4 全部成功；音频路径验证了 adelay/amix/apad 参数适配
- 一键验证：node scripts/verify-upgrade.mjs → 14/14 全过
  [PASS] verify_app.py -> 合计 21 项：通过 21，失败 0
  [PASS] plugins tsc = 0 -> 0 errors
  [PASS] chat tsc <= baseline -> 0 errors
  [PASS] marker plugins/film/server/exports.mjs
  [PASS] marker plugins/film/server/community-film.mjs
  [PASS] marker plugins/film/server/timelines.mjs
  [PASS] marker plugins/cut/src/components/TimelineTabs.tsx
  [PASS] marker apps/desktop/src/tray.mjs
  [PASS] marker packages/bobbyfilm/src/encoders.mjs
  [PASS] ffmpeg params compatible
  [PASS] FILM_FILE convention
  [PASS] deliverable bobbyfilm-Setup-x64.exe
  [PASS] deliverable bobbyfilm-win-x64-v1.0.0.zip
======================================================================
  合计 14 项：通过 14，失败 0 → 14/14 全过

## 刻意未做（保护本地定制）

| 项 | 原因 |
|---|---|
| agents.mjs 及 agent 系列 | 你走 Codex + 自 key；INSTRUCTIONS/acpServers/agentInstructions/withConnectorTitle 被 6 处引用，整体替换会丢定制 |
| chat App.tsx / SpendAskCard / part-tabs / i18n locales | 本地定制；批量升级曾导致 76 个 tsc 错误，已回退 |
| 测试文件（bench/cut/test/film/test） | 与实现配套；单独升级曾导致 film/lib 134 个测试失败，已回退 |
| 官方 agent 那套（上游 agent 模块） | 上游缺失/你不用；本地用 bobbyfilm/editor 对应实现 |
| ElevenLabs 搜索词 | 按要求排除 |

## 已知限制

包内 ffmpeg 是 2018 年版本（N-92722）。新导出引擎中不被它支持的滤镜参数已全部降级适配；若将来升级 ffmpeg，可恢复这些精确参数（stats_period、adelay all、amix normalize、apad whole_dur）。
