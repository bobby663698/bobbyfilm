# BobbyFilm v1.0.0 · 发布说明

Windows x64 · 开源 AI 视频助手 · 写 HTML，渲染 MP4。

## 下载（二选一）

| 文件 | 说明 |
|---|---|
| `bobbyfilm-Setup-x64.exe` | 安装版。双击安装，开始菜单里有 bobbyfilm。 |
| `bobbyfilm-win-x64-v1.0.0.zip` | 绿色版。解压即用，自带 ffmpeg / Chromium / Node。 |

两个包内容一致，都包含本说明里列出的全部修复。

## 一键启动（无需任何手动步骤）

双击 `bobbyfilm.exe` 即可，不需要命令行参数、不需要设环境变量、不需要手动启动任何服务：

- **软件渲染默认开启**：显卡驱动不兼容的机器也能打开，不会黑屏。预览会慢一些，但稳定。
- **`--no-sandbox` 默认加上**：沙箱起不来的机器不再黑屏。
- **社区服务自动拉起**：软件启动时检测本地服务，没有就自己起一个；退出时自动清理，不留孤儿进程。重启电脑后照样一键可用。

想退回显卡渲染（健康的机器）：设环境变量 `BOBBYFILM_SOFTWARE_GPU=0`。

## 启动参数表

| 参数 / 环境变量 | 作用 | 默认 |
|---|---|---|
| `BOBBYFILM_SOFTWARE_GPU=0` | 关闭默认的软件渲染，改用显卡 | 软件渲染开启 |
| `--no-sandbox` | 已默认加，无需手动传 | 开启 |
| `--remote-debugging-port=9222` | 开发诊断用，普通用户不用 | 关闭 |
| `--user-data-dir=<路径>` | 指定全新的用户数据目录（验证用） | 系统默认目录 |
| `BOBBYFILM_COMMUNITY_MODE=local` | 社区改用内置离线服务（不连官方） | proxy 优先 |

## 社区数据来源

- 默认：本地 proxy 转发官方社区，拿到完整内容（技能、示例、创作者、模型榜单）。
- 官方不可达、被限流（429）或 5xx 时：自动返回合规空索引，面板照常渲染，不弹"读不到社区"横幅；官方恢复后自动拉满数据。
- 完全离线：设 `BOBBYFILM_COMMUNITY_MODE=local`，用随包的内置离线服务。

## 本版本修复清单

- **首页/项目页/剪辑页黑屏**：补齐 preload 的 0.5.7 native 接口；统一 `of-*` → `bf-*` 前缀；修正 `desktop:tabs` 载荷解包。
- **剪辑工作台整块黑**：修正 scope key 不兼容；`film.html` → `bobbyfilm.html` 路径；预览桥接等待对象从 `window.bobby` 改为 `window.film`。
- **界面显示原始 i18n key**：`speechReview` 文案移到顶层。
- **社区更新横幅**：社区服务随软件自启；上游限流兜底。
- **一键启动**：软件渲染与 no-sandbox 固化到主进程。
- **打包稳定性**：临时目录改到数据盘，避免 C 盘满导致打包失败。

## 已知限制

- 软件渲染下预览比显卡渲染慢，属预期取舍。
- 首次启动社区面板可能需要几秒拉数据；离线或限流时显示空面板，不是错误。

## 校验

`SHA256SUMS.txt` 内含安装包与便携包的 SHA-256，下载后可核对：

```
certutil -hashfile bobbyfilm-Setup-x64.exe SHA256
certutil -hashfile bobbyfilm-win-x64-v1.0.0.zip SHA256
```

源码与构建脚本见仓库。
