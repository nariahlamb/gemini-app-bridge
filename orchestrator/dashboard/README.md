# Orchestrator 管理面板（纯静态最小可运行版本）

零构建依赖、无外部网络请求的纯 HTML/CSS/JS 管理控制台，用于查看并操作 Orchestrator 的运行状态快照。

## 目录内容

- `index.html`：面板页面结构（KPI 概览、过滤栏、Tasks/Profiles/Metrics/Stickiness/Faults 视图、JSON 粘贴弹窗）
- `styles.css`：响应式暗色主题布局与状态标签样式（纯原生 CSS）
- `app.js`：状态规范化、渲染、关键字/状态/Profile/故障等级过滤、JSON 导入、API 刷新与任务取消/重试动作
- `sample-state.json`：可直接用于“导入 JSON”测试的示例状态文件

## 功能说明

1. **五类核心视图**
   - **Profiles**：节点 ID、名称、在线状态（online / degraded / offline）、并发占用、权重、Endpoint、Tags
   - **Tasks**：任务 ID、名称、状态、归属 Profile、Sticky Key、耗时/重试次数、错误信息及操作按钮
   - **Metrics**：RPM、成功率、P50/P95 延迟、队列深度、重试率
   - **Stickiness**：Sticky Key 与目标 Profile 的路由绑定、命中次数、TTL 与状态
   - **Faults**：故障码、影响目标、严重等级（critical / warning / degraded）、描述与开始时间
2. **JSON 状态导入**
   - 点击 **导入 JSON** 选择本地 `.json` 文件（如 `sample-state.json`）
   - 或点击 **粘贴 JSON** 在弹窗中直接粘贴状态 JSON 并应用
3. **可配置 API Base 与控制动作**
   - 顶部 **API Base** 输入框支持配置地址（持久化至 `localStorage`，默认 `http://127.0.0.1:8787`）
   - **刷新状态**：依次尝试 `GET <API_BASE>/api/state`、`<API_BASE>/state`、`<API_BASE>/status`
   - **取消 / 重试**：
     - `running` / `queued` 任务可点击 **取消**，向 `POST <API_BASE>/api/tasks/<taskId>/cancel` 发送请求
     - `failed` / `cancelled` 任务可点击 **重试**，向 `POST <API_BASE>/api/tasks/<taskId>/retry` 发送请求
4. **过滤与检索**
   - 支持关键字搜索（匹配任务、Profile、Sticky Key、故障信息）、任务状态筛选、Profile 筛选、故障等级筛选以及一键清空过滤

## 启动方式

任选以下方式之一（无需 `npm install` 或构建步骤）：

1. **直接本地打开**：在浏览器中直接打开 `orchestrator/dashboard/index.html`（内置示例数据即可直接展示与过滤、导入 JSON）。
2. **本地静态 HTTP 服务（推荐，便于联调 API）**：
   ```bash
   python -m http.server 4173 --directory orchestrator/dashboard
   # 然后访问 http://127.0.0.1:4173/
   ```

## 静态 Smoke Test 说明

1. **资源零外链与语法检查**：
   - 检查 `index.html`、`styles.css`、`app.js` 不包含 `http://` / `https://` 外部 CDN/字体引用（仅 `API Base` 默认占位符与示例数据字段除外）。
   - 执行 JS 语法检查：
     ```bash
     node --check orchestrator/dashboard/app.js
     ```
   - 校验 `sample-state.json` 为合法 JSON：
     ```bash
     node -e "JSON.parse(require('fs').readFileSync('orchestrator/dashboard/sample-state.json','utf8'))"
     ```
2. **DOM / 交互冒烟检查（手工或无头浏览器）**：
   - 打开 `index.html`，确认页顶 4 个 KPI 卡片与 5 个面板均正常渲染（默认显示 3 个 Profiles、5 个 Tasks、6 项 Metrics、3 条 Stickiness、2 条 Faults）。
   - 点击 **导入 JSON** 选择 `sample-state.json`（或修改其中一项后用 **粘贴 JSON** 导入），确认顶部数据源标签更新且界面数据同步刷新。
   - 在过滤栏选择状态 `failed`，确认任务列表仅保留 `task-1039` 且“重试”按钮可点击、“取消”按钮禁用；点击 **清空过滤** 恢复全部列表。
   - 修改 **API Base** 为测试地址并点击 **保存配置**，刷新页面后确认输入框保留已保存的地址；点击 **刷新状态** 或任务 **取消 / 重试** 按钮，在浏览器 Network 面板或状态栏反馈中确认请求发往配置的 API Base。
