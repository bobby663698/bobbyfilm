<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <strong>繁體中文</strong> · <a href="README.ja.md">日本語</a></p>

<p align="center">
  <img src="docs/site/showreel.svg" alt="BobbyFilm · 在同一條時間軸上，和 AI 一起剪。" width="100%">
</p>

<h2 align="center">在同一條時間軸上，和 AI 一起剪。</h2>

<p align="center">
  <a href="https://github.com/bobby663698/bobbyfilm/releases/latest"><strong>取得桌面版 ↗</strong></a> &nbsp;·&nbsp; <a href="docs/bobbyfilm.webp">觀看操作示範</a> &nbsp;·&nbsp; <a href="https://github.com/bobby663698/bobbyfilm/releases">歷次版本</a> &nbsp;·&nbsp; <a href="https://github.com/bobby663698/bobbyfilm/issues">回報問題</a>
</p>

## 試剪第一支影片

開啟桌面版，匯入素材，在對話中告訴代理你想怎麼剪。

> 保留原音。先放海岸全景，再切到燈塔，最後讓燈光多停留兩秒。

在時間軸上檢查剪接點，調整鏡頭長度、核對字幕，再匯出一份預覽。

**在 R39 試用本機粗剪。** 開啟專案，在聊天區選「执行 → 先出方案」，勾選素材，確認分鏡的起訖時間後再加入時間軸。「成果」可查看紀錄與歷史版本。「我的智能体」提供 5 個部門與 13 項技能。自訂指令會先存為草稿，由你決定是否送出。

[開發指南](CONTRIBUTING.md) · [專案格式](plugins/film/SPEC.md) · [授權條款](LICENSE) · [YouTube](https://www.youtube.com/@bobbyfilm)

## 簡介

BobbyFilm 讓任何程式設計代理都能做影片，再配上編輯器，它做出的一切你都能改。

你和代理即時協作，做的是同一部片子：代理改了什麼，你馬上就能看到；你改了什麼，代理也看得到。大部分由代理完成；你可以指著任何東西請它改，也可以自己動手。

- **代理來做。** 用 Claude Code、Codex、其他程式設計代理，或桌面版內建的代理。它會找素材、音樂和配音，寫好每個鏡頭再剪在一起，你在旁邊看著片子成形。
- **指著說。** 一個片段、某一刻、時間軸上的一段、畫面裡的一塊、一句字幕、畫布上的一張卡片。指給它，說你想怎麼改，代理就知道你說的是哪裡。
- **親手改。** 鏡頭裡的任何元素都能移動、縮放、旋轉，改文字，改顏色、字型、字級等樣式，加動畫，連逐字逐詞的文字動畫也行；時間軸上能剪短、分割、調換順序，改速度、音量和淡入淡出，裁切畫面、調色、去背，改字幕和配音。你的改動寫進同一份檔案，代理會在此基礎上接著做。

## 安裝

**桌面版**  [開啟最新發行版 ↗](https://github.com/bobby663698/bobbyfilm/releases/latest)

展開 **Assets**，依系統選擇安裝檔。64 位元 Windows 請找 `bobbyfilm-Setup-x64.exe`。其他平台以當期發行頁為準。

> 代理、模型與匯出選項取決於安裝版本及設定。傳送素材給外部服務前，請先確認傳送範圍與費用。

**你自己的程式設計代理。** 安裝技能（需要 Node 22.2+ 和 ffmpeg），然後請它做一部片子：

```bash
bobbyfilm skill add bobby663698/bobbyfilm
```

> 幫我的命令列工具做一支 20 秒的發表影片，配上音樂。

## 編輯器

每個編輯器都是處理同一部片子的一種方式，在每一個裡都是你和代理協同工作。BobbyFilm 目前內建四個，更多官方編輯器正在開發中，面向不同的人：一般人一上手就會用，專業的人也有自己的專業工作台。編輯器遵循社群的開放標準，任何人都可以開發自己的編輯器並分享出來。

- **放映**：大螢幕看片。點一個時刻、拖過一段，或在畫面上圈出一塊，代理就知道你指的是什麼。
- **剪輯**：完整的時間軸，放片段、文字、字幕、配音和聲音。鏡頭裡的任何東西都能移動、縮放、改樣式。匯出影片，或把時間軸帶到 Final Cut Pro、Premiere Pro、DaVinci Resolve。
- **畫布**：構思用的白板，筆記、圖片、片段、聲音並排擺開。用你的服務逐一生成，再依序送上時間軸。
- **調色**：用示波器、色輪和曲線替每個片段調色，支援相機 Log 素材和 `.cube` LUT。預覽是什麼樣子，匯出就是什麼樣子。

四個編輯器共用一個素材庫：你自己的素材依資料夾管理，連結而不複製，搬了位置也找得回來；旁邊是 BobbyFilm 免費的音樂、音效、聲音和貼圖。

## 社群

社群是一套開放標準，涵蓋所有能加進 BobbyFilm 的東西，任何人都能為它開發。

- **外掛**為 BobbyFilm 本身加上新的編輯器，以及連接外部服務的連接器。BobbyFilm 內建的編輯器也是外掛，和任何人的做法一樣。
- **技能**教代理做某一類片子的方法。
- **素材**包括音樂、音效、轉場、特效、文字樣式、貼圖和範本。
- **範例**是完整的專案，可以照著學，也可以拿來改。

每一種都是普通資料夾。你可以在社群視窗加入，也可以[製作外掛](plugins/README.md)或[編寫技能](skills/bobbyfilm/SKILL.md)。預設只儲存在本機。連上共享目錄後，就能提交作品供審核。分享前請先看[作品來源與授權](docs/CREATOR_DIRECTORY.md)。

## 原理

一部片子是一個帶有 `bobbyfilm.html` 的資料夾：一條條軌道上的片段，用 CSS 設定樣式。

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

每個鏡頭是一個網頁，只靠一個函式 `draw(t)` 畫出任意一刻，瀏覽器能畫的都能用（three.js、WebGL、canvas、SVG、CSS、GSAP、影片），同一個 `t` 永遠畫出同一個畫面，所以在任何機器上算繪結果都一樣，代理也能逐格檢查，不需要 Remotion、HyperFrames 這類框架。

```js
window.bobby = {
  draw(t) { /* 畫出第 t 秒的完整畫面 */ },
};
```

**你的改動不會遺失。** 你在鏡頭裡親手改的文字、顏色、位置、大小，BobbyFilm 存在片段的 `overrides` 裡，不動網頁程式碼。代理重寫網頁之後，你的改動照樣生效。完整格式見 [SPEC.md](plugins/film/SPEC.md)。

## 參與貢獻

想從原始碼執行 BobbyFilm 或提交 PR，請先讀 [CONTRIBUTING.md](CONTRIBUTING.md)。Bug 請回報到 [Issues](https://github.com/bobby663698/bobbyfilm/issues)，附上 Settings → Developer → Copy report 裡的報告；安全問題請依 [SECURITY.md](SECURITY.md) 的說明回報。

