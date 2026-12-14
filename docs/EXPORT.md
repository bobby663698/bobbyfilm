# 导出链路（完整版引擎）

## 1 一条命令

```bash
cd <安装目录>
./bobbyfilm.cmd render <项目目录> --fps 30 --loudness -14
```

- 整片输出到 `<项目目录>/<项目名>.mp4`；`a-b` 区间输出到 `.bobbyfilm/cache/render/`。
- 参数：`--fps`（可小数）、`--4k`、`--scale`、`--blur` / `--samples` / `--shutter`（运动模糊）、
  `--alpha`（透明背景）、`--workers`（并发浏览器数）、`--subtitles`、`--loudness`（LUFS，`-14` 适合网络视频）。
- 依赖：`resources/runtime/ffmpeg/ffmpeg.exe`、`ffprobe.exe`、`ms-playwright/chromium_headless_shell-1248`、
  `runtime/node/node.exe`；`bobbyfilm.cmd` 会把这些目录放进 PATH 并设 `PLAYWRIGHT_BROWSERS_PATH`。

## 2 实测（2026-12-15 00:13，本机）

项目：`D:/bobbyfilm_tools/render-ok`（一个 `<section>` 放 `<iframe>` 标签页 + 一个 `<section>` 放静音 `m4a`）。

```
rendering 90 frames with 1 browser…
→ D:\bobbyfilm_tools\render-ok\render-ok.mp4
  90 frames · 3s at 30 fps · 1920×1080 · 1 worker · libx264 · 4.8 s
! --loudness: the film's sound is silent, left as it is
```

`ffprobe`：

```json
{ "streams": [
    { "codec_name": "h264", "codec_type": "video", "width": 1920, "height": 1080 },
    { "codec_name": "aac",  "codec_type": "audio", "sample_rate": "48000", "channels": 2 } ],
  "format": { "duration": "3.000000", "size": "71699", "bit_rate": "191197" } }
```

71 KB 是因为画面是纯色 + 静音，码率低；流与时长都对。

## 3 clip 契约（出片失败最常见的原因）

影片页面里的 `<iframe src="scenes/x.html">`，那个页面必须：

```js
const api = { duration: 3, frame(t) { /* 画 t 秒 */ } };
window.film = api;    // 影片页内的 iframe 读这个
window.bobby = api;   // 单独打开 / compose 读这个
```

只挂 `window.bobby` 会在渲染时报：

```
clip "x" (scenes/x.html): scenes/x.html: window.bobby with a frame() function did not appear
```

因为 `plugins/film/lib/timeline.mjs` 的 `wakePage` 读的是 `contentWindow.film`。

## 4 ffmpeg 4.x 兼容（本仓库已改）

上游按 ffmpeg 5.1+ / 8.x 写，4.1 会逐条报错。已改的三处：

| 报错 | 位置 | 改法 |
| --- | --- | --- |
| `Unrecognized option 'stats_period'` | `packages/bobbyfilm/src/media-tools.mjs` | 去掉 `-stats_period 0.25`，用默认 0.5 s |
| `Option 'all' not found`（adelay） | 同上 | `adelay=<ms>|<ms>`（每声道一个延迟），单声道先 `pan=stereo` |
| `Option 'normalize' not found`（amix） | 同上 | `amix=inputs=N:dropout_transition=0,volume=N` 抵掉 1/N 缩放 |
| `apad: whole_dur` 不存在 | 同上 | `apad=whole_len=<duration*48000>` |
| `Impossible to open 'chunk-0-30.mp4'` | `plugins/film/lib/render.mjs` | concat 的 `list.txt` 写绝对路径并转义 `'`（concat 按进程目录解析相对名） |

这些改动只影响 ffmpeg 参数与 list 写法，语义不变。

## 5 换更新的 ffmpeg（可选）

`ffmpeg 4.1` 没有 `libvpx-vp9` 的某些选项与 `-fps_mode`。要换：

1. 取到完整构建（含 libx264 / aac / libass）的 `ffmpeg.exe`（≥ 5.1）。
2. 覆盖 `resources/runtime/ffmpeg/ffmpeg.exe`，保留同目录的 `ffprobe.exe` 与 `LICENSE.txt`。
3. `./bobbyfilm.cmd doctor` 应显示新版本号，导出重跑一遍。

注意 `ms-playwright/ffmpeg-1013/ffmpeg-win64.exe` 是 **7.0.1 精简版**（只有 png 编码、无 libx264/aac/lavfi），
不能当通用 ffmpeg 用。
