# 03 · OpenFilm 0.6.0 连接器逐项核对（145 项）

口径：OpenFilm 0.5.8 → 0.6.0 共新增 114 个 MCP 连接器（113 个 streamable-http + 1 个 stdio `jianying`），旧项 31 个无移除，合计 145 个；不以插件文件夹数或目录总量代替。3 个旧项服务地址已同步到 0.6.0：atlassian `/v2/mcp`、zapier `/api/v1/connect`、figma 本机 `127.0.0.1:3845/mcp` 并保留云端 `figma-cloud`。

验证方式：`packages/bobbyfilm/src/connector-list.mjs` 的 `listConnectors()` 实际返回 145 项；`packages/bobbyfilm/src/plugins.test.mjs` 按 31+114 清单逐项断言发现、类型与分类；`plugins.test.mjs` 与 `apps/desktop/src/connectors.test.mjs` 覆盖 OAuth、密钥、取消、非法跳转与刷新失败。

授权与失败处理统一走 `apps/desktop/src/connectors.mjs` 与 `packages/bobbyfilm/src/connector-cli.mjs`：
1. 未连接/缺账号：说明所需凭据（`user_config` 密钥或 OAuth 服务页），不代切服务；连接前不发起真实调用。
2. 授权失效：401/403 标 `expired`，提示重新连接或重填密钥；刷新令牌被拒写回 `expired` 并告知。
3. 超时：`listTools` 20 秒超时，CLI 请求 `AbortSignal.timeout`，结束等待、保留上下文并允许重试；签名窗口超时报 `cancelled`。
4. 工具失败：透传服务端真实错误与目标，不把模拟响应或本地回执算作成功；写入/付费动作需本人确认。
5. 本机程序（stdio）：仅在对应本机应用可用时运行，未安装或退出时提示启动本机应用。

**真实调用状态**：本机未登录任何第三方服务账号，全部 145 项的「真实调用」均标为「缺账号未测」，无一项以模拟返回冒充成功；仅完成「已注册可发现 + 授权入口与失败路径源码核对」。

