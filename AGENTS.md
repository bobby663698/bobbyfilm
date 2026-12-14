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
