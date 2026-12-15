# Chrome 池与专用功能

普通任务按技能正文执行。调研用 research，诊断用 debug，二审用 review，日志用 logs，写作用 writing，设计用 design，测试用 test。自动通知只包含任务引用。

## 专用能力

只有任务明确依赖账号资源或专用功能时调用兼容入口 gemini_ask。普通问答和调研使用池。显式 Gem 传短 slug（`gemId`），NotebookLM 传 `notebookIds`，生图传 `feature="create_image"` 与 `downloadImagesDir` 并核对 `savedImages`。长任务 `wait=false` 后用 `gemini_poll` 有界回收。`saveToFile` 保存文本报告，需要读取全文。`pro-1` 并发为 `1`，避免向同一 `pro-1` 同时并发多条 `gemini_ask`；查看本地或系统 Gem 目录用 `gemini_list_gems`（`gemini_gems(action="get")` 不解析 `local:*` 与预置 Gem）。不可用时报告缺失的专用能力，不自动切换账号。

| `gemId`（slug） | 推荐 `model` | 适用场景与配合规范 |
| :--- | :--- | :--- |
| `agy-local-architect` | `Neon` | 配合 `cli_windows.py pack-context` 吞下目录树与关键源码，做 1M 上下文根因诊断与手术式补丁起草 |
| `agy-log-compactor` | `Hydrogen` | 吞下海量单测失败日志、编译堆栈或长文档，压缩成 ≤40 行结构化故障坐标简报 |
| `agy-memory-distiller` | `Neon` | 工作区记忆大总结（去重合并 `复现: Nx`、`MEMORY.md <= 80` 行、提出归档建议） |
| `agy-evidence-scout` | `Neon` | 外网一手源深水考据（配合 `includeSources: true`，优先英文一手文档/GitHub/arXiv/HN） |
| `agy-code-auditor` | `Neon` | 左右脑异构代码与架构二审（P0/P1/P2 缺陷 + Windows 11 路径/编码/Job Object 专查） |
| `agy-prose-critic` | `Neon` | 去 AI 味毒舌盲审（知乎图文、长文、B 站口播脚本，只输出病症与原句引文，不代改正文） |
| `agy-continuity-checker` | `Neon` | 配合 `notebookIds`（NotebookLM）对长篇网文或角色卡/世界书做时间线与设定吃书核查 |
