# asar 的完整性

改一个装好的应用里的文件（app.asar），机器上会怎样。

## 机制

Electron 34 起可以开启 `EnableEmbeddedAsarIntegrityValidation` 这个 fuse（本项目开了）。开启后：

1. **asar 的 header 里，每个文件都带自己的哈希**：
   ```json
   "src/main.mjs": {
     "size": 128103,
     "offset": "23652672",
     "integrity": {
       "algorithm": "SHA256",
       "hash": "da744891…",
       "blockSize": 4194304,
       "blocks": ["da744891…"]
     }
   }
   ```
   `hash` 是**文件内容的 SHA-256**；`blocks` 是文件按 `blockSize` 分块后的哈希（比 blockSize 小的文件只有一块）。

2. **exe（Windows 程序本体）里也存了一份 asar header 的哈希**（PE 资源的 `Integrity` / `ELECTRONASAR`）：
   ```json
   [{"file":"resources\\app.asar","alg":"SHA256","value":"1fd9dc03…"}]
   ```

启动时 Electron 两边都查：文件内容对不上 header 里记的哈希，就是
`ASAR Integrity Violation: got a hash mismatch`，程序直接退出。

## 所以改文件要改两处

- **改了文件本身**（新内容）
- **改了 header 里它的 `integrity`**（新哈希）
- **改了 header 本身**（因为 header 的哈希变了）
- **改了 exe 里 header 的哈希**（PE 资源）

少任何一步，程序都不启动。

## 怎么做（scripts/patch-asar.py + scripts/write-integrity.mjs）

```bash
# 换掉 asar 里的几个文件，并把它们的哈希改对
python scripts/patch-asar.py "F:/新建文件夹/bobbyfilm/resources/app.asar" \
  "src/main.mjs=D:/bobbyfilm/apps/desktop/src/main.mjs"

# header 变了，程序里的哈希也要跟着变
node scripts/write-integrity.mjs "F:/新建文件夹/bobbyfilm"
```

`patch-asar.py` 做的：
- 读出 header，把 asar 里的文件按 offset 取出来（**asar 里的文件不在磁盘上**，只有 unpacked 的在 `app.asar.unpacked` 里）
- 换掉要改的文件，unpacked 的直接写进 `app.asar.unpacked`
- **重算每个改动过的文件的 `integrity`**（asar 内的和 unpacked 的都算）
- 重排 offset，重写 header 和数据

`write-integrity.mjs` 做的：
- 用 `@electron/asar` 的 `getRawHeader()` 读出 header 的**字符串**（这是 Electron 算的那个哈希对象）
- SHA-256 它
- 用 electron-builder 的 `addWinAsarIntegrity()` 写进 exe 的 PE 资源（它知道正确的资源写法）

## 几个容易踩的

- **asar 的文件头不是普通 JSON 布局**：前 16 字节是四个长度（pickle 宽度、header 大小、header pickle 大小、JSON 长度），JSON 从第 16 字节开始，末尾 padding 到 4 的倍数，数据在 header 之后。
- **header 的 JSON 长度字段是不含 padding 的**，而"header 大小"是含的——差 4 字节，写错 Electron 就说 "Failed to parse header size"。
- **文件在 asar 里还是在 unpacked 里，看 header 条目有没有 `unpacked: true`**，不是看它在磁盘上有没有。
- **`@electron/asar` 的 `createPackage` 会重排文件**（把不在 stage 里的丢掉），要保持原结构就用 `patch-asar.py` 那样手工改字节。
- **hash 是文件内容的，不是 header 的**——header 的哈希是另一份，存进 exe。

## 什么时候用

- 改了 `src/**` 里的东西（asar 内）：改文件 + 改 header + 改 exe
- 改了 `packages/bobbyfilm/**`：看它在 asar 内还是 unpacked（`node_modules/bobbyfilm` 多半是 unpacked），unpacked 的只改文件 + 改 header 里那一条
- 改了前端：`editor/ui/dist` 是 unpacked 的，改文件 + 改 header 里那一条
- **改了 `app.asar` 的结构（加文件、删文件）**：prepackaged 重打（`scripts/repack_nsis.mjs` 的做法）比手工改安全
