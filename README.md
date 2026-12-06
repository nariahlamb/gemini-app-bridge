# gemini-app-bridge

[![CI](https://github.com/nariahlamb/gemini-app-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/nariahlamb/gemini-app-bridge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](package.json)
[![Version](https://img.shields.io/badge/Version-2.12.0-6366f1.svg)](package.json)
[![Chrome MV3](https://img.shields.io/badge/Chrome%20Extension-MV3-4285F4.svg)](extension/manifest.json)

[简体中文](README.zh-CN.md) | English

A **zero-tab, minimal-permission Gemini Web App MCP bridge + turnkey Antigravity (AGY) plugin** that lets local AI coding agents (Antigravity, Claude Code, Codex, Cursor, Windsurf, etc.) reuse your signed-in **Gemini Web App** subscription (`https://gemini.google.com/app`)—with **no API key**, **no cookie export**, **no Chrome CDP debugging flags**, **zero popups**, **zero focus stealing**, plus **Gemini 4 Native `/skills` cloud sync** and **one-command account switching (`onboard`)**.

> **Disclaimer**: This is an unofficial community tool and is not affiliated with or endorsed by Google. It reuses your local signed-in browser session and non-public Gemini Web endpoints, which Google may change at any time. Intended strictly for personal local development and research—never use it to bypass login, CAPTCHA, rate limits, or Google's Terms of Service.

---

## Highlights (v2.12.0)

- **Zero-Tab by Default**: Prompts, file/directory uploads (small text files `<=64KB` auto-inlined), `create_image` (use `downloadImagesDir` to save images to disk), `gemini_get_conversation`, `gemini_list_notebooks` (`notebookIds`), `gemini_gems` / `gemini_list_gems`, `gemini_tasks`, `gemini_usage`, and `gemini_status` all run directly inside the MV3 Service Worker without opening browser tabs.
- **Gemini 4 Native `/skills` Zero-Tab Lifecycle (`gemini_gems`, new in v2.12)**: Built for the 2026-12 Gemini 4 migration from custom `/gems` to Native Managed Skills (`/skills`). Features pure-JS PKZIP + CRC-32 packaging, Scotty `agent_skills` resumable upload, full `list / get / create / update / upsert / enable / disable / delete` management, display-name/slug resolution (pass `gemId: "agy-code-auditor"` directly), and `enabled: false` cloud hosting so everyday Gemini Web chats stay 100% unpolluted (never touches global Saved Info).
- **Zero-Residue Cleanup & Resilient Long Runs**: One-shot asks default to temporary chats with durable local cleanup (`CleanupQueue`). Defaults to `Carbon` high thinking (420s timeout) and `Neon` (300s timeout); transparently routes legacy `feature: "deep_research"` to zero-tab native search reasoning; retries transient cold-start `get_usage` failures once; supports lock-free parallel `Carbon` + `Neon` runs, 135s sync-to-async handoff, and `GEMINI_AUTH_USER_POOL=0,1` multi-account failover.
- **Turnkey Antigravity Plugin & Cross-Platform CLI (`integrations/antigravity-plugin`)**: Ships 5 ready-to-sync cloud specialist skills (`agy-memory-distiller`, `agy-evidence-scout`, `agy-code-auditor`, `agy-prose-critic`, `agy-continuity-checker`) and a cross-platform Python CLI supporting `health`, `onboard` (one-command Google account switch + cache clear + quota check + 5-skill sync), `sync-gems`, `reload`, and `redact-check`.

```mermaid
flowchart LR
  A["AI Agent (Antigravity / Claude Code / Cursor / Codex)"] -->|"stdio (--connect)"| B["Local Daemon (127.0.0.1:17321)"]
  B <-->|"Loopback WS + Mutual HMAC-SHA256"| C["Chrome / Vivaldi MV3 Service Worker (Zero Tabs)"]
  C <-->|"StreamGenerate / Scotty / batchexecute"| D["gemini.google.com (/app & /skills)"]
```

---

## Prerequisites

- **Node.js `>= 20`**
- **Python `>= 3.10`** (only needed for the optional Antigravity plugin CLI)
- **Chrome / Vivaldi / Edge / Brave** (Chromium 116+) signed in to `https://gemini.google.com/app` (the browser process stays open, no Gemini tab required)

---

## Quick Start (3 Minutes, Cross-Platform)

### 1. Clone & Build

```bash
git clone https://github.com/nariahlamb/gemini-app-bridge.git
cd gemini-app-bridge
npm install --omit=optional   # or `npm install` if you also want Playwright fallback
npm run build
```

### 2. Auto-Pair & Install (Pick One)

- **Antigravity (AGY) users (recommended — pairs bridge + installs plugin + writes machine-local `mcp_config.json`)**:
  ```bash
  npm run setup:agy
  ```
- **Claude Code / Cursor / Codex / Generic MCP clients**:
  ```bash
  npm run setup
  ```

This generates a local 64-char HMAC token in your OS app-data folder (`bridge.json`) and writes the gitignored `extension/local-config.json` for zero-copy pairing.

### 3. Load the Extension

1. Open `chrome://extensions` (or `vivaldi://extensions` / `edge://extensions`) in your signed-in browser.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this repository's `extension/` directory.
4. The extension auto-pairs silently and reports **Connected**.

### 4. Sync the 5 Cloud Specialist Skills (Optional)

```bash
# Initial onboarding or anytime you switch Google accounts:
python ~/.gemini/config/plugins/gemini-app/cli.py onboard

# Switch to a secondary account slot (/u/1) and persist it as default:
python ~/.gemini/config/plugins/gemini-app/cli.py onboard --auth-user 1 --set-default
```

### 5. Register in Generic MCP Clients

**Claude Code CLI**:
```bash
claude mcp add gemini-app -e GEMINI_DRIVER=extension -- node /abs/path/to/gemini-app-bridge/dist/index.js --connect
```

**Cursor (`.cursor/mcp.json`) / Generic MCP JSON**:
```json
{
  "mcpServers": {
    "gemini-app": {
      "command": "node",
      "args": ["/abs/path/to/gemini-app-bridge/dist/index.js", "--connect"],
      "env": {
        "GEMINI_DRIVER": "extension"
      }
    }
  }
}
```

**Codex (`~/.codex/config.toml`)**:
```toml
[mcp_servers.gemini-app]
command = "node"
args = ["/abs/path/to/gemini-app-bridge/dist/index.js", "--connect"]
env = { GEMINI_DRIVER = "extension" }
```

---

## Exposed MCP Tools (19)

- **Core**: `gemini_ask`, `gemini_poll` (single `jobId` or batch `jobIds`), `gemini_sessions`, `gemini_status`, `gemini_usage`, `gemini_wait_for_ready`
- **Native Skills, Knowledge & Automation**: `gemini_gems` (v2.12 zero-tab `/skills` CRUD & toggle), `gemini_list_gems`, `gemini_list_notebooks` (`notebookIds`), `gemini_tasks` (`list/get/create/update/pause/resume/confirm/delete`)
- **History & Models**: `gemini_list_conversations`, `gemini_get_conversation`, `gemini_open_conversation`, `gemini_new_chat`, `gemini_list_models`, `gemini_select_model`
- **DOM / Fallback**: `gemini_send_message`, `gemini_stop_generation`, `gemini_screenshot` (Playwright/CDP mode only)

---

## Security & Privacy Matrix

See [SECURITY.md](SECURITY.md) for the full threat model and disclosure policy.

| Control | Guarantee (Enforced by `npm run check`) |
| --- | --- |
| **Minimal Extension Permissions** | Only `tabs`, `scripting`, `storage`, `alarms`. **Never requests** `cookies`, `<all_urls>`, `debugger`, `activeTab`, or `webRequest`. |
| **Strict Host Permissions** | Scoped strictly to `gemini.google.com`, `content-push.googleapis.com`, and Google usercontent CDN hosts. |
| **Loopback Mutual Auth** | Binds only `127.0.0.1`, validates `Host` & `chrome-extension://` `Origin`, and requires mutual HMAC-SHA256 authentication. |
| **Zero Popups / Zero Focus Steal** | Statically enforced by `scripts/check-guardrails.mjs`. |
| **Secret & Symlink Upload Guard** | Engine upload guards + `cli.py redact-check` block `.env*`, private keys, tokens, cookies, and symlinks. |
| **No Anti-Bot / CAPTCHA Bypass** | Immediately halts and returns `needs_login` or `needs_human_verification`. |

---

## Development & Verification

```bash
npm run check      # Minimal-permission, zero-popup, version-sync & hygiene guardrails
npm run build      # TypeScript compile
npm test           # Full unit + extension E2E + Playwright integration test suite (105 tests)
```

## Attribution & License

- Built on top of the MIT-licensed [Xhhemoing/gemini-app-mcp](https://github.com/Xhhemoing/gemini-app-mcp) engine and extended to `v2.12.0` with Gemini 4 Native `/skills` zero-tab lifecycle management, one-command `onboard` account switching, resilience fixes, and the cross-platform Antigravity plugin suite.
- License: [MIT](LICENSE)
