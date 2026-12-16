# Gemini App Bridge

**让编程助手用上你已经登录的 Gemini 网页版。** 一个人用，装个 Chrome 扩展就能接 MCP；想让几个任务同时跑，再加本地调度器。

[English](README.md) · [多实例安装](orchestrator/README.md) · [安全说明](SECURITY.md) · [MIT](LICENSE)

[![CI](https://github.com/nariahlamb/gemini-app-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/nariahlamb/gemini-app-bridge/actions/workflows/ci.yml)

在编辑器和 Gemini 网页之间来回复制已经够烦了。更烦的是：**查资料的那条还没回，又想开一条看日志。等两边都回了，还得记住下一句该追问谁。**

现在可以把两件事分开交给 Gemini，自己继续写代码。调研任务会请求附上来源，日志分析走另一条会话；回头问“第二条证据在哪”，调度器会把追问送回原来的实例。只有一个实例也能用，任务会排队。

> 非 Google 官方项目。无需另配 Gemini API Key，也不用手动导出 Cookie。**本机运行的是桥接和调度，不是模型**：提交的提示词、附件和选定源码会发给 Gemini。功能、额度和可用模型取决于账号与网页版本。

## 先选一条路

| 你想做什么 | 装什么 | 从哪开始 |
| --- | --- | --- |
| 在 Claude Code、Cursor、Codex 或其他 MCP 客户端里直接问 Gemini、生成图片、指定 Gem 或 NotebookLM | Bridge + Chrome 扩展，19 个工具 | 下方路线 A |
| 并行调研、跟进长任务、分配多个 Chrome 个人资料、查看队列 | Bridge + 调度器，另有 7 个工具 | [路线 B：完整安装](orchestrator/README.md) |
| 让 DeepSeek Harness（DSH）或 Antigravity（AGY）按需自动派单 | 路线 B + 可选宿主钩子 | [先手动跑通，再装钩子](orchestrator/README.md#hosts) |

**A、B 不用按顺序装。** A 会在扩展目录生成单实例配置；B 要用不含这份配置的扩展目录，按 Chrome 个人资料分别配对。只装调度器不会自动获得生图等直连工具。

## 两条路线都要先构建

准备 Git、Node.js 24（含 npm）和 Chrome 116+。先在 Chrome 里确认能正常打开 [Gemini](https://gemini.google.com/app) 并对话。调度器和 Python 管理命令还需 Python 3.10+；调度器要求能直接执行 `python`。

```sh
git clone https://github.com/nariahlamb/gemini-app-bridge.git
cd gemini-app-bridge
npm ci
npm run build
```

后面的命令都从仓库根目录执行。选 B 的朋友直接去[注册第一个实例](orchestrator/README.md#profile)，**跳过下面的单实例 setup**。

## 路线 A：让客户端先收到一句回复

### 1. 生成本机配对配置

通用 MCP 客户端执行：

```sh
npm run setup
```

如果使用 Antigravity 插件，**改为**执行 `npm run setup:agy`。它已包含上面一步，还会把插件复制到 `~/.gemini/config/plugins/gemini-app/`，写入本机 MCP 配置。已有自定义插件配置请先备份。这个命令不安装调度器。

### 2. 加载扩展，注册 MCP

1. 在登录了 Gemini 的 Chrome 个人资料里打开 `chrome://extensions`，启用「开发者模式」→「加载已解压的扩展程序」，选仓库里的 [extension/](extension/)。
2. 通用客户端把 setup 打印的 `mcpServers` 条目合并到现有配置。AGY 插件用户重启宿主即可，不必重复添加。**此时弹窗显示未连接不一定是故障**：客户端首次启动 MCP 后，`--connect` 才会按需启动本机服务，默认端口 `17321`。
3. 重启客户端或重载 MCP，打开新会话。若客户端找不到 Node，把 `command` 改成 Node 可执行文件的绝对路径。

<details>
<summary>没保存终端输出？展开看 JSON 和 Codex TOML 示例</summary>

替换成实际的绝对路径。Windows 的 JSON 路径可以直接写正斜杠。

```json
{
  "mcpServers": {
    "gemini-app": {
      "command": "node",
      "args": ["D:/tools/gemini-app-bridge/dist/index.js", "--connect"],
      "env": { "GEMINI_DRIVER": "extension" }
    }
  }
}
```

Codex 的 `~/.codex/config.toml`：

```toml
[mcp_servers.gemini-app]
command = "node"
args = ["/absolute/path/to/gemini-app-bridge/dist/index.js", "--connect"]
env = { GEMINI_DRIVER = "extension" }
```

</details>

### 3. 在客户端里试一次

> 先调用 `gemini_status`，参数 `{"ensureOpen":false}`。如果 `diagnostics.extensionConnected` 和 `zeroTabReady` 都为 true，再调用 `gemini_ask`，让它只回复「连接成功」。如果返回 jobId，就用 `gemini_poll` 跟进同一条任务。

工具列表里能搜到它，只说明注册成功；两个状态为真，说明扩展连上了；**拿到实际回答**才说明这次调用跑通。遇到登录或人工验证，请回 Chrome 完成。

## 连上以后能怎么玩？

下面是给编程助手的提示词，直接改成自己的需求即可。用的是工具的短名，客户端可能会加服务名前缀。

| 任务 | 可以这样说 |
| --- | --- |
| 查资料 | 用 `gemini_ask` 对比 Node 22 和 24 的 SQLite 支持，设 `includeSources: true`，把结论和原文链接分开列。 |
| 继续追问 | 用 `sessionKey: "sqlite-notes"` 开始讨论，下一轮继续用同一个 key。一次性问题用 `isolation: "temporary"`，不要同时传会话标识。 |
| 生成图片 | 用 `feature: "create_image"` 画一张复古像素风的服务器机房，`downloadImagesDir` 指向本机输出目录，完成后告诉我 `savedImages` 里的路径。 |
| 基于资料答题 | 先用 `gemini_list_notebooks` 列出可见笔记本，等我选定后用 `notebookIds` 传给 `gemini_ask`。 |
| 长文报告 | 设 `wait: false`，用返回的 `jobId` 取件；`saveToFile` 用来保存 Markdown，不是图片目录。 |

直连默认用 `Neon`，轻量任务可选 `Hydrogen`。扩展中的 Pro / Ultra 选项要和实际账号对应，不会改变订阅权益。部分操作可在后台完成，指定旧对话等场景可能仍需网页交互。扩展模式不提供网页截图。

<details>
<summary>直连的 19 个工具，以及可选的 7 个云端技能</summary>

| 用途 | 工具 |
| --- | --- |
| 问答与任务 | `gemini_ask`、`gemini_poll`、`gemini_sessions` |
| 连接与状态 | `gemini_status`、`gemini_usage`、`gemini_wait_for_ready`、`gemini_screenshot`（仅 Playwright/CDP） |
| 模型与专用能力 | `gemini_list_models`、`gemini_select_model`、`gemini_list_gems`、`gemini_gems`、`gemini_list_notebooks`、`gemini_tasks` |
| 网页会话 | `gemini_list_conversations`、`gemini_get_conversation`、`gemini_open_conversation`、`gemini_new_chat`、`gemini_send_message`、`gemini_stop_generation` |

[七个角色模板](integrations/antigravity-plugin/gems/agy-gems.json)覆盖资料考据、代码审阅、架构草案、日志整理、记忆整理、文稿审阅和设定核对。**普通问答不需要同步。** 仅预览本地清单：

```sh
python integrations/antigravity-plugin/cli.py sync-gems --dry-run
```

确认要写入自己的 Gemini 账号后才运行 `npm run sync-skills`。单实例的 `npm run onboard` 会重新加载连接、检查状态并尝试同步技能，也不是安装必选项。存在池注册表时不要用它管理实例。

</details>

## 路线 B：把任务挂到本地看板上

[按指南完成配对和工作区授权](orchestrator/README.md)后，打开 [本机面板](http://127.0.0.1:17421/)。试着对助手说：

> 用 `gemini_delegate_batch` 发两条独立任务，一条查 Node 内置 SQLite 的版本差异，另一条列出迁移测试清单。分别用 `research`、`test` 两个 lane。不要附带文件。两边回来后，告诉我哪些测试能直接验证第一条的结论。

- 每个在线实例同时执行一条。不同 lane 有空闲实例就能并行；同一宿主、工作区和会话内，复用 lane 可以追问。面板的 5h / 7d 是本地调用计数，不是官方剩余额度。
- 需要改代码时，明确列出 `files` 和 `writeScope`。调度器保存候选文件、补丁和检查报告，**不会直接覆盖工作区**。静态检查通过也不等于项目测试通过。
- 调度器返回的是任务 `id`，用 `gemini_collect` 取件。别拿它去调直连的 `gemini_poll`。看到 `[GMO]` 通知先取已有任务，别重复发。

### 可选：临时生图轮换

默认不跨 Profile。已配对多个实例后，可在本机调度策略里添加 `"imagePool": ["work", "art"]`，替换成你授权接收提示词和参考图的实例 ID。第一项负责调度。保留调度器，同时将直连 MCP 接到第一项的端口与配对文件，见[配置与验收](orchestrator/README.md#image-pool)。

用 `gemini_poll` 查询同一个 `img_` 主任务号，`attempts` 会列出各次使用的 Profile、子任务号和结果。全部冷却时，`waiting_quota` 表示后台仍在等，不用重发。

## 排错与验证

| 现象 | 先检查 |
| --- | --- |
| 客户端没有工具 | 确认构建生成了 `dist/index.js`，入口用绝对路径，配置已被客户端重载。 |
| 扩展一直未连接 | 核对 Chrome 个人资料、扩展目录和端口。单实例可在扩展弹窗导入 setup 输出中指定的 `bridge.json`；池模式只导入该实例自己的文件。 |
| `workspace disabled` / 一直排队 | 查 [工作区策略和队列状态](orchestrator/README.md#policy)。授权目录要与任务的工作区根对应。 |
| `quota` / `uncertain` | 先核对额度或原任务状态，不要直接重发。 |

开发验证：`npm run check` → `npm run build` → `npm test`。浏览器测试需要可启动的 Chrome 或 Playwright Chromium（`npx playwright install chromium`）。调度器另跑 `node --test orchestrator/*.test.mjs orchestrator/hosts/tests/*.test.mjs`。

配对文件、任务正文和候选产物只留本机，不要贴进 Issue 或论坛截图。脱敏检查是辅助措施，提交前仍要自己核对。请遵守所用服务的条款和额度限制。

基于 [Xhhemoing/gemini-app-mcp](https://github.com/Xhhemoing/gemini-app-mcp) 扩展，按 [MIT](LICENSE) 许可发布。感谢 [LINUX DO](https://linux.do) 社区的讨论与反馈。
