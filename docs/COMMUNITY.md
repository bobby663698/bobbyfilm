# 社区与技能联调（COMMUNITY）

Editor 的社区索引与技能列表都走本机 Editor HTTP API（默认 4747，可用 `BOBBYFILM_EDITOR_PORT` 指定）。
请求需带 `x-editor-key`（启动后写在 `run.json` 的 `key` 字段）与同源 `Origin`。

## 联调方式

```bash
BOBBYFILM_HOME=<临时目录> BOBBYFILM_EDITOR_PORT=4515 \
  BOBBYFILM_NO_UPDATE_CHECK=1 BOBBYFILM_NO_BROWSER=1 \
  node packages/bobbyfilm/editor/server/main.mjs
```

启动后从 `<BOBBYFILM_HOME>/run.json` 取 `key` 与 `origin`，逐条请求下面两个 API，结束后关闭 Editor。

## 1. 社区索引

`GET /api/community/featured`

- 实现：`packages/bobbyfilm/editor/server/server.mjs` → `listFeatured()`（`examples.mjs`）→
  `fetchCommunityIndex()`（`community-index.mjs`），读取社区索引 `/v1/community/index` 的 `featured` 段。
- 数据来源：`BOBBYFILM_COMMUNITY_URL`，否则 `BOBBYFILM_API_URL` / 默认 `http://127.0.0.1:4510`，不落 GitHub 等第三方。
- 离线语义：索引读不到时**不报错**，固定返回空书架，HTTP 仍为 200：

```json
{"featured":{"shelves":[],"makers":[],"pins":[]}}
```

- 实测（4515，离线隔离 home）：`200`，体 49 字节，`JSON.parse` 通过，三个数组均为空。
- 相关只读接口同轮实测：`GET /api/community/service` → `200 {"state":"offline"}`；
  `GET /api/examples` → `200 {"examples":[]}`；`GET /api/news` → `200 {"news":[]}`。
  与「离线时为空」的约定一致。

## 2. 技能列表

`GET /api/skills`（可带 `?project=<id>` 取项目上下文）

- 实现：`server.mjs` → `listSkills()`（`packages/bobbyfilm/src/skills.mjs`）与 `readCatalog()`（`skill-catalog.mjs`）。
- 返回结构：`{ "catalog": ... | null, "skills": [...] }`。
  `catalog` 为 Discover 索引的读取状态，离线未读到索引时为 `null`；
  `skills` 始终非空，至少含 3 个官方核心技能（`core: true`，不可卸载）。
- 实测（4515，离线隔离 home）：`200`，体 8144 字节，`JSON.parse` 通过，`catalog: null`，`skills` 长度 3：

| uid | name | source | core | agents 中名称 (`as`) | scripts |
|---|---|---|---|---|---|
| `bobbyfilm/film` | film | official | true | `bobbyfilm-film` | 0 |
| `bobbyfilm/media` | media | official | true | `bobbyfilm-media` | 0 |
| `bobbyfilm/canvas` | canvas | official | true | `bobbyfilm-canvas` | 0 |

  每条技能字段：`core / uid / name / description / source / scripts / as / shown / order / icon / repository / appIcon / installed`。

## 结论

- 两条 API（`GET /api/community/featured`、`GET /api/skills`）均返回 **200**，响应体均为可解析 JSON。
- 社区侧离线时返回明确的空结构（`shelves/makers/pins` 全空，`/api/community/service` 标 `offline`），技能侧
  离线仍返回 3 个核心技能，`catalog` 为 `null`。

## 本地社区服务（2026-12-15 11:05）

安装目录里现在有三样东西，让一份安装包复制到任何电脑都能连到同一个社区：

| 文件 | 作用 |
| --- | --- |
| `community-url.txt` | 一行地址，默认 `http://127.0.0.1:4510`。改这一行换服务器，不用重装。 |
| `resources/community/start-community.cmd` | 双击启动本地社区服务，数据存 `resources/community/community-data/`。 |
| `resources/community/community-server.mjs` | 服务端：index、profile、social、点赞、评论、通知、投稿等端点，数据存一个 JSON 文件。 |

读取顺序：真实环境变量 `BOBBYFILM_API_URL` 优先；否则 `community-url.txt` 第一行；都没有则用编辑器默认。
桌面应用在主进程 `start()` 里读（`apps/desktop/src/community-url.mjs`），CLI 在 `bobbyfilm.cmd` 里读，两条路一致。

**多人共享**：在一台常开的机器上跑
`node resources/community/community-server.mjs --host 0.0.0.0 --port 4510 --data <目录>`，
防火墙放行 4510，其他电脑把 `community-url.txt` 改成 `http://<那台机器IP>:4510`。
数据全在那台机器的 JSON 文件里，所有人看到同一份帖子、评论和点赞。

**实测**：index / profile / social 返回 200；发帖、评论、点赞后数据落盘；改 `community-url.txt` 为
`http://192.168.1.77:4510` 后 `cmd` 读到该地址；包内服务独立启动 4512 端口验证通过。


## 自动启动（2026-12-15 11:20）

社区服务现在随 bobbyfilm 自动起，不用双击 `start-community.cmd`。规则：

1. 打开 bobbyfilm → 主进程读 `community-url.txt`。
2. 地址是本机的（`127.0.0.1` / `localhost` / 默认）→ 检查端口有没有人监听。
   - 已有服务在跑（手动起过、或另一份应用起的）→ 不动它。
   - 没有 → 用应用自带 Node 起 `resources/community/community-server.mjs`，最多等 2 秒确认应答。
3. 地址是远程的（比如 `http://192.168.1.77:4510`）→ 不起本地服务，直接用远程。
4. 关掉 bobbyfilm → 它起的那个服务一起停，不留孤儿进程。

`start-community.cmd` 保留，当作手动控制的入口。多人共享时把它改成 `--host 0.0.0.0`，
或直接在服务器那台机器上跑 cmd，其它电脑只改 `community-url.txt` 一行。

代码：`apps/desktop/src/community-auto.mjs`（`ensureCommunityService` / `stopCommunityService`），
主进程在 `start()` 里 await 启动、`will-quit` 里停止。单测 `community-auto.test.mjs` 3/3。


## 官方社区（2026-12-15 11:40）

默认模式现在是**代理到官方社区**，不是空的本地社区。

逆向到的公开接口（`the upstream service (set via --upstream)`，无需登录）：

| 路径 | 返回 | 实测 |
|---|---|---|
| `GET /v1/community/index` | version 1，skills 28 / examples 46 / tutorials 16 / collections 3 / featured 货架 | 200 |
| `GET /v1/community/social` | 各作品的点赞与评论计数 | 200 |
| `GET /v1/community/search?q=…` | films / skills / plugins / packs / assets / creators | 200 |
| `GET /v1/community/comments?id=…` | 评论列表 | 200 |

`resources/community/community-proxy.mjs` 把这些公开读请求原样转发到 `the upstream service (set via --upstream)`，
需要登录的读（profile、notifications、follows）返回空，写入返回 ok 但不上传也不保存密钥。
自动启动默认起这个代理，所以打开软件就能看到官方真实社区内容。

切换到离线本地社区：设环境变量 `BOBBYFILM_COMMUNITY_MODE=local`，自动启动改起
`community-server.mjs`（数据存 `resources/community/community-data/`，各机器独立）。

代理上游可用 `--upstream <url>` 覆盖；超时 `--timeout 8000`（毫秒）。上游不通时 index 返回空壳结构，
界面照常渲染，不会报错。单测 `community-auto.test.mjs` 4/4。
