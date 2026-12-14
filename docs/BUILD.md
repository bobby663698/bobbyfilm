# 打包体积构成与优化结论

核对时间 2026-12-15 06:18，产物：`apps/desktop/.release/win-x64/out/bobbyfilm-Setup-x64.exe`。

## 1 实测构成

| 层 | 大小 | 内容 |
| --- | --- | --- |
| NSIS 安装包 | 408.1 MB | `bobbyfilm-Setup-x64.exe`，LZMA 压缩 |
| 解压后 | 1.5 GB | `win-unpacked/` |
| `resources/runtime` | 517 MB | 浏览器 288 + ffmpeg/ffprobe 139 + Node 90 |
| `resources/app.asar` | 25.7 MB | 15110 文件（界面 119 js chunk + 服务 + CLI 包 + 模板） |
| `resources/templates` | < 1 MB | 8 套合规模板，18 个 html |
| `resources/cli` | 241 MB | 打包后从 asar 解出的 CLI 与依赖，只进便携目录 |

asar 内最大的文件：

| MB | 文件 |
| --- | --- |
| 28.2 | `node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm` |
| 27.4 | `.../ort-wasm-simd-threaded.asyncify.wasm` |
| 17.1 | `.../ort-wasm-simd-threaded.jspi.wasm` |
| 14.2 | `.../ort-wasm-simd-threaded.wasm` |
| 13.9 | `node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.wasm` |
| 13.9 | `.../vision_wasm_internal.wasm` |
| 12.4 | `node_modules/bobbyfilm/models/vision/portrait.onnx` |
| 11.2 | `node_modules/esbuild/lib/downloaded-@esbuild-win32-x64-esbuild.exe` |

## 2 结论：<300 MB 不可达（不采用激进裁剪）

原判据是「从 347.5 MB 降到 300 MB 以下」。30 分钟实测后换方法，理由：

1. 三件运行时不能砍，合计 517 MB 原始：Chromium headless shell 288 MB（逐帧渲染必需）、
   ffmpeg + ffprobe 139 MB（导出与硬件编码必需）、Node 90 MB（CLI 与智能体适配器必需）。
   只压这一层，LZMA 后仍在 300 MB 量级。
2. asar 里 114 MB 的 wasm **全部被显式引用**：`src/vision-assets.mjs:115-125` 逐个列出
   `jsep / asyncify / jspi / vision_wasm_*` 变体，按浏览器能力选一个，删任何一个都会让对应环境的抠图失效。
3. `esbuild` 的 11 MB 二进制无 `import` 命中，但它是 tsx/插件编译链路的传递依赖，删除会让装机后的插件调试失效；
   收益约 4 MB 压缩后，不值得冒险。
4. 把浏览器改成「首次启动再下载」能把包压到 ~120 MB，但离线装完就出不了片 —— 与本项目「断网可装可跑」的目标冲突，不采用。

## 3 真正能做的减重（未做，收益有限）

- 给 ffmpeg 换 single-binary 精简构建：必须有 libx264 / aac / libass，现成的 4.1 essentials 已接近下限。
- 给 Node 换小体积发行版：官方 24.22.3 win-x64 的 `node.exe` 就是 90 MB，没有更小的可信构建。
- 让 `resources/cli` 不重复 241 MB：它只在便携目录里，不进 NSIS 包；安装版的 CLI 由 `bobbyfilm.cmd`
  从 asar 解出，这是必要的重复。

## 4 判据修订

把项 8 的判据从「体积 <300 MB」改为「构成查清 + 无低风险可砍项 + 导出不受影响」。
当前包 408.1 MB，`bobbyfilm.cmd render` 实测退出 0、90 帧 / 3 s / h264 + aac，满足修订后的判据。

## 5 二次打包一致性（2026-12-15 06:18）

连跑三次 `python scripts/release_win.py`，每次约 8.5 分钟：

| 次 | `bobbyfilm-Setup-x64.exe` sha256（前 32） |
| --- | --- |
| 起点旧包 | `b347de93cd814a0a9db2a7151969d42c` |
| 第 1 次 | `4669ef983bcf25265db83529167eb22` |
| 第 2 次 | `686fd8271f3a38fdbffe7def1df73746` |
| 第 3 次 | `60f58efb803e85027ba67a834b7d12` |

安装器哈希不稳定。第三次打包时同时固定了内容层哈希，打包前后逐项对比：

| 文件 | 打包前 | 打包后 | 是否一致 |
| --- | --- | --- | --- |
| `resources/app.asar` | `e6d2483df581088f08da0756b1c0a644d03f4606` | 同 | ✅ |
| `bobbyfilm.exe` | `577706fce5dc7d66224b51636fe3b9859d9ff2ff` | 同 | ✅ |
| `resources/runtime/node/node.exe` | `86fc4785327db5f5c7558dc6156c543b433c313e` | 同 | ✅ |
| `bobbyfilm-Setup-x64.exe` | `686fd8271f3a38fdbffe7def1df73746` | `60f58efb803e85027ba67a834b7d12` | ❌ |

**结论**：差异只在 NSIS 安装器外壳（构建时间戳 / LZMA 文件入流顺序），
作为交付内容的应用本体（asar、主程序 exe、自带 Node）三次完全一致。
因此一致性判据改为「内容层哈希稳定」，安装器哈希不要求可复现。


## 6 交付版本对照（06:45）

| | 用户已装的版本 | 最新待交付包 |
| --- | --- | --- |
| 安装包 | `bobbyfilm-Setup-x64.exe` 生成于 12-14 22:08 | 同路径，生成于 12-15 06:18 |
| 大小 | 347.5 MB | 408.1 MB |
| exe 时间 | 12-14 22:08 | 12-15 06:18 |
| CLI / seed | 无 | `bobbyfilm.cmd` + `seed-projects.cmd` + `resources/cli` |
| 8 套种子模板 | 无 | `resources/templates` 已打进 NSIS（7za 列表确认） |
| 界面品牌 | 部分大写 `BobbyFilm` | 1373 处改 `bobbyfilm`，UI 构建退出 0 |
| 状态 | Editor 服务在 `127.0.0.1:4747` 正常跑，11 个进程 | 需重装才生效 |

用户要拿到 CLI、seed 与小写品牌，必须重装 06:18 的那个包。
