# 智能体与模型配置（完整版）

对话栏底部的模型按钮决定这一句交给谁做。三条路，按本机已装的东西选。

## 1 本地智能体（推荐，用你自己已登录的 CLI）

引擎通过 ACP 适配器驱动本机装的编程智能体，不经过任何中转，账号与额度都是你自己那个 CLI 的。

`apps/desktop/src/agent-definitions.mjs` 认这 19 个：

| id | 名称 | 装法 |
| --- | --- | --- |
| `claude` | Claude Code | https://claude.com/download |
| `codex` | Codex | https://chatgpt.com/download/ |
| `copilot` | GitHub Copilot | https://github.com/features/copilot/cli |
| `cursor` | Cursor | https://cursor.com/cli |
| `opencode` | OpenCode | https://opencode.ai/download |
| `codebuddy` | CodeBuddy | https://www.codebuddy.cn/docs/cli/installation |
| `qwen` | Qwen Code | https://github.com/QwenLM/qwen-code |
| `kimi` | Kimi | https://www.kimi.com/code/docs/en/kimi-code-cli/guides/getting-started.html |
| `minimax` | MiniMax Code | https://www.npmjs.com/package/@minimax-ai/code |
| `deepseek` | DeepSeek Harness | https://www.deepseek.com/harness/ |
| `antigravity` | Google Antigravity | https://antigravity.google/docs/getting-started?tab=cli |
| `qoder` | Qoder | https://docs.qoder.com/cli/quickstart |
| `grok` | Grok Build | https://docs.x.ai/build/overview |
| `kiro` | Kiro | https://kiro.dev/docs/cli/installation/ |
| `mimo` | MiMo Code | https://github.com/XiaomiMiMo/MiMo-Code |
| `devin` | Devin | https://docs.devin.ai/cli |
| `muse` | Muse Code | https://dev.meta.ai/docs/muse-code |
| `hermes` | Hermes Agent | https://hermes-agent.nousresearch.com/docs/getting-started/installation |
| `bobbyfilm` | bobbyfilm 自带 | 已随包 |

步骤：

1. 装其中一个（例：`claude` 的 CLI），在终端里登录一次，确认 `claude` 能跑。
2. 打开 bobbyfilm，点对话栏底部的模型按钮，列表里选中它。
3. 发一句「这个项目有哪些镜头」。它会读 `AGENTS.md` 与项目里的 `bobbyfilm.html`，然后调工具。

验证机器识别到的是哪几个：

```bash
cd <安装目录>
./bobbyfilm.cmd doctor
```

`Run by` 那一行会列出检测到的智能体环境变量（如 `CLAUDE_PROJECT_DIR`、`CODEX_*`）。

## 2 自有密钥（`byok`）

不想装 CLI，就用 API key 直连。

1. 设置 → 服务（Settings → Services），选一个服务商，填 key。
2. 对话栏模型按钮里选 **Own key**。
3. 服务商的 key 用 Electron 的 `safeStorage` 加密后存在应用数据目录
   （`%APPDATA%\bobbyfilm\`，macOS 是 `~/Library/Application Support/bobbyfilm/`），不进项目文件夹、不进对话记录。
4. 自定义服务（OpenAI 兼容的自建网关）：设置 → 服务 → 添加，填 `baseUrl`、`model`、`key` 三项。

## 3 本机模型（离线，不花钱）

`providers/local.mjs` 管的是跑在你这台机器上的开源模型（转写、抠图背景这类），在 设置 → 服务 → 本机 里装，
装完是离线可用、零费用。它们不是对话智能体，是工具内部用的模型。

## 4 出了问题的排查顺序

1. `./bobbyfilm.cmd doctor`：看 `Editor`、`Runtime`、`Run by` 三行。
2. 对话栏模型列表里目标显示「未找到」：CLI 没装或不在 PATH，重开 bobbyfilm 让它重读 PATH。
3. 显示「版本比 bobbyfilm 需要的旧」：升级那个 CLI。
4. 选中后第一句话就报连接中断：看 `%APPDATA%\bobbyfilm\logs\` 下最新的 `agent-*.log`。
5. 自有密钥报 401：设置里重填 key；自建网关确认 `baseUrl` 以 `/v1` 结尾。

## 5 与便携版的区别

便携版（`release/bobbyfilm-win-x64-v1.0.0.zip`）的智能体是规则引擎，只有 9 个固定工具，不需要也不会用这里的配置。
本文只对完整版（`bobbyfilm-Setup-x64.exe` / `win-unpacked`）成立。
