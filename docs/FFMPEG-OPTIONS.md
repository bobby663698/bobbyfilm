# ffmpeg 选项与版本

导出与媒体处理用到的 ffmpeg 选项，以及它们要哪个版本才有。

## 结论（实测于 ffmpeg 9.0.2，gyan.dev essentials build）

| 选项 | 用在哪 | 9.0.2 |
|---|---|---|
| `-fps_mode passthrough` | `seekable.mjs`、`editor/server/derived.mjs`、`editor/server/proxies.mjs` | 有 |
| `-enc_time_base demux` | `seekable.mjs`、`editor/server/proxies.mjs` | 有 |
| `-copyts`、`-avoid_negative_ts`、`-itsoffset` | `seekable.mjs`、`macos-camera.mjs`、`media-tools.mjs`、`proxies.mjs` | 有 |
| `-movflags +faststart` | `seekable.mjs`、`macos-camera.mjs`、`clip-tools.mjs` | 有 |
| `-pix_fmt`、`-c:v`、`-c:a`、`-b:v`、`-b:a`、`-q:v`、`-frames:v`、`-bsf:v`、`-tag:v`、`-profile:v`、`-profile:a` | 多处 | 有 |
| `-color_primaries:v:0`、`-color_trc:v:0`、`-colorspace:v:0`、`-enc_time_base:v`、`-discard:v` | `seekable.mjs`、`proxies.mjs`、`derived.mjs` | 有 |
| `-hwaccel`、`-hwaccel_output_format`、`-hwaccel_device`、`-init_hw_device` | `encoders.mjs`、`proxies.mjs` | 有（需对应硬件） |
| `-allow_sw`、`-require_sw`、`-row-mt`、`-cpu-used` | `encoders.mjs`、`seekable.mjs`、`proxies.mjs` | 有 |
| `-noautorotate`、`-nostdin`、`-nostats` | `derived.mjs`、`proxies.mjs` 等 | 有 |
| `-filter_complex` | `local-cutout.mjs`、`media-tools.mjs`、`short-tempo.mjs` | 有 |
| `-/filter_complex` | `media-tools.mjs`（ffmpeg 7 起） | 有 |
| `-filter_complex_script` | `media-tools.mjs`（ffmpeg 7 前） | **7 起被删** |
| `-read_intervals` | `media-tools.mjs`、`seekable.mjs` | 有（**ffprobe** 的选项，不是 ffmpeg 的） |

## 两条必须记住的

**一、滤镜脚本选项按版本选。** ffmpeg 7 把 `-filter_complex_script` 删了，改名 `-/filter_complex`（前面的斜杠是它自己的写法）。
`media-tools.mjs` 的 `filterScriptOptionFor()` 按 `ffmpeg -version` 说的版本号选：

- 7 及以后 → `-/filter_complex`
- 7 以前 → `-filter_complex_script`
- **读不出版本号** → `-filter_complex_script`（保守：旧选项所有版本都认，新选项只有 7 起才有）

读不出版本号的情况真实存在：2018 年的快照输出的是 `ffmpeg version N-92722-gf22fcd4483`，那串数字是提交数，不是版本号。

**二、导出必需的选项要 5.1 才有。** `-fps_mode` 与 `-enc_time_base` 随 ffmpeg 5.1 到来，更早的构建不认，导出直接失败：

```
Unrecognized option 'fps_mode'.
Error splitting the argument list: Option not found
```

所以 `apps/desktop/src/ffmpeg-runtime.mjs` 不只看程序在不在，还看版本够不够新（`ffmpegUsable()`）：老版本会被当成没有，重新下载钉死的 9.0.2。

## 怎么重新核对

```bash
# 某个选项在某个版本下在不在
ffmpeg -hide_banner -h full | grep -- -fps_mode

# 真的跑一遍（比 grep 准：选项在但用错位置也会报错）
ffmpeg -hide_banner -f lavfi -i "testsrc2=s=64x64:r=10:d=0.3" \
  -fps_mode passthrough -enc_time_base demux -c:v libx264 -y out.mp4
```

改了导出相关的选项，把上表更新一行。
