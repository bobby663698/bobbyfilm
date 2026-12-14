# 影片格式与页面契约（完整版引擎）

来源：`plugins/film/SPEC.md`，加 2026-12-14 夜里的实证。便携版那套 `draw(t)` 规范见 `docs/SPEC.md`，
两套不通用：完整版引擎只认本文这一套。

## 1 影片：`bobbyfilm.html`

```html
<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=1920, height=1080">
  <style>.card { object-fit: cover; border-radius: 24px }</style>
</head>
<body>
  <section>
    <iframe id="title" src="scenes/title.html#t=0,3" at="0"></iframe>
  </section>
  <section>
    <video id="shot1" src="assets/a.mp4#t=12.2,15" at="0" speed="0.5" volume="0.8" class="card"
           style="left:56px; top:700px; width:968px; height:474px"
           overrides='[{"fade":[0.5,0]}]'></video>
  </section>
  <section>
    <audio id="bed" src="assets/bed.m4a#t=0,30" volume="0.4"></audio>
  </section>
</body>
</html>
```

规则：

- `body` 的直接子元素只能是 `<section>`，每段一条轨；`<section>` 里只能是 clip。
- clip 是 `<iframe>` / `<video>` / `<img>` / `<audio>` 四种之一。
- `at="秒"` 是入点；不写从 0 开始。
- `src="文件#t=a,b"` 是媒体区间（源内秒）；`
  `iframe` 不看 `#t`，它靠 `window.bobby.duration` 或 `style` 决定。
- `style` 里 `left/top/width/height` 是画面内的定位；`object-fit` 控制裁切。
- `overrides='[{"at":"#title","text":"…","style":{…},"t":[0,-40]}]'` 是逐拍覆盖（文本、样式、位移）。
- `speed`、`volume`、`class` 是可选属性。
- **影片页面不写 `<script>`**。要动的东西放进 clip 页面里。

## 2 页面（clip 的 HTML）

```js
const api = {
  frame(t, how) { /* 画出 t 秒的完整画面；可返回 Promise */ },
  duration: 3,            // 可选，自己的长度（秒），有限且 > 0
  ready: loadEverything(),// 可选，Promise 或返回 Promise 的函数
  width: 480, height: 320,// 可选，作为画面一部分时的尺寸
  frameReadsOverrides: true, // 可选，宿主先把 overrides 应用好再调 frame
};
window.film = api;   // 影片页面里那个 <iframe> 读 contentWindow.film
window.bobby = api;  // 单独打开（compose、check）读 window.bobby
```

**两个都要挂**。只挂 `window.bobby` 时，`bobbyfilm render` 会报
`window.bobby with a frame() function did not appear`，因为 `timeline.mjs` 的 `wakePage` 读的是
`contentWindow.film`。

- `frame` 是**必需**的；没有它，宿主报 `window.bobby with a frame() function did not appear`。
- `how` 是 `{ sample, samples, preview }`：运动模糊时 `sample` 0…`samples-1`，普通帧是 `0/1`。
- 页面里可以用任何库或不用库：Canvas 2D、WebGL、three.js、GSAP、SVG、纯 DOM。
- 只用 CSS 动画不行：宿主逐帧 seek，必须由 `frame(t)` 把每一刻画出来。
- 不要在 `frame` 里做一次性初始化，放到 `ready`。

## 3 实证（2026-12-14）

| 检查 | 结果 |
| --- | --- |
| `file://` 打开 clip 页面，`typeof window.bobby.frame` | `function`（页面本身合规） |
| `bobbyfilm render render-ok`（http 服务下） | 失败：`window.bobby … did not appear` |
| `bobbyfilm render templates/product` | 失败 2 条：`<div>` 不是轨；影片跑了脚本 |
| `bobbyfilm render` 的进度行 | `rendering 90 frames with 1 browser…`（3 秒 30fps） |
| CLI 起的 Editor | `http://127.0.0.1:4747/open?key=…` |

## 4 8 套模板的合规状态

`templates/{product,mosaic-reveal,2d-scene,vertical-ads,lesson,slides,charts,beat-cut}/bobbyfilm.html`
全部是旧格式（`<div id="bobbyfilm-stage">` + `<script src="./runtime.mjs">`），完整版引擎一条都渲染不了。
新建项目点导出会直接失败。重写口径：一个 `<section>` 放一个 `<iframe>` 指向 `scenes/…html`，
该页按第 2 节暴露 `window.bobby.frame`，需要声音再加一个 `<section>` 放 `<audio>`。

## 5 卡点已定位（2026-12-15 00:13）

`window.bobby` 那条报错不是服务或 CSP 的问题：`serve()` 起的 http 服务返回 200 `text/html`、无 CSP、body 2869 字节
（注入了 `__filmProgress` 脚本），脚本也执行了。真正的原因见第 2 节：影片页内的 iframe 读 `contentWindow.film`，
clip 只挂 `window.bobby` 就找不到。补 `window.film` 后 90 帧全部画出，导出成功，详见 `docs/EXPORT.md`。
