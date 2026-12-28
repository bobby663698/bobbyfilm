# bobbyfilm 功能对照表

29 项功能全部保留或重写，账号与模型网关链路整条摘掉，等价能力由 models.json 自填 key 直连承接。

| # | 功能 | 落点 | 状态 |
|---|---|---|---|
| 1 | 影片 = 网页文件夹 | bobbyfilm.html + project.bobby.json | 重写 |
| 2 | 镜头规范 | draw(t)，t 为秒 | 重写 |
| 3 | 网页技术开放 | CSS / SVG / canvas / WebGL / three.js / video | 保留 |
| 4 | 页面内元素编辑 | 检查器变换 / 文字组 | 保留 |
| 5 | 片段编辑 | 时间轴三轨 + 分割 / 入出点 | 保留 |
| 6 | 多轨与播放头 | bf-timeline，吸附 8 px | 重写 |
| 7 | 开放标准 | docs/SPEC.md + AGENTS.md | 重写 |
| 8 | 参考视频重做 | 七模式 content/copy/pace/captions/length/language/breakdown | 保留 |
| 9 | 逐帧并行渲染 | worker = min(hardwareConcurrency, 8) | 保留 |
| 10 | 帧率与时间码 | 24/25/30/60 fps，HH:MM:SS:FF | 保留 |
| 11 | 导出视频 | FFmpeg / FFprobe | 保留 |
| 12 | 素材导入 | 镜头库拖拽 | 保留 |
| 13 | 卡点剪辑 | beats.json，切点容差 ±80 ms | 保留 |
| 14 | 配音与音乐铺混 | 音频轨 + amix，gain_db −24…+6 | 保留 |
| 15 | 标题、跟踪、空镜 | 字幕轨 + b_roll | 保留 |
| 16 | 生成配音/音乐/图片/视频 | models.json 直连 | 保留 |
| 17 | 本地优先、无账号 | 全本地，断网可用 | 保留 |
| 18 | 任意编程智能体 | npx bobbyfilm + AGENTS.md | 保留 |
| 19 | Skill | bobbyfilm skill add <账号>/bobbyfilm | 重写 |
| 20 | 双向实时同步 | ws://127.0.0.1:4510/bridge，200 ms | 重写 |
| 21 | MCP 工具 | 9 个本地工具（`film_look`、`film_render`、`film_assist-read`、`film_captions`、`cut_add`、`media_get`、`canvas_read`、`canvas_apply`、`canvas_add`），每个插件的动作各一个 | 重写 |
| 22 | 一句话成片 | bobbyfilm make | 保留 |
| 23 | 产品片 | templates/product | 保留 |
| 24 | 照片马赛克揭晓 | templates/mosaic-reveal | 保留 |
| 25 | 2D 动画 | templates/2d-scene | 保留 |
| 26 | 竖屏广告 | templates/vertical-ads，9:16 | 保留 |
| 27 | 教学 / 演示 / 图表 | templates/lesson、slides、charts | 保留 |
| 28 | CLI | npx bobbyfilm / npx bobbyfilm open | 重写 |
| 29 | 桌面分发 | Electron 便携包 bobbyfilm.exe，启动即开示例项目 | 新增 |
| 30 | 智能体窗口 | 右侧独立列：消息流 + 工具步骤卡 + composer + 快捷指令 | 新增 |
| 31 | 本地智能体执行 | 自然语言 → 7 个 MCP 工具真改项目 / 舞台 / 时间轴 / 导出 | 新增 |
| 32 | 项目 / 模板 / 资源库 / 社区 | 左导航四视图，八套模板一键开项目，素材导入 | 新增 |
| 33 | 同种风格 UI | 中性色阶、Inter/PingFang、12px 圆角、片段类型色板 | 重写 |

验收：`python verify_features.py .`，退出码 0 才算全在且品牌字符串清零。

## 完整版能力对照（2026-12-15）

上面 29 项是便携版（`release/` 下的 zip）的功能对照。完整版（`bobbyfilm-Setup-x64.exe`）来自仓库自带的
Editor + 桌面壳，能力口径不同，单列如下：

| # | 能力 | 落点 | 状态 |
|---|---|---|---|
| 1 | 影片 = 声明式网页 | `bobbyfilm.html` 的 `<section>` + clip | 实测 8/8 模板出片 |
| 2 | clip 帧协议 | `window.film.frame(t)` + `window.bobby.frame(t)` | 实测，见 `docs/FILM-FORMAT.md` |
| 3 | 24 面板编辑器 | `packages/bobbyfilm/editor/ui`（517 文件） | 在包内 |
| 4 | 智能体对话栏 | `apps/desktop/chat` + 18 个 ACP 智能体 | 在包内，配置见 `docs/MODELS.md` |
| 5 | 工具步骤卡 / 变更卡 / 权限卡 | `chat/src/components` | 在包内 |
| 6 | 多标签、deep link、更新器 | `apps/desktop/src` | 更新源默认关闭 |
| 7 | 项目库 / 社区 / 技能 | `editor/server` + 8 套离线种子项目 | 离线种子已验 8/8 |
| 8 | 逐帧渲染 | Chromium headless shell 159 | 实测 30 帧 / 2 s |
| 9 | 导出 h264 + aac | ffmpeg 4.1 essentials + 硬件 `h264_qsv` | 实测 90 帧 / 3 s |
| 10 | 声音混音与响度 | `media-tools.mjs`（4.x 兼容写法） | 实测 aac 48k 2ch |
| 11 | CLI | `bobbyfilm.cmd`（doctor / render / skills） | doctor 全项 ✓ |
| 12 | 本机模型（转写 / 抠图） | `providers/local.mjs` + wasm | wasm 引用已核 |
| 13 | 设置 4 组 + 搜索 | `SettingsModal.tsx` | 实测，见 `docs/SETTINGS.md` |
| 14 | 桌面快捷键 16 条 | `apps/desktop/src/menu.mjs` | 实测 |
| 15 | 品牌与无更新源 | `flavor.mjs` / `product*.json` | exe 元数据全小写，更新源空 |

完整版验收：`verify_features.py` 44/44、`verify_app.py` 21/21；出片、doctor、种子项目均有实测证据。
