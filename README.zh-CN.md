<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a></p>

<p align="center">
  <img src="docs/site/showreel.svg" alt="BobbyFilm · 在同一条时间线上，和 AI 一起剪。" width="100%">
</p>

<h2 align="center">在同一条时间线上，和 AI 一起剪。</h2>

<p align="center">
  <a href="https://github.com/bobby663698/bobbyfilm/releases/latest"><strong>获取桌面版 ↗</strong></a> &nbsp;·&nbsp; <a href="docs/bobbyfilm.webp">看操作演示</a> &nbsp;·&nbsp; <a href="https://github.com/bobby663698/bobbyfilm/releases">历史版本</a> &nbsp;·&nbsp; <a href="https://github.com/bobby663698/bobbyfilm/issues">反馈问题</a>
</p>

## 试剪第一条视频

打开桌面版，导入素材，在对话里告诉智能体你想怎么剪。

> 保留原声。先放海岸全景，再切到灯塔，最后让灯光多停留两秒。

在时间线上回看剪口，调整镜头长短，核对字幕，再导出一份预览。

**在 R39 里试试本机粗剪。** 打开项目，在聊天区选「执行 → 先出方案」，勾选素材，看过分镜起止时间再确认追加。到「成果」里查看记录或打开历史版本。「我的智能体」里有 5 个部门和 13 项技能。想交代具体要求，可以输入 `@编导部 做一版`，点「带到对话」后检查草稿，再决定是否发送。

[开发指南](CONTRIBUTING.md) · [工程格式](plugins/film/SPEC.md) · [许可证](LICENSE)

## 简介

BobbyFilm 让任何编程智能体都能做视频，再配上编辑器，它做出的一切你都能改。

你和智能体实时协作，做的是同一部片子：智能体改了什么，你马上就能看到；你改了什么，智能体也能看到。大部分由智能体完成；你可以指着任何东西让它改，也可以自己动手。

- **智能体来做。** 用 Claude Code、Codex、其他编程智能体，或桌面版自带的智能体。它找素材、音乐和配音，写好每个镜头再剪到一起，你在旁边看着片子成形。
- **指着说。** 一个片段、某一刻、时间线上的一段、画面里的一块、一句字幕、画布上的一张卡片。指给它，说你想怎么改，智能体就知道你说的是哪里。
- **亲手改。** 镜头里的任何元素都能移动、缩放、旋转，改文字，改颜色、字体、字号等样式，加动画，连逐字逐词的文字动画也行；时间线上能剪短、分割、调换顺序，改速度、音量和淡入淡出，裁剪画面、调色、抠像，改字幕和配音。你的改动写进同一份文件，智能体会在此基础上接着做。

## 安装

**桌面版**  [打开最新发行版 ↗](https://github.com/bobby663698/bobbyfilm/releases/latest)

展开 **Assets**，按系统选择安装文件。64 位 Windows 可找 `bobbyfilm-Setup-x64.exe`。其他平台请以当期发布页为准。

> 智能体、模型和导出选项取决于安装版本和配置。向外部服务发送素材前，请核对数据范围和费用。

**你自己的编程智能体。** 安装技能（需要 Node 22.2+ 和 ffmpeg），然后让它做一部片子：

```bash
bobbyfilm skill add bobby663698/bobbyfilm
```

> 给我的命令行工具做一个 20 秒的发布视频，配上音乐。

## 编辑器

每个编辑器都是处理同一部片子的一种方式，在每一个里都是你和智能体协同工作。BobbyFilm 现在自带四个，更多官方编辑器正在开发中，面向不同的人：普通人一上手就会用，专业的人也有自己的专业工作台。编辑器遵循社区的开放标准，任何人都可以开发自己的编辑器并分享出来。

- **放映**：大屏看片。点一个时刻、拖过一段，或在画面上圈出一块，智能体就知道你指的是什么。
- **剪辑**：完整的时间线，放片段、文字、字幕、配音和声音。镜头里的任何东西都能移动、缩放、改样式。导出视频，或把时间线带到 Final Cut Pro、Premiere Pro、DaVinci Resolve。
- **画布**：构思用的白板，笔记、图片、片段、声音并排摆开。用你的服务逐个生成，再按顺序送上时间线。
- **调色**：用示波器、色轮和曲线给每个片段调色，支持相机 Log 素材和 `.cube` LUT。预览什么样，导出就什么样。

四个编辑器共用一个素材库：你自己的素材按文件夹管理，链接而不复制，挪了位置也能找回；旁边是 BobbyFilm 免费的音乐、音效、声音和贴纸。

## 社区

社区是一套开放标准，涵盖所有能加进 BobbyFilm 的东西，任何人都能为它开发。

- **插件**给 BobbyFilm 本身加上新的编辑器，以及连接外部服务的连接器。BobbyFilm 自带的编辑器也是插件，和任何人的做法一样。
- **技能**教智能体做某一类片子的方法。
- **素材**包括音乐、音效、转场、特效、文字样式、贴纸和模板。
- **示例**是完整的项目，可以照着学，也可以拿来改。

每一种都是普通文件夹。你可以在社区窗口添加，也可以[制作插件](plugins/README.md)或[编写技能](skills/bobbyfilm/SKILL.md)。默认只保存在本机。连接共享目录后，可以提交作品供审核。分享前请先看[作品来源与授权](docs/CREATOR_DIRECTORY.md)。

## 原理

一部片子是一个带 `bobbyfilm.html` 的文件夹：一条条轨道上的片段，用 CSS 设置样式。

```html
<meta name="viewport" content="width=1920, height=1080">
<section>
  <iframe src="title.html#t=0,4"
          overrides='[{"at":"h1","text":"Aura Pods","style":{"color":"#7fd4ff"}}]'></iframe>
</section>
<section>
  <video src="assets/footage.mp4#t=12,18" at="4" style="left: 160px; top: 90px; width: 1600px; height: 700px"></video>
</section>
<section>
  <audio src="assets/music.mp3" volume="0.6"></audio>
</section>
```

每个镜头是一个网页，只靠一个函数 `draw(t)` 画出任意一刻，浏览器能画的都能用（three.js、WebGL、canvas、SVG、CSS、GSAP、视频），同一个 `t` 永远画出同一个画面，所以在任何机器上渲染都一样，智能体也能逐帧检查，不需要 Remotion、HyperFrames 这类框架。

```js
window.bobby = {
  draw(t) { /* 画出第 t 秒的完整画面 */ },
};
```

**你的改动不会丢。** 你在镜头里亲手改的文字、颜色、位置、大小，BobbyFilm 存在片段的 `overrides` 里，不动页面代码。智能体重写页面以后，你的改动照样生效。完整格式见 [SPEC.md](plugins/film/SPEC.md)。

## 参与贡献

想从源码运行 BobbyFilm 或提交 PR，请先读 [CONTRIBUTING.md](CONTRIBUTING.md)。Bug 提到 [Issues](https://github.com/bobby663698/bobbyfilm/issues)，附上 设置 → 开发者 → 复制报告 里的报告；安全问题按 [SECURITY.md](SECURITY.md) 的说明报告。

