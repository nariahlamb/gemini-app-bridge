---
name: gemini-app-bridge
description: Gemini 网页协作。优先用 gemini_orchestrator 的 Chrome 池取件和派单，按需访问指定 Gem、NotebookLM 和生图。
---

# Chrome 池任务

AGY 选择 gemini_orchestrator 服务下的工具。

1. 只使用宿主本轮提供的 [GMO] 通知。用 gemini_collect({id,ticket,waitMs:55000}) 取自动任务，ticket 不写进答复或日志。queued、running 时继续独立工作，依赖结果时有界等待。completed 后读取 result，再核查原始证据。
2. 无对应任务时用 gemini_delegate({workspace,session,key,prompt,role,lane})。workspace 是绝对目录，session 在本会话内稳定，key 对同一请求不变。连续任务沿用 lane，独立任务另取 lane。返回 tasks 数组，逐项检查 error。手动任务用 gemini_collect({id,workspace,session,waitMs:55000})。批量用 gemini_delegate_batch({tasks})，最多 20 项。
3. 自动任务只有用户文本。需要源码时明确列出 files 相对路径，先运行本机 Gemini 插件的 cli.py redact-check，排除凭据、隐私和非任务文件。生成候选时用 role=implementation，限定 writeScope 和 checks，在本地复查实际差异、构建和测试。静态验收不代表已改源文件。
4. gemini_policy 查看模式与角色，gemini_metrics 查看队列和实例健康。quota 或 uncertain 先核对原任务，避免重复提交。用户要求仅本地或禁止外发时使用宿主本地能力。

专用能力和 Gem 角色见 references/workflows-and-gems.md。兼容工具固定使用 pro-1。

## 实测兼容性与避坑要点（v2.12.0 · Chrome 池）

- **模型与旧参数淘汰**：仅使用 `Neon`、`Hydrogen`、`Auto`。已下线 `feature="deep_research"`（统一传 `feature="default"` + `includeSources: true`）与旧模型名 `Carbon`（直连自动映射 `Neon`，池工具 `gemini_delegate` 仅接受 `Neon` / `Hydrogen`）。
- **配额探测退化与判活口径**：上游移除了 `ViewerRpcs.getUserStatus`，`gemini_usage` 与 `gemini_status.usage` 会返回 `usageUnsupported: true`（`windows: []`），池 `gemini_metrics` 标签显示 `官方余量未知`。**勿据此判离线**；以 `extensionConnected === true`、`zeroTabReady === true` 与 `tokenStatus.status === "valid"` 判活。`gemini_ask` 内置 `<5ms` 离线短路，常规直连无需每次先调 `gemini_status`。
- **双入口负载与并发边界**：`gemini-app_bridge` 固定绑定 `pro-1`（`17331`，`concurrency: 1`），若 `pro-1` 存在活动 DOM 任务（`activeDomJobIds`）后续请求会串行排队；无 `gemId` / `notebookIds` / `create_image` / `canvas` 需求一律优先走 `gemini_orchestrator`（5 实例池）。池中长尾任务首次 `gemini_collect(waitMs=55000)` 若仍为 `running`，继续二次 `gemini_collect` 回收即可。
- **已验证避坑清单**：
  - 临时无痕对话统一用 `gemini_ask(isolation="temporary")`（`fast_rpc` 自动删除远端记录）；**勿用** `gemini_new_chat(temporary=true)`（扩展模式实测报 `TEMP_CHAT_UNAVAILABLE`）。
  - 避开旧版 `gemini_send_message`（走 40s+ DOM 回退且会转义下划线）与 `gemini_screenshot`（扩展隐私模式固定返回 `EXTENSION_SCREENSHOT_UNSUPPORTED`）。
  - 读取会话内容优先 `gemini_get_conversation`（`fast_rpc`）；`gemini_open_conversation` 切页瞬间 DOM `turnCount` 可能暂为 `0`。
  - 查询技能与系统 Gem 目录用 `gemini_list_gems` 或 `gemini_gems(action="list")`；`gemini_gems(action="get")` 当前对 `local:*` 与系统 Gem 会报 `GEM_NOT_FOUND`。
  - 清理 MCP 会话用 `gemini_sessions(action="delete", deleteRemote=true)` 或 `sweep_untitled`。