| # | 插件 ID | 上游 0.6.0 | 类型 / 地址 | 发现 | 授权方式 | 真实调用 | 失败处理 | 状态 |
|---:|---|---|---|---|---|---|---|---|
| 1 | adobe（Adobe） | streamable-http → streamable-http | streamable-http · https://adobe-creativity.adobe.io/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 2 | aigei（爱给网） | 无同名插件 → streamable-http | streamable-http · https://www.aigei.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 3 | airtable（Airtable） | streamable-http → streamable-http | streamable-http · https://mcp.airtable.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 4 | atlassian（Atlassian） | streamable-http → streamable-http | streamable-http · https://mcp.atlassian.com/v2/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项地址已同步 |
| 5 | basecamp（Basecamp） | 无同名插件 → streamable-http | streamable-http · https://mcp.basecamp.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 6 | beautiful-ai（Beautiful.ai） | 无同名插件 → streamable-http | streamable-http · https://agent-mcp-696419881849.us-central1.run.app/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 7 | beehiiv（beehiiv） | streamable-http → streamable-http | streamable-http · https://mcp.beehiiv.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 8 | bitly（Bitly） | 无同名插件 → streamable-http | streamable-http · https://api-ssl.bitly.com/v4/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 9 | blender（Blender） | stdio → stdio | stdio · uvx | 是（listConnectors） | 本机应用授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 10 | boords（Boords） | 无同名插件 → streamable-http | streamable-http · https://app.boords.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 11 | brandfetch（Brandfetch） | 无同名插件 → streamable-http | streamable-http · https://mcp.brandfetch.io/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 12 | brevo（Brevo） | 无同名插件 → streamable-http | streamable-http · https://mcp.brevo.com/v1/brevo/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 13 | brightcove（Brightcove） | 无同名插件 → streamable-http | streamable-http · https://mcp.brightcove.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 14 | brightdeck（Brightdeck） | 无同名插件 → streamable-http | streamable-http · https://api.brightdeck.ai/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 15 | buffer（Buffer） | streamable-http → streamable-http | streamable-http · https://mcp.buffer.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 16 | bundle-social（bundle.social） | 无同名插件 → streamable-http | streamable-http · https://mcp.bundle.social | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 17 | canva（Canva） | streamable-http → streamable-http | streamable-http · https://mcp.canva.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 18 | canva-cn（可画） | 无同名插件 → streamable-http | streamable-http · https://mcp.canva.cn/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 19 | cardboard（Cardboard） | 无同名插件 → streamable-http | streamable-http · https://mcp.cardboard.ai/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 20 | circleback（Circleback） | 无同名插件 → streamable-http | streamable-http · https://circleback.ai/api/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 21 | cleanvoice（Cleanvoice） | 无同名插件 → streamable-http | streamable-http · https://api.cleanvoice.ai/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 22 | clickup（ClickUp） | streamable-http → streamable-http | streamable-http · https://mcp.clickup.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 23 | cloudinary（Cloudinary） | streamable-http → streamable-http | streamable-http · https://asset-management.mcp.cloudinary.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 24 | composio（Composio） | 无同名插件 → streamable-http | streamable-http · https://connect.composio.dev/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 25 | coverr（Coverr） | 无同名插件 → streamable-http | streamable-http · https://mcp.coverr.co/mcp | 是（listConnectors） | 粘贴密钥（user_config） | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 26 | craft（Craft） | 无同名插件 → streamable-http | streamable-http · https://mcp.craft.do/my/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 27 | davinci-resolve（DaVinci Resolve） | stdio → stdio | stdio · ${APP} | 是（listConnectors） | 本机应用授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 28 | deepl（DeepL） | 无同名插件 → streamable-http | streamable-http · https://mcp.deepl.com/v1/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 29 | depositphotos（Depositphotos） | 无同名插件 → streamable-http | streamable-http · https://search.mcp.depositphotos.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 30 | descript（Descript） | 无同名插件 → streamable-http | streamable-http · https://api.descript.com/v2/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 31 | dreamina（Dreamina） | 无同名插件 → streamable-http | streamable-http · https://www.dreamina.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 32 | dropbox（Dropbox） | streamable-http → streamable-http | streamable-http · https://mcp.dropbox.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 33 | eddie-ai（Eddie AI） | 无同名插件 → streamable-http | streamable-http · https://mcp.heyeddie.ai/api/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 34 | egnyte（Egnyte） | streamable-http → streamable-http | streamable-http · https://mcp-server.egnyte.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 35 | epidemic-sound（Epidemic Sound） | streamable-http → streamable-http | streamable-http · https://www.epidemicsound.com/a/mcp-service/mcp | 是（listConnectors） | 粘贴密钥（user_config） | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 36 | eraser（Eraser） | 无同名插件 → streamable-http | streamable-http · https://app.eraser.io/api/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 37 | evernote（Evernote） | 无同名插件 → streamable-http | streamable-http · https://mcp.evernote.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 38 | excalidraw（Excalidraw+） | 无同名插件 → streamable-http | streamable-http · https://api.excalidraw.com/api/v1/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 39 | fastmail（Fastmail） | 无同名插件 → streamable-http | streamable-http · https://api.fastmail.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 40 | fathom（Fathom） | 无同名插件 → streamable-http | streamable-http · https://api.fathom.ai/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 41 | feishu（飞书） | 无同名插件 → streamable-http | streamable-http · https://mcp.feishu.cn/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 42 | fellow（Fellow） | 无同名插件 → streamable-http | streamable-http · https://fellow.app/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 43 | fibery（Fibery） | 无同名插件 → streamable-http | streamable-http · https://mcp.fibery.io/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 44 | figma（Figma） | streamable-http → streamable-http | streamable-http · http://127.0.0.1:3845/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项地址已同步（保留云端） |
| 45 | files-com（Files.com） | 无同名插件 → streamable-http | streamable-http · https://app.files.com/api/ai/mcp/v1 | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 46 | filestage（Filestage） | 无同名插件 → streamable-http | streamable-http · https://api.filestage.io/integrations/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 47 | fireflies（Fireflies） | streamable-http → streamable-http | streamable-http · https://api.fireflies.ai/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 48 | flomo（flomo 浮墨笔记） | 无同名插件 → streamable-http | streamable-http · https://flomoapp.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 49 | flourish（Flourish） | 无同名插件 → streamable-http | streamable-http · https://app.flourish.studio/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 50 | flowus（FlowUs 息流） | 无同名插件 → streamable-http | streamable-http · https://mcp.flowus.cn/message | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 51 | frameio（Frame.io） | streamable-http → streamable-http | streamable-http · https://mcp.frame.io/v1/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 52 | framer（Framer） | 无同名插件 → streamable-http | streamable-http · https://mcp.framer.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 53 | frontify（Frontify） | 无同名插件 → streamable-http | streamable-http · https://mcp.frontify-integrations.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 54 | gamma（Gamma） | streamable-http → streamable-http | streamable-http · https://mcp.gamma.app/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 55 | gaoding（稿定） | 无同名插件 → streamable-http | streamable-http · https://www.gaoding.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 56 | github（GitHub） | streamable-http → streamable-http | streamable-http · https://api.githubcopilot.com/mcp/ | 是（listConnectors） | 粘贴密钥（user_config） | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 57 | grain（Grain） | 无同名插件 → streamable-http | streamable-http · https://api.grain.com/_/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 58 | granola（Granola） | streamable-http → streamable-http | streamable-http · https://mcp.granola.ai/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 59 | happyscribe（HappyScribe） | 无同名插件 → streamable-http | streamable-http · https://www.happyscribe.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 60 | heygen（HeyGen） | 无同名插件 → streamable-http | streamable-http · https://mcp.heygen.com/mcp/v1/ | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 61 | huaban（花瓣） | 无同名插件 → streamable-http | streamable-http · https://mcp.huaban.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 62 | hugging-face（Hugging Face） | 无同名插件 → streamable-http | streamable-http · https://huggingface.co/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 63 | icons8（Icons8） | 无同名插件 → streamable-http | streamable-http · https://mcp.icons8.com/mcp/ | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 64 | invideo（invideo） | 无同名插件 → streamable-http | streamable-http · https://mcp.invideo.io/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 65 | jianying（剪映） | 无同名插件 → stdio | stdio · npx | 是（listConnectors） | 本机应用授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 66 | jimeng（即梦） | 无同名插件 → streamable-http | streamable-http · https://jimeng.jianying.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 67 | jotform（Jotform） | 无同名插件 → streamable-http | streamable-http · https://mcp.jotform.com | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 68 | kajabi（Kajabi） | 无同名插件 → streamable-http | streamable-http · https://mcp.kajabi.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 69 | kapwing（Kapwing） | 无同名插件 → streamable-http | streamable-http · https://www.kapwing.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 70 | keling（可灵） | 无同名插件 → streamable-http | streamable-http · https://klingai.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 71 | kit（Kit） | 无同名插件 → streamable-http | streamable-http · https://app.kit.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 72 | klaviyo（Klaviyo） | 无同名插件 → streamable-http | streamable-http · https://mcp.klaviyo.com/mcp?core-tools-only=true | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 73 | kling（Kling AI） | 无同名插件 → streamable-http | streamable-http · https://kling.ai/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 74 | krisp（Krisp） | 无同名插件 → streamable-http | streamable-http · https://mcp.krisp.ai/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 75 | lark（Lark） | 无同名插件 → streamable-http | streamable-http · https://mcp.larksuite.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 76 | linear（Linear） | streamable-http → streamable-http | streamable-http · https://mcp.linear.app/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 77 | livestorm（Livestorm） | 无同名插件 → streamable-http | streamable-http · https://mcp.livestorm.co/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 78 | lottiefiles（LottieFiles） | 无同名插件 → streamable-http | streamable-http · https://creator.mcp.lottiefiles.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 79 | loudly（Loudly） | 无同名插件 → streamable-http | streamable-http · https://mcp.loudly.com/ | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 80 | lucid（Lucid） | 无同名插件 → streamable-http | streamable-http · https://mcp.lucid.app/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 81 | magnific（Magnific） | 无同名插件 → streamable-http | streamable-http · https://mcp.magnific.com | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 82 | mailchimp（Mailchimp） | 无同名插件 → streamable-http | streamable-http · https://mcp.mailchimp.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 83 | mailerlite（MailerLite） | 无同名插件 → streamable-http | streamable-http · https://mcp.mailerlite.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 84 | make（Make） | streamable-http → streamable-http | streamable-http · https://mcp.make.com | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 85 | mapbox（Mapbox） | 无同名插件 → streamable-http | streamable-http · https://mcp.mapbox.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 86 | mastergo（莫高设计 MasterGo） | 无同名插件 → streamable-http | streamable-http · https://mastergo.com/mcp/xf/sse | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 87 | mermaid（Mermaid） | 无同名插件 → streamable-http | streamable-http · https://mcp.mermaid.ai/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 88 | metricool（Metricool） | 无同名插件 → streamable-http | streamable-http · https://ai.metricool.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 89 | miro（Miro） | streamable-http → streamable-http | streamable-http · https://mcp.miro.com/ | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 90 | moda（Moda） | 无同名插件 → streamable-http | streamable-http · https://agents.moda.app/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 91 | monday（monday.com） | streamable-http → streamable-http | streamable-http · https://mcp.monday.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 92 | mux（Mux） | streamable-http → streamable-http | streamable-http · https://mcp.mux.com | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 93 | notion（Notion） | streamable-http → streamable-http | streamable-http · https://mcp.notion.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 94 | one-of-ten（1of10） | 无同名插件 → streamable-http | streamable-http · https://mcp.1of10.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 95 | opusclip（OpusClip） | 无同名插件 → streamable-http | streamable-http · https://mcp.opus.pro/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 96 | orshot（Orshot） | 无同名插件 → streamable-http | streamable-http · https://mcp.orshot.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 97 | otter（Otter.ai） | 无同名插件 → streamable-http | streamable-http · https://mcp.otter.ai/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 98 | picsart（Picsart） | 无同名插件 → streamable-http | streamable-http · https://api.picsart.com/connectors/media-tools/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 99 | pixso（Pixso） | 无同名插件 → streamable-http | streamable-http · https://pixso.cn/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 100 | plaud（Plaud） | 无同名插件 → streamable-http | streamable-http · https://mcp.plaud.ai/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 101 | qiantu（千图） | 无同名插件 → streamable-http | streamable-http · https://mcp.58pic.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 102 | read-ai（Read AI） | 无同名插件 → streamable-http | streamable-http · https://api.read.ai/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 103 | readwise（Readwise） | 无同名插件 → streamable-http | streamable-http · https://mcp2.readwise.io/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 104 | restream（Restream） | 无同名插件 → streamable-http | streamable-http · https://mcp.restream.io/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 105 | riverside（Riverside） | 无同名插件 → streamable-http | streamable-http · https://mcp.riverside.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 106 | scriptivox（Scriptivox） | 无同名插件 → streamable-http | streamable-http · https://platform.scriptivox.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 107 | shutterstock（Shutterstock） | 无同名插件 → streamable-http | streamable-http · https://www.shutterstock.com/cciq/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 108 | sketchup（SketchUp） | 无同名插件 → streamable-http | streamable-http · https://api.sketchup.com/mcp/v1/sketchup/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 109 | smartsheet（Smartsheet） | 无同名插件 → streamable-http | streamable-http · https://mcp.smartsheet.com | 是（listConnectors） | 粘贴密钥（user_config） | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 110 | spline（Spline） | 无同名插件 → streamable-http | streamable-http · https://mcp.spline.design/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 111 | stewdio（Stewdio） | 无同名插件 → streamable-http | streamable-http · https://mcp.stewdio.ai/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 112 | storyblocks（Storyblocks） | 无同名插件 → streamable-http | streamable-http · https://mcp.storyblocks.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 113 | subframe（Subframe） | 无同名插件 → streamable-http | streamable-http · https://mcp.subframe.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 114 | submagic（Submagic） | 无同名插件 → streamable-http | streamable-http · https://api.submagic.co/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 115 | sync-so（sync.so） | 无同名插件 → streamable-http | streamable-http · https://mcp.sync.so/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 116 | tactiq（Tactiq） | 无同名插件 → streamable-http | streamable-http · https://mcp.tactiq.io/ | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 117 | tally（Tally） | 无同名插件 → streamable-http | streamable-http · https://api.tally.so/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 118 | tella（Tella） | 无同名插件 → streamable-http | streamable-http · https://api.tella.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 119 | tencent-docs（腾讯文档） | 无同名插件 → streamable-http | streamable-http · https://docs.qq.com/openapi/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 120 | tencent-meeting（腾讯会议） | 无同名插件 → streamable-http | streamable-http · https://mcp.meeting.tencent.com/mcp/wemeet-open/v1 | 是（listConnectors） | 粘贴密钥（user_config） | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 121 | tldraw（tldraw） | 无同名插件 → streamable-http | streamable-http · https://mcp.tldraw.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 122 | tldv（tl;dv） | 无同名插件 → streamable-http | streamable-http · https://mcp.tldv.io/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 123 | todoist（Todoist） | streamable-http → streamable-http | streamable-http · https://ai.todoist.net/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 124 | trello（Trello） | 无同名插件 → streamable-http | streamable-http · https://mcp.trello.com/v1 | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 125 | typeform（Typeform） | 无同名插件 → streamable-http | streamable-http · https://api.typeform.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 126 | typefully（Typefully） | 无同名插件 → streamable-http | streamable-http · https://mcp.typefully.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 127 | unsplash（Unsplash） | 无同名插件 → streamable-http | streamable-http · https://mcp.unsplash.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 128 | upload-post（Upload-Post） | 无同名插件 → streamable-http | streamable-http · https://mcp.upload-post.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 129 | vecteezy（Vecteezy） | 无同名插件 → streamable-http | streamable-http · https://www.vecteezy.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 130 | veed（VEED） | 无同名插件 → streamable-http | streamable-http · https://www.veed.io/api/v1/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 131 | videodb（VideoDB） | 无同名插件 → streamable-http | streamable-http · https://mcp.videodb.io/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 132 | vidiq（vidIQ） | 无同名插件 → streamable-http | streamable-http · https://mcp.vidiq.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 133 | vimeo（Vimeo） | streamable-http → streamable-http | streamable-http · https://mcp.vimeo.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 134 | webflow（Webflow） | streamable-http → streamable-http | streamable-http · https://mcp.webflow.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 135 | weibo（微博） | 无同名插件 → streamable-http | streamable-http · https://cli.weibo.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 136 | wetransfer（WeTransfer） | 无同名插件 → streamable-http | streamable-http · https://mcp-server.wetransfer.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 137 | whimsical（Whimsical） | 无同名插件 → streamable-http | streamable-http · https://mcp.whimsical.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 138 | windsor-ai（Windsor.ai） | 无同名插件 → streamable-http | streamable-http · https://mcp.windsor.ai/social_media | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 139 | wispr-flow（Wispr Flow） | 无同名插件 → streamable-http | streamable-http · https://api.wisprflow.ai/connect/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 140 | wistia（Wistia） | 无同名插件 → streamable-http | streamable-http · https://api.wistia.com/mcp/api | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 141 | wix（Wix） | streamable-http → streamable-http | streamable-http · https://mcp.wix.com/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 142 | wordpress（WordPress.com） | streamable-http → streamable-http | streamable-http · https://public-api.wordpress.com/wpcom/v2/mcp/v1 | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项已注册 |
| 143 | wrike（Wrike） | 无同名插件 → streamable-http | streamable-http · https://mcp.wrike.com/v2 | 是（listConnectors） | 粘贴密钥（user_config） | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |
| 144 | zapier（Zapier） | streamable-http → streamable-http | streamable-http · https://mcp.zapier.com/api/v1/connect | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 旧项地址已同步 |
| 145 | zernio（Zernio） | 无同名插件 → streamable-http | streamable-http · https://mcp.zernio.com/v2/mcp | 是（listConnectors） | OAuth / 服务端授权 | 缺账号未测 | 已接线（401/403、超时、重试、真实错误） | 官方新增已注册 |

