# gemini-app-bridge

[![CI](https://github.com/nariahlamb/gemini-app-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/nariahlamb/gemini-app-bridge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](package.json)
[![Version](https://img.shields.io/badge/Version-2.12.0-6366f1.svg)](package.json)
[![Chrome MV3](https://img.shields.io/badge/Chrome%20Extension-MV3-4285F4.svg)](extension/manifest.json)

[English](README.md) | 简体中文

一个**零标签页、最小权限的 Gemini Web App MCP 桥接器 + Antigravity (AGY) 开箱即用插件**。让本地 AI 编程助手（Antigravity / Claude Code / Codex / Cursor / Windsurf 等）直接复用你日常浏览器已登录的 **Gemini Web 订阅额度**（`https://gemini.google.com/app`）——**无需 API Key、无需抓包拷贝 Cookie、无需开启 CDP 调试端口、零弹窗、零抢焦点**，并原生支持 **Gemini 4 `/skills` 云端技能管理** 与 **一键多账号切换（`onboard`）**。

> **免责声明**：本项目为非官方社区开源工具，与 Google 无关。它通过复用你本机已登录的浏览器会话与非公开 Web 接口运行，Google 随时可能变更协议或触发风控。仅供个人本地开发与研究使用，严禁用于批量爬取或绕过登录、CAPTCHA、配额限制。

---

## 核心特性（v2.12.0）

- **默认全程零标签页**：常规对话、文件/目录上传（≤64KB 文本自动内联）、`create_image` 生图（传 `downloadImagesDir` 落盘原图）、`gemini_get_conversation`、`gemini_list_notebooks`（挂载 NotebookLM）、`gemini_gems` / `gemini_list_gems`、`gemini_tasks`（云端定时任务）、`gemini_usage` 与 `gemini_status` 全部在 Chrome/Vivaldi/Edge MV3 Service Worker 内直连执行，不打开也不切换浏览器标签页。
- **Gemini 4 Native `/skills` 零标签页全生命周期管理（v2.12 新增）**：适配 2026-12 Gemini 4 Web 将自定义 Gems 升级为原生 Managed Skills（`/skills`）的新协议，内置纯 JS PKZIP + CRC-32 打包、Scotty `agent_skills` 上传及 `list / get / create / update / upsert / enable / disable / delete` 全套管理；支持按名称或短 slug（如 `gemId: "agy-code-auditor"`）自动解析并首轮安全挂载，默认以 **`enabled: false`** 托管云端，**零污染日常网页聊天，绝不触碰全局 Saved Info**。
- **零残留临时会话与高韧性长任务**：一次性 `gemini_ask` 默认启用原生临时对话标记 + 持久化 `CleanupQueue` 自动删远端记录；默认 Carbon 高思考（420s 超时）、Neon 默认 300s 超时；兼容旧版 `feature: "deep_research"` 自动透明路由至零标签页原生搜索推理；`gemini_usage` 内置冷启动瞬态网络失败单次自动重试；支持 `Carbon` + `Neon` 无锁并发、135s 同步软转异步及 `GEMINI_AUTH_USER_POOL=0,1` 多号负载均衡。
- **开箱即用 Antigravity 插件与跨平台 CLI（`integrations/antigravity-plugin`）**：内置 5 个打磨好的通用云端副脑（记忆蒸馏、一手信源考据、左右脑异构代码审计、长文去 AI 味盲审、NotebookLM 设定集连续性核查），提供 `health`、`onboard`（换 Google 号一键清缓存 + 验配额 + 同步 5 Skills）、`sync-gems`、`reload`、`redact-check`（外发前本地敏感凭据扫描）一站式运维命令。

```mermaid
flowchart LR
  A["AI Agent (Antigravity / Claude Code / Cursor / Codex)"] -->|"stdio (--connect)"| B["本地守护进程 (127.0.0.1:17321)"]
  B <-->|"本机 WS + 双向 HMAC-SHA256"| C["Chrome / Vivaldi MV3 Service Worker (零标签页)"]
  C <-->|"StreamGenerate / Scotty / batchexecute"| D["gemini.google.com (/app & /skills)"]
```

---

## 环境要求

- **Node.js `>= 20`**
- **Python `>= 3.10`**（仅使用 Antigravity 插件运维 CLI 时需要）
- **Chrome / Vivaldi / Edge / Brave**（Chromium 116+），且已在其中登录 `https://gemini.google.com/app`（无需保持打开 Gemini 标签页，只需浏览器进程运行）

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

- **Antigravity (AGY) 用户（推荐，自动配对 + 安装插件 + 写入本机 `mcp_config.json`）**：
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
3. 点击 **加载已解压的扩展程序**，选择本项目的 `extension/` 目录（AGY 用户可运行 `python ~/.gemini/config/plugins/gemini-app/cli.py copy-ext-path` 一键复制路径）。
4. 扩展自动完成配对并显示 **已连接 / Connected**。

### 4. 一键同步 5 大云端副脑（可选，AGY / 多号切换神器）

```bash
# 首次连通或日后更换 Google 账号时执行：清旧 XSRF 缓存 + 验配额 + 幂等同步 5 个 Native Skills
python ~/.gemini/config/plugins/gemini-app/cli.py onboard

# 同浏览器多号切换（如切换至 /u/1 并设为默认槽位）
python ~/.gemini/config/plugins/gemini-app/cli.py onboard --auth-user 1 --set-default
```

### 5. 注册到通用 MCP 客户端（非 AGY 用户）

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
      "args": ["/abs/path/to/gemini-app-bridge/dist/index.js", "--connect"],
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

---

## 内置 5 大云端 Native Skills（默认 `enabled: false`，按需挂载）

通过 `cli.py sync-gems` 或 `cli.py onboard` 幂等同步到你的 Gemini `/skills` 云端，发起 `gemini_ask` 时直接传短 slug 即可激活：

| `gemId`（短 slug） | 推荐模型 | 典型用途 |
| --- | --- | --- |
| `agy-memory-distiller` | `Carbon` | 工作区长期记忆（`MEMORY.md` / `LEARNINGS.md`）去重蒸馏 |
| `agy-evidence-scout` | `Neon` | 外网一手源深水考据（GitHub / 论文 / 官方博客，带直链与冲突栏） |
| `agy-code-auditor` | `Carbon` | 左右脑异构代码与安全二审（输出 P0/P1/P2 + Gate Verdict） |
| `agy-prose-critic` | `Carbon` | 技术文章与长文去 AI 味毒舌盲审（只报原句病症，不代写） |
| `agy-continuity-checker` | `Carbon` | 配合 NotebookLM（`notebookIds`）做超长设定集/文档一致性核查 |

---

## 全部 19 个 MCP 工具

- **核心**：`gemini_ask`、`gemini_poll`（支持单 `jobId` 与批量 `jobIds`）、`gemini_sessions`、`gemini_status`、`gemini_usage`、`gemini_wait_for_ready`
- **Native Skills / 知识库 / 云端定时**：`gemini_gems`（v2.12 新增，零标签页 `/skills` CRUD + 开关）、`gemini_list_gems`、`gemini_list_notebooks`（配合 `notebookIds`）、`gemini_tasks`（Scheduled Actions）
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

- 本项目底层 MCP 引擎与 MV3 桥接基础源自开源项目 [Xhhemoing/gemini-app-mcp](https://github.com/Xhhemoing/gemini-app-mcp)（MIT License），在此基础上升级至 `v2.12.0`（适配 Gemini 4 Native `/skills` 零标签页全套管理、多号一键 `onboard`、冷启动重试、Antigravity 插件生态与跨平台运维工具链）。
- 协议：[MIT](LICENSE)
