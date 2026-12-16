# Gemini App Bridge

**Use Gemini Web from your MCP client, with the Chrome profile you already use.** Start with one browser extension. Add the local orchestrator when you want a queue, parallel tasks and a dashboard.

[**简体中文 · 安装与使用**](README.zh-CN.md) · [Multi-profile setup](#pool) · [Security](SECURITY.md) · [MIT](LICENSE)

[![CI](https://github.com/nariahlamb/gemini-app-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/nariahlamb/gemini-app-bridge/actions/workflows/ci.yml)

Suppose you're checking a migration. You want one conversation to look up the release notes and another to turn a failure log into a test plan. The orchestrator keeps the two threads separate. You can keep coding, collect both results later and follow up on the original thread. With one profile the requests queue; with two available profiles they can run in parallel.

> Unofficial project, not affiliated with Google. No separate Gemini API key or manual cookie export is required. The bridge and scheduler run locally; **inference does not**. Submitted prompts, files and attachments go to Gemini. Availability, models and usage limits depend on your account and the web app.

## Pick a starting point

| Goal | Use |
| --- | --- |
| Ask a question, generate an image, use a specific Gem, NotebookLM notebook or Canvas | [A. Direct bridge](#direct) · 19 MCP tools |
| Schedule independent tasks, follow up on a thread, review candidate patches | [B. Orchestrator](#pool) · 7 MCP tools |
| Automatically dispatch selected user requests from DeepSeek Harness (DSH) and Antigravity (AGY) | [Optional host hooks](#hosts) after B |

**A and B are alternatives, not two mandatory steps.** A writes a single-instance configuration inside the extension directory. B needs a clean extension directory and separate pairing per profile. The orchestrator does not expose the direct bridge's image, Gem or notebook tools.

## Build once

Use Node.js 24 with npm, Git and Chrome 116+. Verify that you can chat at [Gemini Web](https://gemini.google.com/app). The orchestrator and management CLI also need Python 3.10+; the orchestrator invokes `python` by name.

```sh
git clone https://github.com/nariahlamb/gemini-app-bridge.git
cd gemini-app-bridge
npm ci
npm run build
```

Run the commands below from the repository root. For a pool, [skip directly to B](#pool).

<a id="direct"></a>
## A. Direct bridge

### 1. Generate the local pairing files

```sh
npm run setup
```

For the **Antigravity plugin**, run `npm run setup:agy` **instead**. It includes setup, copies the plugin to `~/.gemini/config/plugins/gemini-app/` and writes the plugin's local MCP configuration. Back up any customizations first. This does not install the orchestrator.

### 2. Load the extension and connect your client

1. Open `chrome://extensions` in the signed-in Chrome profile. Enable **Developer mode**, choose **Load unpacked** and select [extension/](extension/).
2. Merge the `mcpServers` entry printed by setup into your MCP client's configuration. AGY plugin users can restart the host instead of adding a second entry. The popup may say **Disconnected** until the client launches the server. The `--connect` argument starts the local daemon on demand, normally on port `17321`.
3. Reload MCP or restart the client and start a new conversation. Use an absolute path to Node if your client cannot find it.

<details>
<summary>Generic JSON and Codex TOML examples</summary>

Replace the example paths. Windows JSON accepts forward slashes.

```json
{
  "mcpServers": {
    "gemini-app": {
      "command": "node",
      "args": ["D:/tools/gemini-app-bridge/dist/index.js", "--connect"],
      "env": { "GEMINI_DRIVER": "extension" }
    }
  }
}
```

Codex `~/.codex/config.toml`:

```toml
[mcp_servers.gemini-app]
command = "node"
args = ["/absolute/path/to/gemini-app-bridge/dist/index.js", "--connect"]
env = { GEMINI_DRIVER = "extension" }
```

</details>

### 3. Check the round trip

Ask your agent:

> Call `gemini_status` with `{"ensureOpen":false}`. If both `diagnostics.extensionConnected` and `zeroTabReady` are true, call `gemini_ask` and ask it to reply with just “connected”. If it returns a job ID, use `gemini_poll` to collect that job.

A registered tool is not proof of a browser connection, and a connected extension is not proof the account can answer. Complete any sign-in or human verification in Chrome.

### What to try next

| Task | Parameters for `gemini_ask` |
| --- | --- |
| Research a question | Set `includeSources: true` and ask for primary links. Verify the sources yourself. |
| Follow up | Reuse a `sessionKey`. For a one-off, use `isolation: "temporary"` without a session key or conversation ID. |
| Generate an image | Set `feature: "create_image"` and an absolute `downloadImagesDir`. Check `savedImages` when complete. |
| Ground an answer in a notebook | Call `gemini_list_notebooks` first, then pass the selected `notebookIds`. |
| Collect a long report | Use `wait: false` and poll by `jobId`. Use `saveToFile` for Markdown, not images. |

The direct bridge defaults to `Neon`; choose `Hydrogen` for lighter work. Match the extension's Pro/Ultra setting to your actual subscription. Some actions run in the background, while opening an existing conversation may still need page interaction.

<details>
<summary>All 19 direct tools and optional cloud skills</summary>

| Purpose | Tools |
| --- | --- |
| Jobs | `gemini_ask`, `gemini_poll`, `gemini_sessions` |
| Diagnostics | `gemini_status`, `gemini_usage`, `gemini_wait_for_ready`, `gemini_screenshot` (Playwright/CDP only) |
| Models and resources | `gemini_list_models`, `gemini_select_model`, `gemini_list_gems`, `gemini_gems`, `gemini_list_notebooks`, `gemini_tasks` |
| Conversations | `gemini_list_conversations`, `gemini_get_conversation`, `gemini_open_conversation`, `gemini_new_chat`, `gemini_send_message`, `gemini_stop_generation` |

The [seven role templates](integrations/antigravity-plugin/gems/agy-gems.json) are optional. Preview them without writing to your account:

```sh
python integrations/antigravity-plugin/cli.py sync-gems --dry-run
```

Only run `npm run sync-skills` if you want to update your cloud skills. Standalone `npm run onboard` reloads the connection, checks status and attempts a cloud sync. It is not required for ordinary chat and is disabled when the pool registry exists.

</details>

<a id="pool"></a>
## B. Orchestrator

### 1. Pair one profile first

The default bridge entry is `~/.gemini/mcp-servers/gemini-app-mcp/dist/index.js`. For any other checkout, set `GEMINI_BRIDGE_DIST` in the terminal where you run these commands **and** in the process that starts the scheduler.

```powershell
# PowerShell
$env:GEMINI_BRIDGE_DIST = (Resolve-Path ./dist/index.js).Path
```

```sh
# macOS / Linux
export GEMINI_BRIDGE_DIST="$PWD/dist/index.js"
```

Open `chrome://version` and use the last directory name in **Profile Path**, not the display name. Substitute an unused port and your actual profile directory:

```sh
node orchestrator/profiles.mjs setup --id work --chrome "Profile 1" --port 18823 --weight 1 --caps Neon,Hydrogen
node orchestrator/profiles.mjs check --id work
```

Expect `installed: true` and `enabled: false`. Note the `pairingFile` path. In that profile, load [extension/](extension/) unpacked in Developer mode. **Do not use a directory containing `local-config.json`**. If you already use A, make a separate copy of the extension without that file.

```sh
node orchestrator/profiles.mjs check --id work --online
```

The first check can exit with code 1 before pairing. Choose **Import bridge.json** in the extension popup and select this profile's pairing file. Save, repeat the online check and confirm both `connected: true` and the intended account before enabling the profile:

```sh
node orchestrator/profiles.mjs enable --id work
node orchestrator/profiles.mjs list
```

Use a different ID, port and Chrome directory for each additional profile. To stop assigning work, use `node orchestrator/profiles.mjs disable --id work`.

### 2. Authorize a workspace and register the server

Create or merge `~/.gemini/orchestrator/policy.json` **outside the repo**. Use an existing absolute project root. The resolved workspace must match the authorized directory, not merely a directory below it. No roots are authorized by default.

```json
{"roots": ["D:/projects/demo"], "mode": "maximize", "limit": 2}
```

Merge the following entry into your MCP client and replace both paths. Use `cli` for a generic client, `dsh` or `agy` for the respective host. Do not register the same service twice if using the optional installer below.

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

Reload the client. The MCP entry starts or reuses the local service. Visit the [dashboard](http://127.0.0.1:17421/) or call `gemini_policy` and `gemini_metrics`. Allow about 15 seconds for a health refresh. Look for an authorized root and an online profile. The 5h/7d counters are local calls, not official remaining quota.

### 3. Submit, then collect

Call `gemini_delegate` from your MCP client:

```json
{
  "workspace": "D:/projects/demo",
  "session": "demo-01",
  "lane": "sources",
  "key": "sqlite-01",
  "role": "research",
  "model": "Neon",
  "prompt": "When did Node.js introduce node:sqlite? Link the official documentation."
}
```

Check `tasks[0].error` first. Use `tasks[0].id` in `gemini_collect` from the same host:

```json
{
  "id": "REPLACE_WITH_TASK_ID",
  "workspace": "D:/projects/demo",
  "session": "demo-01",
  "waitMs": 55000
}
```

- For `queued` or `running`, collect the same ID later. Read `result.summary` on completion for text-only tasks. Use `gemini_task_status` to inspect and `gemini_task_cancel` to request cancellation. Direct `gemini_poll` takes a different kind of ID.
- For follow-ups, reuse the same workspace, session and lane but supply a **new key**. Retrying identical arguments with the same key deduplicates the request. `gemini_delegate_batch` accepts up to 20 entries in `tasks`. Separate lanes can run concurrently when multiple profiles are free. One task runs per profile; the global limit is 1–4.
- The pool supports `Neon` and `Hydrogen`. For candidate patches, list relative input `files` and allowed output paths in `writeScope`. Available checks: `node-check`, `json-parse`, `no-conflict-markers`, `sha256`. Inspect `result.artifacts` and test locally. Candidates do **not** overwrite the workspace. [Example request](orchestrator/README.md#patch).

<a id="hosts"></a>
### Optional: DSH and AGY hooks

Manual MCP use needs no hooks. The optional installer changes **both** hosts. Back up both configurations and preview with `node orchestrator/hosts/install.mjs dry-run`. If the paths match, no duplicate registration exists and you want automated dispatch, run `node orchestrator/hosts/install.mjs apply`. Restart DSH and open a new AGY session. Do not move the checkout after installation. Use `node orchestrator/hosts/install.mjs rollback` to revert the managed changes.

With hooks enabled, matching user text in authorized workspaces can be sent to Gemini automatically; project files are not attached automatically. For a `[GMO]` notice, collect the existing task using its `id` and private `ticket`. Do not send a duplicate. See the [host guide](orchestrator/README.md#hosts) for optional skills and legacy migration.

### Optional: temporary image downloads across profiles

Off by default. Add `"imagePool": ["work", "art"]` to the local scheduler policy. List only paired profiles authorized to receive the prompt and reference files. The first coordinates the pool. Keep the orchestrator running and register a direct bridge with `node /absolute/path/to/dist/index.js --connect`, setting `GEMINI_EXTENSION_PORT` and `GEMINI_BRIDGE_CONFIG_PATH` to that profile's port and absolute pairing file path. Restart idle daemons after upgrading. Check for `imagePool` in `gemini_status`.

Use temporary `create_image` with an absolute `downloadImagesDir`. All paths must share one authorized root. Eligible profiles rotate; only explicit image quota refusals trigger failover, not ambiguous responses or download errors. Pinned sessions and inline images stay direct.

Use `gemini_poll` with the same `img_` parent ID. Inspect `attempts` for child IDs. While `waiting_quota`, the daemon waits up to 48 hours; `nextCheckAt` is a retry estimate, not a confirmed reset. Cooldowns survive restarts, pending jobs do not. Check existing outputs before resubmitting.

## Troubleshooting and tests

- **Disconnected:** check the active Chrome profile, pairing file, port and absolute paths. The browser must be running. In standalone mode the popup can import the file printed by setup.
- **Workspace disabled / queued:** check the exact authorized root, pause state, available profiles and lane binding. A desktop app may not inherit your terminal's environment. To diagnose startup, run `node orchestrator/server.mjs` only if the service is not already running.
- **Quota or uncertain:** verify the account's availability or the original task before retrying. Pause stops new work; it cannot recall submitted content.
- **Local data:** pairing files, prompts, job records and candidate files under `~/.gemini/orchestrator/` are private. Do not publish them. Review inputs before sending them; automated scans are not a guarantee. Respect service terms and usage limits.

Browser tests need working Chrome or Playwright Chromium (`npx playwright install chromium`).

```sh
npm run check
npm run build
npm test
node --test orchestrator/*.test.mjs orchestrator/hosts/tests/*.test.mjs
```

Based on [Xhhemoing/gemini-app-mcp](https://github.com/Xhhemoing/gemini-app-mcp). Distributed under the [MIT license](LICENSE). Thanks to the [LINUX DO](https://linux.do) community for the feedback and discussion.
