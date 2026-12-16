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

可用入口是 CLI：`bobbyfilm look <时间>` 预览、`bobbyfilm render --out <新路径> --fps 30` 导出、`bobbyfilm cut add` 追加素材、`bobbyfilm skills` / `bobbyfilm skill <名>` 读技能。没有 `read_shot` / `write_shot` 这类 MCP 工具，不要按旧手册调用它们。

改影片前重读 `bobbyfilm.html`；导出写到新路径，不覆盖交付版。

## 原手册中的镜头与 Bridge 约定（存档，勿用于 0.5.7）

以下内容是旧版格式的存档，仅用于需要它的旧入口。**当前 0.5.7 不要按这里的 MCP 工具或 shots/<id>/index.html + window.draw(t) 操作**：
现行影片是 `bobbyfilm.html` 的 `<section>` + 页面 `window.film.frame(t)`，入口是 `bobbyfilm look/render/cut/skill` CLI。上方"当前影片契约"一节才是现行方法。
# bobbyfilm agent 手册

一部影片是一个文件夹。bobbyfilm.html 把镜头按时间轴剪在一起；
每个镜头是 shots/<id>/index.html，导出全局函数 draw(t)，t 为秒（浮点）。
只能用浏览器能画的东西：CSS / SVG / canvas / WebGL / three.js / video。
改完文件保存即可，编辑器会在 200 ms 内热更新，不用重启、不用点刷新。

## 工作流

1. bobbyfilm.open 读 project.bobby.json，拿 fps（24/25/30/60）与分辨率。
2. bobbyfilm.list_shots 看现有镜头与 rev。
3. bobbyfilm.read_shot 读要改的镜头，必须记下返回的 rev。
4. 用 bobbyfilm.write_shot 写回，base_rev 填第 3 步的 rev。
   收到 conflict 就重读再写，不要强写。
5. bobbyfilm.preview_frame 抽帧确认画面，再 bobbyfilm.render 导出。

## 镜头示例 shots/intro/index.html

```html
<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:#0E1116;color:#E6EAF0;
font:500 64px Inter,sans-serif;display:grid;place-items:center}
</style></head><body><div id="t"></div><script>
window.draw = function(t){
  document.getElementById('t').textContent = 'bobbyfilm';
  document.getElementById('t').style.opacity = String(Math.min(1, t / 0.6));
};
</script></body></html>
```

## MCP 工具

| 工具 | 参数 | 返回 |
|---|---|---|
| bobbyfilm.open | path | project.bobby.json 摘要 |
| bobbyfilm.list_shots | — | id / name / duration / rev 数组 |
| bobbyfilm.read_shot | id | index.html 全文 + rev |
| bobbyfilm.write_shot | id, html, base_rev | 新 rev 或 conflict |
| bobbyfilm.set_caption | id, text, size, color | 新 rev |
| bobbyfilm.set_timing | id, in, out, fps | 新 rev |
| bobbyfilm.get_selection | — | 当前选中片段与播放头帧号 |
| bobbyfilm.preview_frame | frame, scale | PNG base64 |
| bobbyfilm.render | resolution, fps, workers | job_id，进度走 render.progress |

bobbyfilm.render 的 workers = min(hardwareConcurrency, 8)，
resolution 取 480p / 720p / 1080p / 4k，每 30 帧回报一次 render.progress。

## Bridge

ws://127.0.0.1:4510/bridge，只绑 127.0.0.1，token 32 字节 hex，
写在 %APPDATA%/bobbyfilm/bridge.token。消息 v:1，字段
id / ts / type / source / rev / payload。心跳 ping 每 5 s，
断线 500 ms → 8 s 指数退避，最多 10 次；离线期间直接改文件，
由文件监听补发 file.changed。

## 约束

- 不要写旧规范名、旧包名、旧服务域名。
- 不读也不写 %APPDATA%/bobbyfilm/bridge.token。
- 模型 key 从项目根目录 models.json 读，直连服务商，不经过任何中转域名。
- 时间码用 HH:MM:SS:FF，帧率跟 project.bobby.json 一致。
