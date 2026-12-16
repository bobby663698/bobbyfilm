<p align="center">
  <img src="docs/logo-light.svg#gh-light-mode-only" alt="BobbyFilm" height="48">
  <img src="docs/logo-dark.svg#gh-dark-mode-only" alt="BobbyFilm" height="48">
</p>
<p align="center">オープンソースの AI 動画エージェント。</p>
<p align="center">
  <a href="README.md">English</a> |
  <a href="README.zh-CN.md">简体中文</a> |
  <a href="README.zh-TW.md">繁體中文</a> |
  <a href="README.ja.md">日本語</a>
</p>

<p align="center">
  <a href="https://github.com/bobby663698/bobbyfilm"><img alt="Visit our website" src="docs/buttons/website.svg" /></a>
</p>

[![BobbyFilm：エージェントが動画を作るのを見守り、そのあと自分の手で直す](docs/bobbyfilm.webp)](https://github.com/bobby663698/bobbyfilm)

---

### 概要

BobbyFilm は、どんなコーディングエージェントも動画エージェントに変えます。エージェントが作ったものは、エディターで何でも直せます。

あなたとエージェントは、同じ動画をリアルタイムで一緒に作ります。エージェントが変えたものはその場であなたに見え、あなたが変えたものはエージェントにも見えます。作業の大半はエージェントが担い、あなたは何でも指し示して変更を頼むか、自分で直すだけです。

- **動画はエージェントが作る。** Claude Code、Codex、その他のコーディングエージェント、またはデスクトップ版に内蔵のエージェントを使えます。素材や音楽、声を探し、ショットを一つずつ書いてつなぎ合わせていく様子を、そのまま見ていられます。
- **何でも指し示す。** クリップ、ある瞬間、タイムラインの一区間、画面の一点、字幕の一行、キャンバス上のカード。指して望みを伝えれば、エージェントはどこのことかを正確に理解します。
- **手で直す。** ショットの中のどの要素も、移動・拡大縮小・回転でき、テキストの打ち直し、色・フォント・サイズの変更、アニメーションの追加も、単語単位までできます。タイムラインでは、クリップのトリミング・分割・並べ替え、速度・音量・フェードの調整、クロップ、カラーグレーディング、背景の切り抜き、字幕とナレーションの編集ができます。あなたの編集は同じファイルに保存され、エージェントはその上に作業を重ねます。

### インストール

**デスクトップ版。** [macOS 版または Windows 版をダウンロード](https://github.com/bobby663698/bobbyfilm/releases/latest)。必要なものは内蔵エージェントまですべて同梱。Claude Code や Codex をすでに使っているなら、そのまま組み合わせて使えます。

**手持ちのコーディングエージェント。** スキルを追加して（Node 22.2+ と ffmpeg が必要）、動画を頼みましょう。

```bash
npx skills add bobbyfilm/bobbyfilm
```

> 私の CLI のローンチ動画を、音楽付きで 20 秒で作って。

### エディター

どのエディターも同じ動画に取り組むための別々の方法で、どのエディターでもあなたとエージェントが一緒に作業します。BobbyFilm には 4 つのエディターが付属し、さまざまな人に向けた公式エディターをさらに開発中です。誰でもすぐ使えるシンプルなものから、望む人のためのプロ向けワークベンチまで。エディターはコミュニティのオープン標準に沿っているので、誰でも作って共有できます。

- **試写**：動画を大きく表示して観ます。ある瞬間をクリックする、一区間をドラッグする、画面の一部を丸で囲む。それだけで、何を指しているのかエージェントに伝わります。
- **編集**：クリップ、テキスト、字幕、ナレーション、サウンドを扱う本格的なタイムライン。ショットの中の何でも移動・拡大縮小・スタイル変更できます。動画として書き出すことも、タイムラインを Final Cut Pro、Premiere Pro、DaVinci Resolve に持っていくこともできます。
- **キャンバス**：メモ、画像、クリップ、声を並べて構想を練るボード。接続したサービスでそれぞれを生成し、順番どおりにタイムラインへ送れます。
- **カラー**：スコープ、カラーホイール、カーブで全クリップをグレーディング。カメラのログ素材にも、`.cube` LUT にも対応します。プレビューしたとおりに書き出されます。

4 つのエディターは 1 つのライブラリを共有します。自分の素材はフォルダで整理され、コピーではなくリンクで扱うので、移動しても見つけ直せます。その隣には、BobbyFilm の無料の音楽、効果音、声、ステッカーが並びます。

### コミュニティ

コミュニティは、BobbyFilm に追加できるあらゆるもののためのオープン標準で、誰でも作って参加できます。

- **プラグイン**は、新しいエディターや外部サービスとのコネクタで BobbyFilm 自体を拡張します。BobbyFilm 自身のエディターもプラグインで、ほかの誰のものとも同じ方法で作られています。
- **スキル**は、ある種類の動画の作り方をエージェントに教えます。
- **アセット**は、音楽、効果音、トランジション、エフェクト、テキストスタイル、ステッカー、テンプレートです。
- **サンプル**は、学んだりリミックスしたりできる完成済みのプロジェクトです。

どれもただのフォルダです。BobbyFilm のコミュニティウィンドウから追加するか、自分で作りましょう。[プラグインを作る](plugins/README.md)、[スキルを書く](https://github.com/bobby663698/bobbyfilm/releases/latestdocs/community/skills/)、[アセットを共有する](https://github.com/bobby663698/bobbyfilm/releases/latestdocs/community/)、または完成した動画をサンプルとして共有し、[BobbyFilm コミュニティ](https://github.com/bobby663698/bobbyfilm/) に登録します。

### 仕組み

動画は `bobbyfilm.html` を含むフォルダです。中身はクリップを並べたトラックで、CSS でスタイルを付けます。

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

各ショットは、ただ 1 つの関数 `draw(t)` で任意の瞬間を描く Web ページで、ブラウザが描けるものなら何でも（three.js、WebGL、canvas、SVG、CSS、GSAP、動画）使え、同じ `t` なら常に同じ絵を描くので、どのマシンでも同じようにレンダリングされ、エージェントは全フレームを確認でき、Remotion や HyperFrames のようなフレームワークも要りません。

```js
window.bobby = {
  draw(t) { /* t 秒時点の完全な画面を描く */ },
};
```

**あなたの変更は消えません。** テキスト、色、位置、サイズなど、ショットの中を手で変更すると、BobbyFilm はそれをページのコードではなくクリップの `overrides` に保存します。エージェントがページを書き直しても、あなたの変更はそのまま適用されます。形式の全容は [SPEC.md](plugins/film/SPEC.md) にあります。

### コントリビュート

ソースから BobbyFilm を動かしたり、プルリクエストを送ったりするには、[CONTRIBUTING.md](CONTRIBUTING.md) を読んでください。バグは「設定 → 開発者 → レポートをコピー」で得られるレポートを添えて [Issues](https://github.com/bobbyfilm/bobbyfilm/issues) へ、セキュリティの問題は [SECURITY.md](SECURITY.md) の手順で報告してください。