## P1 · 插件 manifest 可声明 `home`

- 上游 v0.6.0 的 `plugin-manifest.mjs` 未见 `home` 字段（逐项复核表标「未证实」）；BobbyFilm 在 `extensions["dev.bobbyfilm"].home` 实现主动声明：支持 `{ label, url }` 或字符串 https 地址，或 `{ plugin }` 指向 BobbyFilm 自己的插件；`file:` / 非 https 地址、即将上线插件均忽略。
- 仅声明了 `home` 的插件在首页多一条入口，未声明项不增加冗余入口。当前 145 个连接器均未声明，首页无新增入口。
- 链路：`packages/bobbyfilm/src/plugins.mjs`（`homeOf` / `homeEntries`）→ `apps/desktop/src/main.mjs`（`desktop:plugins:home`）→ `preload.cjs` → `shell/bridge.ts` → `apps/desktop/chat/src/components/HomeChat.tsx`。

## 未覆盖

- 145 项均无真实账号授权与真实工具调用记录；需在有对应服务账号的环境逐项补测发现→授权→只读调用→失败恢复，不得用模拟响应替代。
- 装机后复验新的 114 个连接器在设置页的显示、搜索、启用/停用、OAuth 跳转与密钥粘贴入口；未安装本机应用时 jianying 的 stdio 提示。
