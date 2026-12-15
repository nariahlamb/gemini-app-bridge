# Chrome Profile 手动配对（Node 24）

完整流程见[调度器安装指南](README.md)。在仓库根目录执行。先构建本仓库的 Bridge，并准备不含单实例配置的 Chrome 扩展目录。默认入口为 `~/.gemini/mcp-servers/gemini-app-mcp/dist/index.js`；非标准安装可在当前进程设置 `GEMINI_BRIDGE_DIST` 为本仓库入口的绝对路径。

## 注册并配对

1. 用户手动选定 Chrome Profile，分配空闲本机端口，避开已有 Bridge（通常为 17321）。替换示例中的 Profile 标识和端口。注册只写编排器自己的配置，不启动 Bridge 或浏览器。

   ```sh
   node orchestrator/profiles.mjs setup --id work --chrome "Profile 1" --port 18823 --weight 1 --caps Neon,Hydrogen
   node orchestrator/profiles.mjs check --id work
   ```

   看到 `enabled:false` 和 `installed:true` 后继续。静态检查只验证注册表格式、重复项和入口存在性，不检测端口占用或账号。

2. 仅在准备手动配对时，显式执行：

   ```sh
   node orchestrator/profiles.mjs check --id work --online
   ```

   这会以 `--connect` 连接 Bridge，按需启动本地后台服务，并在 setup 显示的 `pairingFile` 路径生成独立配对文件。首次尚未配对时可能返回 `connected:false` 或退出码 1。若未生成文件，核对安装路径和端口是否被占用，不要借用其他实例的配置。

3. 用户自行在指定 Chrome Profile 打开本仓库的扩展弹窗，选 **Import bridge.json**，通过文件选择器选中上述路径，核对端口并保存连接。不要选共享的默认本地配置，也不要复制或发出配对文件内容。登录和人工验证由用户在浏览器内完成。编排器不读取浏览器资料或代办登录。

4. 重复第 2 步，看到 `connected:true` 后，人工确认弹窗、Profile 和预期账号一致，才启用：

   ```sh
   node orchestrator/profiles.mjs enable --id work
   node orchestrator/profiles.mjs list
   ```

   需要停用时执行 `node orchestrator/profiles.mjs disable --id work`。在线检查只调用 `gemini_status({ensureOpen:false})`，不发送提问、不自动启用。连接成功仅表示扩展在线，不证明账号身份、登录或额度可用。遇到限额请停止并等正常恢复，不切换账号重试。

## 隔离与接口

- `~/.gemini/orchestrator/profiles.json` 是数组，文件缺失时返回空数组。仅注册用户显式提供的条目。一次只运行一个配置写入命令；修改后让调用方重新加载注册表。停用不终止已启动的客户端或本仓库的后台服务。
- `{id,port,chrome,weight,enabled,caps}`：id 为 1–64 位 ASCII 字母、数字、下划线或连字符，首位为字母或数字；port 为 1024–65535 的整数；chrome 是手动配对的 Profile 标识，不传给 Chrome 启动命令；weight 默认为 1 且必须为正数；caps 为字符串数组，新注册默认 `Neon,Hydrogen`。id、端口、Chrome 标识均须唯一。不同 Profile 重复以上步骤，不要共用端口、互换或重用历史 id。
- 每个条目使用 `~/.gemini/orchestrator/bridge-<id>/` 下的 `bridge.json`、`sessions.json`、`cleanup-queue.json`。通过 `GEMINI_EXTENSION_PORT`、`GEMINI_BRIDGE_CONFIG_PATH`、`GEMINI_SESSIONS_PATH`、`GEMINI_CLEANUP_QUEUE_PATH` 指定。配对内容只由Bridge 与扩展处理。
- 从 `worker.mjs` 导入 `connect(profile)`，传入已校验注册表中的启用条目，同步取得客户端。首次 `await client.call(name,args)` 自动完成 MCP 握手，优先返回 structuredContent，否则解析文本 JSON 对象。检查业务字段 `offline`、`ok`、`error`；传输、超时或协议错误会拒绝 Promise。用 `finally { await client.close(); }` 关闭 stdio 客户端；不会关闭独立 daemon 或自动重发请求。
- 离线回归：`node --test orchestrator/worker.test.mjs`。测试使用内存文件系统和模拟 stdio，不需要真实浏览器或配对数据。
