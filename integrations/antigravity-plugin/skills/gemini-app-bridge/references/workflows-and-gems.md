# Gemini App Quota Bridge 协同配方与 Native Skills（`/skills`）手册

> 本文档是 `gemini-app-bridge` 技能的进阶参考，记录 5 大 AGY 专属 Gemini 4 Native Skills（`/skills`）与本地工作流的分工边界、标准 JSON 调用模板与架构隔离红线。

## 1. 为什么在 Gemini App 侧使用 Native Managed Skills（`/skills`），且绝不碰全局 Saved Info？

- **2026-12 Gemini 4 架构演进**：Gemini 4 Web 已将用户自定义 `/gems` 演进为与 Antigravity / Claude Skills 同构的 **Native Managed Skills（`/skills`，`SKILL.md` + Scotty `agent_skills`）**，支持零标签页全量管理（`cCSu7`/`SMuXte`/`pdelZc`/`SL49ud`）。
- **该加的（高收益、零污染）**：
  1. **5 大 AGY 专属 Native Skills**（默认 **`enabled: false`**，不自动侵入你的日常网页聊天；由 AGY 通过 `gemId="<slug>"` 随用随挂 + 用完自动删临时会话，避免每次在 prompt 里重复塞千字系统规范）。
  2. **NotebookLM 知识库（`notebookIds`）**：把超大 PDF / 论文集 / API 手册 / 长篇设定集托管到云端 RAG，零上下文消耗调用。
  3. **云端定时哨兵（`gemini_tasks`）**：定时外网追踪任务放 Google 云端执行，电脑休眠关机也不掉线。
- **绝不能碰的（高危反向负优化）**：
  - **禁止向 Gemini 全局 Saved Info / Memories 写入任何 AGY 规则**——全局记忆对所有聊天强制生效，会永久污染你的私人日常网页问答、让不同工程项目互相串味，并彻底破坏“左右脑异构盲审”的独立性。

## 2. 本地工作流 vs Gemini App 远端分工矩阵

| 场景 | 交给 Gemini App（省 AGY 额度） | 留在本地 AGY 执行（强边界） |
| --- | --- | --- |
| **记忆大总结** | `agy-memory-distiller` (`Carbon`) 生成合并与去重草案 | 本地快照备份、行数/流失率门禁校验、回滚与落盘 |
| **深水多源调研** | `agy-evidence-scout` (`Neon` + `Carbon` 并发) 一手源检索 | 离线回退检索、本地代码与报告整合落盘 |
| **代码与架构二审** | `agy-code-auditor` (`Carbon`) 异构盲审输出 P0/P1/P2 | 本地源码只读核对、实际改代码与跑测试/构建验证 |
| **长文去 AI 味盲审** | `agy-prose-critic` (`Carbon`) 只报病症与原句坐标 | 最终撰稿、人工定调与发布门禁 |
| **超长文档/设定连续性** | `agy-continuity-checker` (`Carbon`) + `notebookIds` 查冲突 | 主线编写与终审确认 |
| **配图与视觉资产** | `create_image` + `downloadImagesDir` 随手出草图/占位图 | 精细视觉 QC、格式压缩与透明抠底 |

## 3. 五大高频标准调用模板

### 模板 A：记忆大总结蒸馏（先本地备份，再远端蒸馏）

```json
{
  "tool": "gemini_ask",
  "arguments": {
    "model": "Carbon",
    "gemId": "agy-memory-distiller",
    "prompt": "请合并去重以下工作区记忆，严控 MEMORY.md <= 80 行：\n\n<MEMORY.md>\n...\n</MEMORY.md>\n\n<LEARNINGS.md>\n...\n</LEARNINGS.md>",
    "wait": true,
    "timeoutMs": 360000
  }
}
```

### 模板 B：深水区一手信源考据（异步落盘 + `gemini_poll` 批轮询）

```json
{
  "tool": "gemini_ask",
  "arguments": {
    "feature": "default",
    "model": "Neon",
    "gemId": "agy-evidence-scout",
    "includeSources": true,
    "prompt": "调研 2026 年主流本地 MCP 架构与浏览器桥接方案的一手仓库、性能实测与安全边界。",
    "saveToFile": "./research-report.md",
    "wait": false,
    "timeoutMs": 360000
  }
}
```
> 提示：发起后严禁 `sleep` 空等；可同时并发发起一条 `Carbon` 反方挑刺任务，再用 `gemini_poll(jobIds=[id1, id2], waitMs=30000)` 批量回收，最后 `read_file` 读取落盘全文。

### 模板 C：左右脑异构代码/安全二审（上传前先跑 `redact-check`）

```bash
python ~/.gemini/config/plugins/gemini-app/cli.py redact-check ./src
```
```json
{
  "tool": "gemini_ask",
  "arguments": {
    "model": "Carbon",
    "gemId": "agy-code-auditor",
    "files": ["./src/target.ts"],
    "prompt": "请按 P0/P1/P2 审计这份实现中的并发竞态、错误吞没、安全边界与跨平台路径陷阱。",
    "wait": true,
    "timeoutMs": 300000
  }
}
```

### 模板 D：NotebookLM 设定集 / 长文档连续性核查

```json
{
  "tool": "gemini_ask",
  "arguments": {
    "model": "Carbon",
    "gemId": "agy-continuity-checker",
    "notebookIds": ["<notebook-id-from-gemini_list_notebooks>"],
    "prompt": "核查以下新章节草稿是否与已挂载设定集中的时间线、知情权或数值规则矛盾：\n\n...",
    "wait": true,
    "timeoutMs": 300000
  }
}
```

### 模板 E：云端每日定时哨兵（`gemini_tasks`）与生图落盘

```json
{
  "tool": "gemini_tasks",
  "arguments": {
    "action": "create",
    "title": "AGY 每日外网硬核 AI 与开源异动雷达",
    "prompt": "检索过去 24 小时 GitHub、Hacker News 与官方工程博客中关于 AI Agent、MCP 与模型发布的一手更新，每条附直链与关键指标。",
    "unit": "day",
    "interval": 1,
    "hour": 8,
    "minute": 30,
    "timeZone": "Asia/Shanghai",
    "model": "Carbon",
    "autoConfirm": true
  }
}
```

```json
{
  "tool": "gemini_ask",
  "arguments": {
    "feature": "create_image",
    "model": "Neon",
    "prompt": "Clean minimal isometric architecture diagram on bright white background...",
    "downloadImagesDir": "./assets/generated",
    "wait": true,
    "timeoutMs": 180000
  }
}
```
