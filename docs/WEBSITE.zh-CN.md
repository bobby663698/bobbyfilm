# BobbyFilm 项目网站

本地直接打开 [首页](index.html)、[分镜示例](workflow.html) 或 [下载和版本](download.html)。分镜示例使用原创灯塔插画，点击四个镜头，即可对照构图、时间和剪辑说明。它不调用模型，也不读取本机工程。下载与反馈按钮会前往 GitHub。

## 交给发布者

站点是独立静态文件，无需构建。由发布者选择托管位置，保持下列文件相对路径，将它们放在同一个站点根目录。仅分发这份清单，避免连同仓库中的其他工作文档一起部署。

- `index.html`、`workflow.html`、`download.html`
- `brand-mark.svg`、`bobbyfilm.webp`
- `site/project.css`、`site/shots.js`、`site/harbor.svg`、`site/showreel.svg`

仓库首页的四份 README 直接使用 `docs/site/showreel.svg`。合并时请一并保留 `docs/CREATOR_DIRECTORY.md` 等文档。当前首页的下载入口指向 GitHub Releases，最新版本跟随该仓库的公开发布记录。发布后请在桌面和手机上核对三个页面的导航、下载目标和演示图，再将已确认的站点地址填入仓库简介。此目录没有设置自动部署或改动仓库配置。
