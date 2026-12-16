# Gemini 网页协作调度器 · 从一个 Chrome 个人资料开始

[中文首页](../README.zh-CN.md) · [English quick start](../README.md#pool) · [Profile 命令参考](PROFILES.md)

先用一个实例完成「配对 → 手动派单 → 取件」，再加第二个实例。**只想手动使用 MCP，做到第 4 步就够了**，不用安装 DSH 或 AGY 钩子。

| 组件 | 负责什么 | 默认位置 |
| --- | --- | --- |
| Chrome 扩展 + 每个实例的 Bridge | 使用对应浏览器个人资料里的 Gemini | 每个实例一个本机端口 |
| 调度服务 | 保存队列、选择实例、提供看板 | [127.0.0.1:17421](http://127.0.0.1:17421/) |
| MCP 入口 | 把客户端的工具调用转给调度服务 | `orchestrator/mcp.mjs`，stdio |
| 可选宿主钩子 | 从匹配的用户请求创建任务、通知取件 | DSH / AGY |

<a id="profile"></a>
## 1. 注册第一个实例

在仓库根目录执行。需要 Node.js 24、npm、Python 3.10+（命令名 `python`）和可用的 Chrome。没有构建过就先跑 `npm ci`、`npm run build`。

调度器默认找 `~/.gemini/mcp-servers/gemini-app-mcp/dist/index.js`。如果按首页克隆到了其他位置，先在**当前终端**设置入口。两种写法选一种：

```powershell
# PowerShell
$env:GEMINI_BRIDGE_DIST = (Resolve-Path ./dist/index.js).Path
```

```sh
# macOS / Linux
export GEMINI_BRIDGE_DIST="$PWD/dist/index.js"
```

在已登录 Gemini 的 Chrome 内打开 `chrome://version`，读取「个人资料路径」末尾的目录名，例如 `Profile 1` 或 `Default`。它不是右上角的昵称。替换下面的示例值，选一个未占用的端口：

```sh
node orchestrator/profiles.mjs setup --id work --chrome "Profile 1" --port 18823 --weight 1 --caps Neon,Hydrogen
node orchestrator/profiles.mjs check --id work
```

首次注册只写本机注册表，不代你打开 Chrome。记下 `pairingFile` 路径；静态检查应显示 `installed: true`、`enabled: false`。已注册就用 `node orchestrator/profiles.mjs list` 查看，不重复 setup。

## 2. 在对应的 Chrome 里配对

1. 用 `chrome://extensions` → 开发者模式 → 加载已解压的扩展程序，选择仓库的 [extension/](../extension/)。**目录中不能带单实例的 `local-config.json`**。已跑过单实例 setup 的，另复制一份不含该文件的扩展目录，仅供池使用。不要覆盖原来的单实例配置。
2. 执行下方在线检查，它会按需启动该实例的 Bridge。首次尚未配对，出现 `connected: false` 或退出码 1 并不意外。确认上一步显示的 `pairingFile` 已生成。
3. 点扩展弹窗的 **Import bridge.json**，选择该实例的配对文件，核对端口并保存。不要复制密钥到聊天里。
4. 再执行同一条在线检查。只在 `connected: true` 且人工确认登录账号正确后启用。

```sh
node orchestrator/profiles.mjs check --id work --online
```

```sh
node orchestrator/profiles.mjs enable --id work
node orchestrator/profiles.mjs list
```

要加第二个实例，换一个 `id`、Chrome 目录名和端口，再走上述步骤。每个实例有自己的配对与会话文件。停用用 `node orchestrator/profiles.mjs disable --id work`，不会删除历史或强制退出浏览器。

<a id="policy"></a>
## 3. 只授权要用的工作区

新建本机文件 `~/.gemini/orchestrator/policy.json`，已有文件先备份再合并。把示例路径换成**实际存在的项目根目录**，Windows 可用正斜杠。不要在仓库里创建这个文件。

```json
{
  "roots": ["D:/projects/demo"],
  "mode": "maximize",
  "limit": 2
}
```

- 没有授权目录时，默认不能派单。`workspace` 解析后的真实目录必须与某个根一致，父目录授权不会自动包含所有子项目。失效路径也会影响策略加载。
- `limit` 是全局并发数（1–4），每个实例同时只做一件事。改成 4 不会把一个实例变成四个。
- `mode: "off"` 停止新派单，包括手动派单。面板里的「暂停派单」阻止队列启动新任务，不会撤回已经发出的内容。**只想手动派单，保持策略启用、不装钩子即可。**

## 4. 接入 MCP，手动跑完一条任务

将以下条目合并到客户端的 MCP 配置中。两个绝对路径都要换。通用客户端用 `cli`，DSH 用 `dsh`，AGY 用 `agy`。准备使用第 5 步安装器的，不要提前在目标宿主重复注册同名服务。

```json
{
  "mcpServers": {
    "gemini_orchestrator": {
      "command": "node",
      "args": ["D:/tools/gemini-app-bridge/orchestrator/mcp.mjs", "cli"],
      "env": { "GEMINI_BRIDGE_DIST": "D:/tools/gemini-app-bridge/dist/index.js" }
    }
  }
}
```

重载 MCP。入口会尝试拉起本地服务，已运行则复用。**真正启动服务的那个进程**要能找到 Node、`python` 和构建入口；终端里设的变量不一定能被桌面客户端继承。要看启动报错，可以在尚未启动服务时，从第 1 步的终端运行 `node orchestrator/server.mjs`。不要重复启动占用同一端口的服务。

打开 [看板](http://127.0.0.1:17421/)，等待一次健康刷新（约 15 秒），或在客户端调用 `gemini_policy` 和 `gemini_metrics`，确认授权根数量和实例 `online`。看板里的 5h / 7d 是本机调用次数，不是官方配额。

**先试不带文件的任务。** 在 MCP 客户端调用 `gemini_delegate`，不是把下面的 JSON 粘到终端：

```json
{
  "workspace": "D:/projects/demo",
  "session": "demo-01",
  "lane": "sources",
  "key": "sqlite-01",
  "role": "research",
  "model": "Neon",
  "prompt": "查 Node.js 官方文档：node:sqlite 从哪个版本开始提供？给出原文链接。"
}
```

检查返回的 `tasks[0]`。有 `error` 就先处理错误，有 `id` 才算入队。然后在**同一宿主**调用 `gemini_collect`，替换下面的任务 ID：

```json
{
  "id": "REPLACE_WITH_TASK_ID",
  "workspace": "D:/projects/demo",
  "session": "demo-01",
  "waitMs": 55000
}
```

- `queued` / `running`：保留原 ID，稍后继续取。`completed`：读 `result`，纯文本任务看 `result.summary`。用 `gemini_task_status` 查状态，`gemini_task_cancel` 请求取消。
- 同一问题重试提交时，参数和 `key` 不变可去重。追问用新 `key`，保留 `session` 与 `lane`。新会话换 `session`。批量入口 `gemini_delegate_batch` 接收 `tasks` 数组，最多 20 项，逐项检查错误。
- 并行任务用不同 `lane`，还得有多个空闲实例。同一路会绑定实例，原实例离线时不会随意换号继续上下文。池模型支持 `Neon` 和 `Hydrogen`。指定 Gem、NotebookLM、图片、Canvas 或旧对话请另配直连。
- `quota` / `uncertain`：先核对额度或远端是否已经执行，再从面板确认，必要时重试。不要直接发一份新的。

<a id="patch"></a>
### 可选：生成候选补丁

先在本机检查要提交的文件，例如 `python integrations/antigravity-plugin/cli.py redact-check src/format.js`。确认内容可以外发后，用下面的参数替换上面的委派示例。路径相对工作区，示例文件要实际存在。

```json
{
  "workspace": "D:/projects/demo",
  "session": "demo-01",
  "lane": "format",
  "key": "format-01",
  "role": "implementation",
  "prompt": "给格式化函数补上空输入处理，保持导出接口不变。",
  "files": ["src/format.js"],
  "writeScope": ["src/format.js"],
  "checks": ["node-check", "no-conflict-markers"]
}
```

`files` 决定发哪些文件，`writeScope` 限定允许返回的候选路径。取件后检查 `result.artifacts` 指向的候选文件、补丁和报告；人工审阅后再应用并运行项目测试。可选预设为 `node-check`、`json-parse`、`no-conflict-markers`、`sha256`。它们不执行你的业务测试。

<a id="hosts"></a>
## 5. 可选：让 DSH 与 AGY 自动派单

**这个安装器会同时修改两个宿主的本机配置。** 仅需要一个普通 MCP 入口就停在第 4 步。开启钩子后，获准工作区里匹配规则的用户文本可能自动发给 Gemini，不自动附带项目文件。不要在含敏感信息的工作区开启自动派单。

1. 先备份两边配置，运行 `node orchestrator/hosts/install.mjs dry-run` 查看目标路径。预演只列目标，不等于已安装。安装器不会替你写入 `GEMINI_BRIDGE_DIST`；非默认目录要让宿主继承它，或从已设置该变量的终端先启动调度服务。
2. 确认目录、宿主版本、已有服务和钩子无冲突后，才运行 `node orchestrator/hosts/install.mjs apply`。重启 DSH，在 AGY 新开会话。安装后不要移动仓库。附带的 [DSH 技能](../integrations/dsh/skills/gemini-app-bridge/SKILL.md) 需单独按宿主约定安装，钩子安装器不复制它。
3. 看到 `[GMO]` 通知，用 `gemini_collect` 传通知里的 `id` 和 `ticket` 取件，不要重复委派，也不要公开 ticket。手动任务仍然用原来的工作区和会话标识。
4. 回滚使用 `node orchestrator/hosts/install.mjs rollback`。若配置已被其他程序改动，先核对差异。回滚不会删除本机任务或配对数据。

`hosts/direct.mjs` 是旧版双宿主直连迁移工具，要求已存在特定配置及端口 17331 的 `pro-1` 实例，不是通用安装步骤。只有以前应用过该迁移，才在回滚安装器前先执行 `node orchestrator/hosts/direct.mjs rollback`。

<a id="image-pool"></a>
## 可选：直连临时生图使用已配对的 Profile

1. 确认每个实例已启用、在线，且都允许接收提示词与参考文件。把 `"imagePool": ["work", "art"]` 合并进上面的本机策略，替换为真实 ID，第一项是协调实例。升级后先等任务结束，再重启旧版桥接后台。
2. 保留调度器，在客户端的 `mcpServers` 下增加直连入口。替换端口、仓库入口和协调实例配对文件的绝对路径。不要粘贴配对文件内容。

~~~json
{
  "gemini_app_bridge": {
    "command": "node",
    "args": ["D:/tools/gemini-app-bridge/dist/index.js", "--connect"],
    "env": {
      "GEMINI_DRIVER": "extension",
      "GEMINI_EXTENSION_PORT": "18823",
      "GEMINI_BRIDGE_CONFIG_PATH": "D:/example/.gemini/orchestrator/bridge-work/bridge.json"
    }
  }
}
~~~

3. 确认直连 `gemini_status` 返回 `imagePool`。用 `gemini_ask` 传 `feature: "create_image"`、`isolation: "temporary"` 和绝对路径 `downloadImagesDir`，输入和输出放在同一授权根下。指定账号、会话、Gem、NotebookLM、保留历史或内联图片仍走原实例。
4. 用 `gemini_poll` 查同一个 `img_` 主号，`attempts` 记录每次的实例和子号。只有明确的生图额度拒绝才会自动换实例，超时或下载失败不重发。全部冷却时后台按 1、2、4、6 小时退避，最多等 48 小时。`nextCheckAt` 是下次尝试时间，不代表官方确认恢复。可用 `action: "cancel"` 取消。

生图冷却保存在调度器数据目录的 `image-cooldown.json`，只存实例、子任务号和退避信息。主任务在内存中，重启后先核对输出目录。

## 本地数据和离线验证

`~/.gemini/orchestrator/` 保存注册表、策略、各实例配对文件、SQLite 队列、任务正文、候选文件和备份。不要把整个目录交给别人。恢复源码后要重新授权、配对；Git 不包含这些数据。调度器会优先调用本机已安装的 AGY 脱敏 CLI，没有时回退到仓库随附版本。扫描失败会阻止发送，但扫描不替代人工判断。

```sh
node --test orchestrator/*.test.mjs orchestrator/hosts/tests/*.test.mjs
```

这组测试用临时目录、模拟 Worker 和本机回环服务。`live-check.mjs` 和 `pool-check.mjs` 面向真实服务，不是离线验收的一部分。
