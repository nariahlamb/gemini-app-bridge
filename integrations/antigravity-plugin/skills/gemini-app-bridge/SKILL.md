---
name: gemini-app-bridge
description: Orchestrate the local Gemini App Quota Bridge (v2.12.0) to offload heavy tasks—memory consolidation, Gemini 4 native web research, NotebookLM RAG, custom Native Skills dual-brain review, cloud scheduled tasks, and image generation—onto your signed-in browser Gemini App subscription quota, plus daemon/extension hot-reload, one-command account switching (onboard), /skills cloud sync, and pre-upload redaction checks.
---

# Gemini App Quota Bridge 使用手册 (v1.1 / Engine v2.12.0)

## 1. 部署路径与 CLI 运维命令

- **插件目录**：`~/.gemini/config/plugins/gemini-app`（下称 `<PLUGIN_DIR>`）
- **Native Skills 配方库**：`<PLUGIN_DIR>/gems/agy-gems.json`
- **守护进程端口**：`127.0.0.1:17321`（通过 `bridge.json` 64 位双向 HMAC-SHA256 认证）

```bash
# 一站式健康检查（守护端口 + Token 配对 + 扩展版本 + 云端 Native Skills 清单）
python ~/.gemini/config/plugins/gemini-app/cli.py health

# 换新 Google 账号后一键联通（清旧 XSRF 缓存 + 验登录配额 + 幂等建齐 5 大 AGY Skills）
python ~/.gemini/config/plugins/gemini-app/cli.py onboard
# 若同浏览器多号切换（如 /u/1），自动切默认槽位并一键联通
python ~/.gemini/config/plugins/gemini-app/cli.py onboard --auth-user 1 --set-default

# 幂等同步 5 大 AGY 专属 Gemini 4 Native Skills（支持 --dry-run / --only <slug>）
python ~/.gemini/config/plugins/gemini-app/cli.py sync-gems

# 上传文件/目录前的本地敏感信息安检（命中凭据返回退出码 2 阻断，绝不回显明文）
python ~/.gemini/config/plugins/gemini-app/cli.py redact-check <path1> [path2...]

# 扩展与守护进程热重载（改代码或清登录缓存后用）
python ~/.gemini/config/plugins/gemini-app/cli.py reload

# 基础运维：状态 / 启动守护 / 停止守护 / Windows 开机自启 / 复制扩展目录路径
python ~/.gemini/config/plugins/gemini-app/cli.py status
python ~/.gemini/config/plugins/gemini-app/cli.py ensure-daemon
python ~/.gemini/config/plugins/gemini-app/cli.py stop-daemon
python ~/.gemini/config/plugins/gemini-app/cli.py autostart status
python ~/.gemini/config/plugins/gemini-app/cli.py copy-ext-path
```

## 2. MCP 工具速查表（`gemini-app_bridge`）

| 工具 | 典型参数 | 用途 |
| --- | --- | --- |
| `gemini_status` | `{ ensureOpen: false }` | 毫秒级探活守护进程与扩展版本（**判断在线唯一标准**：`diagnostics.extensionConnected === true`） |
| `gemini_usage` | `{ forceRefresh?: true }` | 查询订阅档位及 5h / 7d 窗口用量（v2.12 已内置冷启动瞬态重试与 15s 快速恢复） |
| `gemini_ask` | `{ prompt, model, gemId?, feature?, notebookIds?, files?, saveToFile?, downloadImagesDir?, includeSources?, wait?, timeoutMs? }` | 发起对话、调研或生图；**默认 Carbon（420s）高思考、Neon（300s）、一次性零残留临时会话**；`gemId` 可直接传短 slug（如 `"agy-code-auditor"`） |
| `gemini_poll` | `{ jobId }` 或 `{ jobIds: [...], waitMs: 30000 }` | 轮询后台异步任务（批量最多 10 个）；支持 `action: "cancel"` |
| `gemini_gems` | `{ action: "list\|get\|create\|update\|upsert\|enable\|disable\|delete", slug?, name?, description?, prompt?, enabled? }` | 零标签页管理 Gemini 4 Native Skills（`/skills`，Scotty `agent_skills` ZIP + `cCSu7`/`SMuXte`/`pdelZc`/`SL49ud`） |
| `gemini_list_gems` | `{ includeHidden: false }` | 列出可用系统预置 Gems 与自定义 Native Skills（含 `kind` 与 `enabled` 状态） |
| `gemini_list_notebooks` | `{}` | 零标签页列出 NotebookLM 笔记本，返回 ID 供 `notebookIds` 挂载 |
| `gemini_tasks` | `{ action: "list\|create\|update\|pause\|resume\|confirm\|delete", ... }` | 管理云端定时任务（Scheduled Actions），电脑关机仍可按时跑 |
| `gemini_sessions` | `{ action: "list\|close", sessionKey? }` | 查看/清理命名长会话 |

