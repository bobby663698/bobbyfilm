# 打包体积

安装包 555 MB（Setup-x64.exe），解压后 472 MB。构成如下。

## 里面是什么

| 部分 | 大小 | 说明 |
|---|---|---|
| `resources/app.asar` | 22.8 MB（684 个文件） | 应用自己的代码 |
| `resources/app.asar.unpacked` | 449.3 MB（14722 个文件） | 需要以文件形式存在的部分（原生模块、wasm、模型） |
| `resources/runtime` | 约 480 MB（安装后另算） | ffmpeg、Playwright 浏览器、Node |

## unpacked 里最大的

| 大小 | 是什么 | 能不能省 |
|---|---|---|
| 147.9 MB | `node_modules/bobbyfilm`（whisper 模型 53 MB + 23 MB，onnxruntime 副本，模板） | 不能：本地语音识别要用 |
| 143.5 MB | `node_modules/onnxruntime-web`（4 个 wasm 变体：jsep 28 MB、asyncify 27 MB、jspi 17 MB、threaded 14 MB） | **不能**：vision-assets.mjs 要 jsep/asyncify/jspi 三个；剩下的 threaded 可能被非 WebGPU 的机器用到 |
| 29.7 MB | `@mediapipe`（wasm） | 不能：视觉模型要用 |
| 27.5 MB | `@earendil-works`（Electron 打包器相关） | 不能：打包时用 |
| 14.3 MB | `openai` | 不能：智能体要 |
| 11.3 MB | `esbuild` | 不能：打包时用 |
| 11.1 MB | `playwright-core` | 不能：渲染要用 |
| 8.5 MB | `web-streams-polyfill` | 不能：Node 的 web streams |

## 为什么没有瘦身

体积几乎都在**运行时真正要用的东西**上：

- **本地语音识别**（whisper 模型 + onnxruntime）约 170 MB —— 去掉就没法离线转写
- **本地视觉/抠图**（mediapipe + onnxruntime wasm）约 170 MB —— 同上
- **渲染引擎**（Playwright Chromium）—— 打包时带一份（runtime/ms-playwright），运行时的 Electron 自带另一份

能砍的只有十几 MB 的边缘文件，为了这点收益去动运行时依赖，收益和风险不成比例。**结论：保持现状。**

## 如果真要瘦

按收益排序，都需要先验证功能不坏：

1. `onnxruntime-web/dist/ort-wasm-simd-threaded.*`（约 14 MB）—— 需要确认非 WebGPU 机器不会加载它
2. 打包时的 `playwright-core`（约 11 MB）—— 只有打包时用，运行时用 `runtime/ms-playwright`
3. `@earendil-works` / `esbuild`（约 39 MB）—— 只有打包时用，可以在打包后从产物里删掉，但会让"从产物重新打包"不可行

每一条都要先在目标机器上验证本地语音、抠图、渲染都正常，再改 `apps/desktop/scripts/release.mjs` 的 `asarUnpack` 规则。
