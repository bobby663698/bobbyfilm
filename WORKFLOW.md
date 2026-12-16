# BobbyFilm 开发与影片工作流

## 先确定运行入口

- 开发前查看当前分支、根目录 package.json 和相关插件的测试脚本。
- 操作影片前用目标安装版的版本信息和动作清单确认可用命令。若使用 HTML 工程，读内置 film 技能或对应源码。已知 0.5.7 安装版提供 look、render 和 cut add。cut add 用于追加素材。
- 下方保留原手册的镜头和 Bridge 约定。仓库有对应源码，但使用前应核对当前运行入口是否暴露这些接口。

## 按交付物验收

| 改动 | 验收 |
|---|---|
| 技能安装或介绍 | 先验证能加载，再打开资源库看实际介绍、说明书及使用步骤。覆盖已打开详情时更新文案的场景。 |
| 时间轴 | 用一个小工程复现。检查剪口前后、保存重开及重新编辑。遇到锁定轨或版本冲突时，核对用户改动仍在。 |
| 成片导出 | 使用独立输出路径，核对实际文件的画幅、时长、音轨和关键剪口。记录实际观看、听音和抽帧范围。 |
| 长任务 | 用简短进度交代已通过项和当前阻塞。验收全部满足后交付，并列出未验证范围。 |

## 当前影片契约（0.5.7）

一部影片是一个文件夹，根目录 `bobbyfilm.html` 用 `<section>` 表达轨道，每个 section 里是片段：

```html
<section>
  <video src="assets/clip.mp4#t=0.5,2.5" at="0"></video>
  <iframe src="subs/cue-0001.html" at="0.2"></iframe>
</section>
```

每个页面（含 iframe 里的字幕页）必须暴露 `window.film = { duration, frame(t) }`：导出器按 t 逐帧驱动它，而不是靠页面自己的时钟。只有 `window.bobby.draw(t)` 的旧页在 0.5.7 导出里会失败。

可用的入口是 CLI：`bobbyfilm look <时间>` 预览、`bobbyfilm render --out <新路径> --fps 30` 导出、`bobbyfilm cut add` 追加素材、`bobbyfilm skills` / `bobbyfilm skill <名>` 读技能。没有 `read_shot` / `write_shot` 这类 MCP 工具，不要按旧手册调用它们。

改影片前重读 `bobbyfilm.html`；导出写到新路径，不覆盖交付版。
