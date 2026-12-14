# bobbyfilm 影片规范 v1

一部影片 = 磁盘上的一个文件夹。`bobbyfilm.html` 是它的剪辑清单，
`project.bobby.json` 是它的项目参数，`shots/<id>/index.html` 是每个镜头，
`assets/` 放素材，`beats.json` 放节拍，`out/` 放导出结果。

## project.bobby.json

```json
{
  "version": 1,
  "title": "产品发布片",
  "fps": 30,
  "resolution": "1080p",
  "aspect": "16:9",
  "duration_seconds": 15,
  "shots": [
    { "id": "intro", "in": 0, "out": 4, "track": "video-1" },
    { "id": "product", "in": 4, "out": 11, "track": "video-1" },
    { "id": "outro", "in": 11, "out": 15, "track": "video-2" }
  ]
}
```

帧率取 24 / 25 / 30 / 60，时间码 `HH:MM:SS:FF`，分辨率取
480p / 720p / 1080p / 4k，比例 16:9 或 9:16。

## 镜头

每个 `shots/<id>/index.html` 导出全局 `draw(t)`，t 为该镜头内的秒数（浮点，
从 0 开始）。渲染器按帧号换算 t，逐帧调用，因此同一帧必须得到同一画面：
不要用 `Date.now()`、`Math.random()`、未固定种子的动画。

允许 CSS / SVG / canvas / WebGL / three.js / video / GSAP，不引入外部框架约束。
资源路径相对镜头目录，或用 `assets/` 下的相对路径。

## 时间轴

多轨（video-1 / video-2 / captions / audio），片段带 in / out / track，
播放头以帧为单位移动，切点吸附 8 px；开启 beats.json 时吸附到最近 beat，
容差 ±80 ms。

## 渲染

逐帧并行，worker 数 `min(hardwareConcurrency, 8)`；每 30 帧回报一次
render.progress；输出经 FFmpeg 合成 mp4，音频用 amix 混合，
每音轨 gain_db 范围 −24…+6，淡入淡出默认 120 ms。
