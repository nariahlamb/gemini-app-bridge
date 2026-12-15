# Gemini 网页协作调度器（源码快照）

此目录与仓库根目录的 Bridge 和 Chrome 扩展配套使用。只备份程序、通用角色和静态示例，不含浏览器资料、账号、配对密钥、主机配置、任务、数据库或安装回滚副本。恢复后需要重新登录和配对。只使用单实例 Bridge 可跳过本目录。

## 从干净的检出恢复

1. 在仓库根目录使用 Node.js 24 和 Python 3.10+（命令名为 python）。执行以下命令。最后一条使用模拟 Worker、临时目录和回环服务，不要求已登录的浏览器。

   ~~~sh
   npm ci
   npm run build
   npm run check
   npm test
   node --test orchestrator/*.test.mjs orchestrator/hosts/tests/*.test.mjs
   ~~~

2. 默认安装位置是 `~/.gemini/mcp-servers/gemini-app-mcp`。若在其他位置检出，将 `GEMINI_BRIDGE_DIST` 设为本仓库构建出的 `dist/index.js` 绝对路径，确保启动调度器的宿主也能读到。调度器优先使用本机已安装的 AGY 脱敏 CLI，未安装时使用仓库随附版本。任一检查失败都停止派单。
3. 在 Chrome 中加载本仓库的 `extension/`，勿将其他实例的本地配置带入。先按 [Profile 手动配对](PROFILES.md) 注册一个实例并检查连接。用 `node orchestrator/server.mjs` 启动独立服务（已由 MCP 拉起时不要重复启动），打开 [本地面板](http://127.0.0.1:17421/)。
4. 在本机 `~/.gemini/orchestrator/policy.json` 指定允许的项目目录。以下路径需要替换为实际存在的绝对路径。不要将该文件提交到仓库。启用后匹配的用户文本可能会发往 Gemini；手动附件需另行指定并预检。

   ~~~json
   {"roots":["/absolute/path/to/project"],"mode":"maximize","limit":2}
   ~~~

## 可选的宿主接入

- 仅需 MCP 时，客户端用 Node 启动本目录下的 `mcp.mjs`，参数为 `dsh` 或 `agy`；脚本使用绝对路径。DSH 技能在 [integrations/dsh](../integrations/dsh/skills/gemini-app-bridge/SKILL.md)，AGY 插件在 [integrations/antigravity-plugin](../integrations/antigravity-plugin/)。跨平台入口为 `cli.py`；另存的 `cli_windows.py` 是 Windows 版运维快照，使用 PATH 查找 Node，保留原版默认安装目录约定。
- 同时安装两个宿主的钩子前，先运行 `node orchestrator/hosts/install.mjs dry-run` 核对目标。确认宿主版本及目录结构匹配并另行备份配置后，才运行同一命令的 `apply` 模式。安装后不要移动仓库。撤销使用 `rollback`；遇到版本冲突会拒绝覆盖。
- `hosts/direct.mjs` 是可选的旧直连迁移，仅适用于已存在对应双宿主配置且已启用 pro-1（端口 17331）的环境。若用过它，先回滚直连，再回滚安装。存在池注册表时，CLI 会拒绝单实例的 onboard、reload 等操作。
- `live-check.mjs` 和 `pool-check.mjs` 面向真实服务，不属于离线测试。任务正文和候选文件保存在本机，不能依靠本仓库找回。
