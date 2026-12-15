# gemini-app-bridge

[![CI](https://github.com/nariahlamb/gemini-app-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/nariahlamb/gemini-app-bridge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](package.json)
[![Version](https://img.shields.io/badge/Version-2.12.0-6366f1.svg)](package.json)
[![Chrome MV3](https://img.shields.io/badge/Chrome%20Extension-MV3-4285F4.svg)](extension/manifest.json)
[![LINUX DO](https://img.shields.io/badge/Community-LINUX%20DO-1e293b.svg)](https://linux.do)

[English](README.md) | 简体中文

> **新版双宿主协作**：Chrome 池、任务队列、仪表盘与 DSH / AGY 接入见[恢复说明](orchestrator/README.md)。以下为单实例流程；池模式不使用 `npm run onboard`。

一个**零标签页、最小权限的 Gemini Web App MCP 桥接器 + Antigravity (AGY) 开箱即用插件**。让本地 AI 编程助手（Antigravity / Claude Code / Codex / Cursor / Windsurf 等）直接复用你日常浏览器已登录的 **Gemini Web 订阅额度**（`https://gemini.google.com/app`）——**无需 API Key、无需抓包拷贝 Cookie、无需开启 CDP 调试端口、零弹窗、零抢焦点**，并原生支持 **Gemini 4 `/skills` 云端技能管理** 与 **一键换号联通（`npm run onboard`）**。

> **免责声明**：本项目为非官方社区开源工具，与 Google 无关。它通过复用你本机已登录的浏览器会话与非公开 Web 接口运行，Google 随时可能变更协议或触发风控。仅供个人本地开发与研究使用，严禁用于批量爬取或绕过登录、CAPTCHA、配额限制。

---

## 核心特性（v2.12.0）

- **全程后台真静默（零标签页）**：日常对话、传文件/目录（≤64KB 文本自动内联）、`create_image` 生图落盘（传 `downloadImagesDir` 保存原图）、挂载 NotebookLM、查配额与用量等全部在浏览器 MV3 扩展后台直连完成——不弹新窗口、不切标签页、不抢你敲代码的输入焦点。
- **原生适配 Gemini 4 `/skills` 云端技能**：支持零弹窗完成云端 Skills 的打包上传与增删改查。内置的 7 个辅助技能默认以 `enabled: false` 托管在云端，只有客户端点名调用（如传入 `gemId: "agy-code-auditor"`）时才临时挂载，**零污染日常网页聊天，绝不乱改你的全局 Saved Info**。
- **用完即焚，侧边栏干干净净**：一次性调用默认走临时会话 + 持久化清理队列自动删远端记录。针对深度推理默认给足长超时——`Carbon`（网页版 **Code & complex / 高阶复杂推理**，420s 超时）、`Neon`（网页版 **Pro / Deeper analysis**，支持直接传 `"Pro"`，300s 超时）、`Hydrogen`（网页版 **Fast / Everyday help**，支持直接传 `"Fast"`）；支持双模型无锁并发、135s 超时平滑转异步轮询，以及 `GEMINI_AUTH_USER_POOL=0,1` 多账号池分流。
- **Antigravity 开箱即用 + 一键换号运维**：内置 7 个调教好的云端副脑（代码交叉二审、一手资料考据、长文去 AI 味、项目记忆提炼、NotebookLM 长文档核查）。浏览器换了 Google 账号后，在仓库目录跑一行 `npm run onboard` 就能自动清旧缓存、拉起守护进程、验配额并重新同步好全部技能。

```mermaid
flowchart LR
  A["AI Agent (Antigravity / Claude Code / Cursor / Codex)"] -->|"stdio (--connect)"| B["本地守护进程 (127.0.0.1:17321)"]
  B <-->|"本机 WS + 双向 HMAC-SHA256"| C["Chrome / Vivaldi MV3 Service Worker (零标签页)"]
  C <-->|"同源会话直连"| D["gemini.google.com (/app & /skills)"]
```

---

## 环境要求

- **Node.js `>= 20`**
- **Python `>= 3.10`**（仅运行 `npm run onboard` / `sync-skills` / `health` 等运维命令时需要）
- **Chrome / Vivaldi / Edge / Brave**（Chromium 116+），且已在其中登录 `https://gemini.google.com/app`（只需浏览器保持打开，不需要一直开着 Gemini 标签页）

---

## 快速上手（3 分钟，跨平台）

### 1. 克隆并构建

```bash
git clone https://github.com/nariahlamb/gemini-app-bridge.git
cd gemini-app-bridge
npm install --omit=optional   # 如需 Playwright 兜底模式可直接运行 npm install
npm run build
```

### 2. 一键配对（二选一）

- **Antigravity (AGY) 用户（推荐：自动配对 + 安装插件 + 写入本机 `mcp_config.json`）**：
  ```bash
  npm run setup:agy
  ```
- **Claude Code / Cursor / Codex 等通用 MCP 客户端**：
  ```bash
  npm run setup
  ```

以上命令会在系统应用数据目录生成 64 位随机 HMAC 密钥 `bridge.json`，并自动写入已 `.gitignore` 的 `extension/local-config.json` 实现免手填配对。

### 3. 在浏览器加载扩展

1. 打开已登录 Gemini 的 Chrome / Vivaldi / Edge，进入 `chrome://extensions`（Vivaldi 为 `vivaldi://extensions`）。
2. 开启右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择本项目的 `extension/` 目录。
4. **时序说明**：此时本地守护进程尚未启动，点开扩展图标如果显示 **未连接 / Disconnected（待命）属完全正常现象**。继续执行下一步 `npm run onboard`（或在 MCP 客户端里启动连接，由 `--connect` 自动拉起 `127.0.0.1:17321` 守护进程）后，扩展会在约 1 秒内自动变为 **已连接 / Connected**。

### 4. 一键联通并同步 7 大云端副脑（全客户端 / 跨平台通用）

无论你用的是 Antigravity 还是 Claude Code / Cursor，无论 Windows CMD、PowerShell、macOS 还是 Linux，直接在仓库目录执行：

```bash
# 首次联通，或日后浏览器更换 Google 账号时执行：
# 自动拉起守护进程 + 清旧登录缓存 + 验配额 + 幂等同步 7 个云端 Skills
npm run onboard

# 如果同浏览器登录了多个 Google 号，切换到第 2 个号（/u/1）并设为默认槽位：
npm run onboard -- --auth-user 1 --set-default
```

> 常用速查：`npm run health`（一键体检）、`npm run sync-skills`（仅同步技能清单）。

### 5. 注册到通用 MCP 客户端（非 AGY 用户）

> **Windows 用户注意**：在 JSON 配置文件中填写绝对路径时，请统一使用 **正斜杠**（例如 `"E:/github/gemini-app-bridge/dist/index.js"`）或 **双反斜杠 `\\`**，切勿使用单反斜杠 `\`，否则客户端会因 JSON 解析失败亮红灯。

**Claude Code CLI**：
```bash
claude mcp add gemini-app -e GEMINI_DRIVER=extension -- node /abs/path/to/gemini-app-bridge/dist/index.js --connect
```

**Cursor (`.cursor/mcp.json`) / 通用 MCP JSON**：
```json
{
  "mcpServers": {
    "gemini-app": {
      "command": "node",
      "args": ["E:/github/gemini-app-bridge/dist/index.js", "--connect"],
      "env": {
        "GEMINI_DRIVER": "extension"
      }
    }
  }
}
```

**Codex (`~/.codex/config.toml`)**：
```toml
[mcp_servers.gemini-app]
command = "node"
args = ["/abs/path/to/gemini-app-bridge/dist/index.js", "--connect"]
env = { GEMINI_DRIVER = "extension" }
```

### 6. 日常怎么调？（自然语言直接喊）

配好之后不用记底层 19 个工具名，直接在 Antigravity / Claude Code / Cursor 输入框里用人话点名即可：

- **交叉审代码**：「调 `gemini-app` 挂上 `agy-code-auditor`，帮我二审一下当前未提交的 diff 有没有并发或安全漏洞」
- **查外部一手资料**：「让 `gemini-app` 用 `agy-evidence-scout` 搜一下 XXX 库最新的破坏性更新，带官方链接回来」
- **连知识库核查**：「列出我的 NotebookLM 笔记本，挑《项目架构规范》那本检查下刚才写的接口有没有冲突」

---

## 内置 7 大云端 Native Skills（默认 `enabled: false`，按需挂载）

通过 `npm run onboard` 或 `npm run sync-skills` 幂等同步到你的 Gemini `/skills` 云端，发起 `gemini_ask` 时直接传短 slug 即可临时激活：

| `gemId`（短 slug） | 推荐模型（对应网页端） | 典型用途 |
| --- | --- | --- |
| `agy-memory-distiller` | `Neon`（Pro） | 工作区长期记忆（`MEMORY.md` / `LEARNINGS.md`）去重提炼 |
| `agy-evidence-scout` | `Neon`（Pro / 深度分析） | 外部一手资料调研（GitHub / 论文 / 官方博客，带直链与冲突栏） |
| `agy-code-auditor` | `Neon`（Pro） | 独立代码与安全交叉二审（输出 P0/P1/P2 + Gate Verdict） |
| `agy-prose-critic` | `Neon`（Pro） | 技术文章与长文去 AI 味审稿（只报原句病症，不代写） |
| `agy-continuity-checker` | `Neon`（Pro） | 配合 NotebookLM（`notebookIds`）核查大型项目文档、架构规范或长篇设定集的前后冲突 |
| `agy-local-architect` | `Neon` | 架构分析与补丁草案 |
| `agy-log-compactor` | `Hydrogen` | 测试日志与长文档摘要 |

---

## 全部 19 个 MCP 工具

- **核心**：`gemini_ask`、`gemini_poll`（支持单 `jobId` 与批量 `jobIds`）、`gemini_sessions`、`gemini_status`、`gemini_usage`、`gemini_wait_for_ready`
- **Native Skills / 知识库 / 云端定时**：`gemini_gems`（v2.12 新增，零标签页 `/skills` CRUD 与开关，底层通过纯 JS PKZIP + CRC-32 与 Scotty `agent_skills` 上传）、`gemini_list_gems`、`gemini_list_notebooks`（配合 `notebookIds`）、`gemini_tasks`（Scheduled Actions）
- **会话与模型**：`gemini_list_conversations`、`gemini_get_conversation`、`gemini_open_conversation`、`gemini_new_chat`、`gemini_list_models`、`gemini_select_model`
- **DOM / 兼容**：`gemini_send_message`、`gemini_stop_generation`、`gemini_screenshot`（仅 Playwright/CDP 模式）

---

## 安全与最小权限矩阵

完整威胁模型与漏洞披露说明见 [SECURITY.md](SECURITY.md)。

| 安全防线 | 保障机制（由 `npm run check` 静态强制校验） |
| --- | --- |
| **最小扩展权限** | 仅申请 `tabs`、`scripting`、`storage`、`alarms`；**绝不申请** `cookies`、`<all_urls>`、`debugger`、`activeTab`、`webRequest`。 |
| **精准域名白名单** | 仅限 `gemini.google.com`、`content-push.googleapis.com` 与 Google 图片 CDN。 |
| **本机双向认证** | 仅监听 `127.0.0.1`，校验 `Host` 与 `chrome-extension://` `Origin`，执行双向 HMAC-SHA256 握手。 |
| **零弹窗 / 零抢焦点** | `scripts/check-guardrails.mjs` 静态禁止 `chrome.windows.create`、`focused: true` 及无条件 `active: true`。 |
| **外发敏感信息拦截** | 引擎上传拦截 + `cli.py redact-check` 预检，拒绝 `.env*`、私钥、Token、Cookie 及符号链接。 |
| **绝不绕过人机校验** | 遇到登录失效、2FA 或 CAPTCHA 立即停机返回 `needs_login` / `needs_human_verification`。 |

---

## 开发与验证

```bash
npm run check      # 最小权限、零弹窗、三处版本号一致与全仓隐私路径守卫
npm run build      # TypeScript 编译
npm test           # 全量单测 + 扩展 E2E + Playwright 集成测试（105 条用例）
```

## 致谢与开源协议

- 本项目底层 MCP 引擎与 MV3 桥接基础源自开源项目 [Xhhemoing/gemini-app-mcp](https://github.com/Xhhemoing/gemini-app-mcp)（MIT License），在此基础上升级至 `v2.12.0`（适配 Gemini 4 Native `/skills` 零标签页全套管理、跨平台 `npm run onboard` 一键换号、冷启动重试、Antigravity 插件生态与运维工具链）。
- 社区友链与致谢：[LINUX DO](https://linux.do) — 欢迎来 LINUX DO 社区交流与反馈。
- 协议：[MIT](LICENSE)