### 关键参数纠偏（必读）

- **联网调研**：用 `feature: "default"` + `includeSources: true` + `gemId: "agy-evidence-scout"`。旧版 `feature: "deep_research"` 在 `researchPlanAction !== "pause"` 时已由 v2.12 引擎自动透明重路由到零标签页原生搜索推理（360s 默认超时），不再误触 DOM 旧按钮。
- **生图落盘**：**必须传 `downloadImagesDir: "<目录>"`** 才会将生成的图片保存到本地磁盘；`saveToFile` 仅保存 Markdown 文本。
- **全文预览截断**：当设置 `saveToFile` 时，工具内联返回仅含约 2,500 字预览，**读取完整正文请用 `read_file` 打开落盘文件**。

## 3. Gemini App 侧 5 大 AGY 专属 Native Skills（`/skills`）速查

Gemini 4 Web 已将自定义 `/gems` 升级为与 Antigravity / Claude Skills 同构的 **Native Managed Skills（`/skills`，`SKILL.md`）**。`cli.py sync-gems` 默认以 **`enabled: false`** 同步这 5 个技能到云端（零污染日常网页聊天），AGY 发起 `gemini_ask(gemId="<slug>")` 时自动按需挂载并在跑完后删除临时会话。

| `gemId`（直接传 slug） | 推荐模型 | 核心定位 |
| --- | --- | --- |
| `agy-memory-distiller` | `Carbon` | `MEMORY.md`（≤80 行）+ `LEARNINGS.md` 去重蒸馏，保留复现计数与路径锚点 |
| `agy-evidence-scout` | `Neon` | 深水多源一手考据（GitHub/论文/HN/官方博客），带内联直链 + `Unverified & Conflicts` |
| `agy-code-auditor` | `Carbon` | 左右脑异构代码/架构审计，输出 `P0/P1/P2` + `Gate Verdict`，含跨平台路径陷阱专检 |
| `agy-prose-critic` | `Carbon` | 技术文章与长文去 AI 味毒舌盲审，**只给原句坐标与病症，绝不代写** |
| `agy-continuity-checker` | `Carbon` | 配合 `notebookIds` / 设定集核查时间线、知情权边界、数值与设定吃书 |

完整场景模板、与本地工作流的分工矩阵、以及「为何绝不污染 Gemini 全局 Saved Info」的架构原则，见 [references/workflows-and-gems.md](references/workflows-and-gems.md)。

## 4. 常见排障

1. **`extensionConnected: false`**：先跑 `cli.py health`；确认浏览器（Chrome / Vivaldi / Edge / Brave）处于运行状态且已登录 `https://gemini.google.com/app`（无需打开标签页）；首次使用请先 `cli.py copy-ext-path` 加载未打包扩展。
2. **改完扩展代码或换账号后需刷新**：跑 `cli.py reload` 或 `cli.py onboard`，自动清缓存重载并输出单一合法 JSON 诊断结果。
3. **返回 `NEEDS_LOGIN` / `NEEDS_HUMAN_VERIFICATION`**：切到浏览器手动登录或完成人机验证后，重新调用即可恢复；严禁脚本绕过验证。
