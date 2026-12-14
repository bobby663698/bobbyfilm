# 设置与快捷键：实际实现清单

核对时间 2026-12-15 06:05，来源是源码，不是 `docs/UI-SPEC.md` 的理想规格。
`UI-SPEC.md` 第 6/8 节是我写的目标；原版实现更全，分组口径也不同，本文为准。

## 1 设置面板

入口：应用菜单 → 设置，快捷键 `Cmd/Ctrl + ,`。

`components/settings/SettingsModal.tsx` 左侧导航：

| 组 | 分区 | 主要内容 |
| --- | --- | --- |
| settings | `general` | 通知、存储、代理、外观、账户 |
| settings | `agents`（桌面版才有） | 智能体安装位置、连接状态、BYOK 格式 |
| settings | `models` | 服务商、模型、本机模型、自定义服务、插件密钥 |
| help | `developer` | 诊断、日志导出、开发者开关 |

另在 General 之下的页：`Storage`、`ProxySettings`、`DiagnosticsGroup`。
顶部有搜索框，按分区名和分区内所有文案搜索（`SECTION_WORDS` + `phrasesUnder`）。

**与 UI-SPEC 的差异**：SPEC 写「通用 / 编辑器 / 智能体 / 开发者」四组；
实际是 `general / agents / models / developer` 四个 section + 搜索，没有独立的「编辑器」组。
实现比 SPEC 全，不改代码，SPEC 第 8 节按本文读。

## 2 桌面层快捷键（`apps/desktop/src/menu.mjs`）

| 键 | 动作 |
| --- | --- |
| `Cmd/Ctrl + ,` | 设置 |
| `Cmd/Ctrl + T` | 新标签 |
| `Cmd/Ctrl + O` | 打开项目 |
| `Cmd/Ctrl + W` | 关闭标签 |
| `Cmd/Ctrl + Shift + T` | 恢复刚关的标签 |
| `Cmd/Ctrl + Shift + L` | 显示 / 隐藏对话栏 |
| `Cmd/Ctrl + Shift + R` | 重载 |
| `Alt + Cmd/Ctrl + I` | 开发者工具 |
| `Control + Tab` | 下一个标签 |
| `Control + Shift + Tab` | 上一个标签 |
| `Cmd/Ctrl + 1…9` | 跳到第 N 个标签（隐藏项，快捷键仍生效） |
| `Alt + Cmd + M` | 最小化（仅 macOS） |

9 个标签位由 `Array.from({length:9})` 生成，`visible:false` + `acceleratorWorksWhenHidden:true`。

## 3 编辑器层键位（UI 内）

- `Escape`：统一由 `components/LargeDialog.tsx` 处理 —— 先问页面自定义的 `onEscape`，否则关最上层浮层。
  `ConfirmDialog.tsx`、`ContextMenu.tsx`、`DesktopDialog.tsx`、`DesktopNavigation.tsx` 各自也接了 Escape。
- 对话栏：`Enter` 发送，`Shift + Enter` 换行，`Esc` 停止执行（composer 行为）。
- 时间轴的 `空格` 播放 / `J K L` 倒放暂停正放 / `S` 分割 / `I O` 入出点：
  在 `apps/desktop/src/menu.mjs` 里**没有**对应 accelerator，也不在 UI 源码的 `KeyJ/KeyK/KeyL` 命中里。
  这些是 `UI-SPEC.md` 第 0 节的目标键位，当前版本按「未确认」处理，不写进用户文档当作已有功能。
- `Cmd/Ctrl + E` 导出、`Cmd/Ctrl + K` 搜索、`?` 快捷键面板：菜单层同样没有 accelerator；
  设置面板有搜索框，但不是 `Cmd/Ctrl + K` 唤起。

## 4 结论

- 设置四组（general / agents / models / developer）全部在位，且有搜索；比 SPEC 更全。
- 桌面层 16 条菜单快捷键全部在位。
- UI 层 Escape 链路完整。
- **已实现（film 页面内，2026-12-15）**：Space 播放/暂停、J 倒放加速、K 停、L 正放加速、
  ←/→ 单帧（⇧ 十帧）、Home/End 首尾、Esc 停。落点在 `plugins/film/server/bridge.js` 的键盘层，
  事件不跨 iframe，所以在画面有焦点时生效。实测 Space 触发 `played` 消息、J/箭头被接管。
- **未实现（editor 层）**：S 分割、Delete 删除、I/O 入出点、Ctrl+E 导出（已有 `mod+e` 切工作台）、
  Ctrl+K 搜索、`?` 快捷键面板。这些要改 editor 的 keymap + host + film 三层，跨 iframe 改造风险高，未做。
  落点：`packages/bobbyfilm/editor/ui/src/lib/keymap.ts`（声明）、`shell/workbenches.tsx`（全局 keydown）、
  `lib/host.ts`（host API）、`plugins/film/server/bridge.js`（film 侧动作）。