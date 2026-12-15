---
name: gemini-app-bridge
description: Gemini 网页协作。优先用 gemini_orchestrator 的 Chrome 池取件和派单，按需访问指定 Gem、NotebookLM 和生图。
---

# Gemini Web 生图

1. 单次生图直接调用 `tools.mcp__gemini_app_bridge__gemini_ask({prompt, feature:"create_image", model:"Neon", isolation:"temporary", wait:true, timeoutMs:180000, downloadImagesDir})`。传入提示词和本地绝对输出目录。临时会话省略 sessionKey、conversationId 和 keepInHistory。首选同步提交；新版桥接也支持新建 create_image 任务异步下载，须按原 jobId 取件。指定旧对话可能走网页操作，Chrome 最小化时附件提交仍可能失败。
2. 如果返回进行中的 jobId，用 gemini_poll 跟进原任务。超时或提交状态不明时先查原任务，避免重复生图。
3. 确认 job.status 为 completed，按 job.response.savedImages 里的路径打开图片并核对内容。无可读图片时报告失败原因和可选方案，未经用户同意不要改用手绘 SVG、Canvas 或 Python 绘图代替生成图。

# Chrome 池任务

DSH 在 run_code 里调用 tools.mcp__gemini_orchestrator__ 加下列工具名。解析 structuredContent 或 content 中的 JSON。

1. 只使用宿主本轮提供的 [GMO] 通知。用 gemini_collect({id,ticket,waitMs:55000}) 取自动任务，ticket 不写进答复或日志。queued、running 时继续独立工作，依赖结果时有界等待。completed 后读取 result，再核查原始证据。
2. 无对应任务时用 gemini_delegate({workspace,session,key,prompt,role,lane})。workspace 是绝对目录，session 在本会话内稳定，key 对同一请求不变。连续任务沿用 lane，独立任务另取 lane。返回 tasks 数组，逐项检查 error。手动任务用 gemini_collect({id,workspace,session,waitMs:55000})。批量用 gemini_delegate_batch({tasks})，最多 20 项。
3. 自动任务只有用户文本。需要源码时明确列出 files 相对路径，先运行本机 Gemini 插件的 cli.py redact-check，排除凭据、隐私和非任务文件。生成候选时用 role=implementation，限定 writeScope 和 checks，在本地复查实际差异、构建和测试。静态验收不代表已改源文件。
4. gemini_policy 查看模式与角色，gemini_metrics 查看队列和实例健康。quota 或 uncertain 先核对原任务，避免重复提交。用户要求仅本地或禁止外发时使用宿主本地能力。

专用能力和 Gem 角色见 references/workflows-and-gems.md。兼容工具固定使用 pro-1。
