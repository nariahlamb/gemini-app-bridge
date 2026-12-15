#!/usr/bin/env python3
"""Gemini App Quota Bridge CLI (v1.1 · Cross-Platform).

Manages the loopback MCP daemon (127.0.0.1:17321), health diagnostics,
extension hot-reload, one-command account switching (onboard), idempotent
Gemini 4 Native Skills (/skills) cloud sync, and pre-upload secret redaction.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

IS_WINDOWS = sys.platform == "win32"
IS_MACOS = sys.platform == "darwin"

POOL_HOME = Path.home() / ".gemini" / "orchestrator"
POOL_MODE = (POOL_HOME / "profiles.json").is_file()
PORT = 17331 if POOL_MODE else int(os.environ.get("GEMINI_EXTENSION_PORT", "17321"))
HOST = "127.0.0.1"
REG_RUN_PATH = r"Software\Microsoft\Windows\CurrentVersion\Run"
REG_VALUE_NAME = "GeminiAppMcpDaemon"

PLUGIN_DIR = Path(__file__).resolve().parent
USER_HOME = Path.home()


def _resolve_app_data_dir() -> Path:
    if IS_WINDOWS:
        base = Path(os.environ.get("LOCALAPPDATA") or (USER_HOME / "AppData" / "Local"))
        return base / "gemini-app-mcp"
    if IS_MACOS:
        return USER_HOME / "Library" / "Application Support" / "gemini-app-mcp"
    xdg = os.environ.get("XDG_DATA_HOME")
    base = Path(xdg) if xdg else (USER_HOME / ".local" / "share")
    return base / "gemini-app-mcp"


def _load_repo_location() -> dict[str, Any]:
    loc_file = PLUGIN_DIR / "repo_location.json"
    if loc_file.is_file():
        try:
            data = json.loads(loc_file.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return {}


_REPO_LOC = _load_repo_location()


def _resolve_repo_dir() -> Path:
    env_repo = os.environ.get("GEMINI_BRIDGE_REPO", "").strip()
    if env_repo:
        return Path(env_repo).expanduser().resolve()
    loc_repo = str(_REPO_LOC.get("repoDir") or "").strip()
    if loc_repo:
        candidate = Path(loc_repo).expanduser()
        if candidate.is_dir():
            return candidate.resolve()
    # Direct execution inside cloned repo: <repo>/integrations/antigravity-plugin/cli.py
    repo_candidate = PLUGIN_DIR.parent.parent
    if (repo_candidate / "package.json").is_file() and (repo_candidate / "extension").is_dir():
        return repo_candidate.resolve()
    return (USER_HOME / ".gemini" / "mcp-servers" / "gemini-app-mcp").resolve()


APP_DATA_DIR = _resolve_app_data_dir()
REPO_DIR = _resolve_repo_dir()
DIST_INDEX = REPO_DIR / "dist" / "index.js"
EXT_DIR = REPO_DIR / "extension"
EXT_LOCAL_CFG = EXT_DIR / "local-config.json"
BRIDGE_CFG = POOL_HOME / "bridge-pro-1" / "bridge.json" if POOL_MODE else APP_DATA_DIR / "bridge.json"
GEMS_CATALOG = PLUGIN_DIR / "gems" / "agy-gems.json"
GEMS_LOCK_FILE = APP_DATA_DIR / "agy-gems-lock.json"
PYTHONW_EXE = Path(sys.executable).with_name("pythonw.exe") if IS_WINDOWS else Path(sys.executable)

SECRET_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("private_key_block", re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----")),
    ("openai_or_sk_key", re.compile(r"\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,}\b")),
    ("google_api_key", re.compile(r"\bAIza[0-9A-Za-z_-]{35}\b")),
    ("github_pat", re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b")),
    ("github_fine_grained_pat", re.compile(r"\bgithub_pat_[A-Za-z0-9_]{22,}\b")),
    ("aws_access_key", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("bearer_header", re.compile(r"(?i)Authorization\s*:\s*Bearer\s+[A-Za-z0-9._\-]{16,}")),
    ("cookie_header", re.compile(r"(?i)^\s*Cookie\s*:\s*.*(?:__Secure-1PSID|__Secure-3PSID|SID=|HSID=|SSID=)")),
    ("google_session_cookie", re.compile(r"\b(?:__Secure-1PSID|__Secure-3PSID|__Secure-1PSIDTS)\s*=\s*[^\s;\"']{16,}")),
    (
        "env_secret_assignment",
        re.compile(
            r"^\s*(?:export\s+)?[A-Z][A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|COOKIE)\s*=\s*['\"]?"
            r"(?!<|\$\{|your_|placeholder|example|dummy|changeme|None\b|True\b|False\b|null\b)[A-Za-z0-9_./+:\-]{16,}['\"]?\s*(?:#.*)?$"
        ),
    ),
]

SECRET_FILE_NAME_RE = re.compile(
    r"(?i)(?:^\.env(?:\..+)?$|^bridge\.json$|^local-config\.json$|^auth\.json$|^id_rsa|^id_ed25519|\.(?:pem|key|p12|pfx|jks|keystore)$|(?:^|[-_.])(?:secret|credential|cookie)s?(?:[-_.]|$))"
)
SKIP_SCAN_DIRS = {".git", "node_modules", "dist", "__pycache__", ".venv", "venv", ".next", "build"}
MAX_SCAN_FILE_BYTES = 2 * 1024 * 1024


def ensure_utf8_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8")
            except Exception:
                pass


def is_port_listening(port: int = PORT, host: str = HOST, timeout: float = 0.25) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def resolve_node_exe() -> str:
    env_node = os.environ.get("GEMINI_NODE_EXE", "").strip()
    if env_node and Path(env_node).is_file():
        return env_node
    loc_node = str(_REPO_LOC.get("nodeExe") or "").strip()
    if loc_node and Path(loc_node).is_file():
        return loc_node
    return shutil.which("node") or "node"


def _read_bridge_auth() -> tuple[int, str]:
    if not BRIDGE_CFG.is_file():
        raise RuntimeError(f"Bridge config not found: {BRIDGE_CFG}")
    data = json.loads(BRIDGE_CFG.read_text(encoding="utf-8"))
    port = int(data.get("port") or PORT)
    token = str(data.get("token") or "").strip()
    if not token:
        raise RuntimeError("Bridge config is missing auth token.")
    return port, token


def _parse_mcp_http_response(raw_body: str, content_type: str) -> dict[str, Any]:
    ct = (content_type or "").lower()
    if "text/event-stream" in ct:
        last_payload: dict[str, Any] | None = None
        for block in raw_body.split("\n\n"):
            data_lines = [
                line[5:].lstrip()
                for line in block.splitlines()
                if line.startswith("data:")
            ]
            if not data_lines:
                continue
            chunk = "\n".join(data_lines).strip()
            if not chunk or chunk == "[DONE]":
                continue
            try:
                parsed = json.loads(chunk)
            except json.JSONDecodeError:
                continue
            if isinstance(parsed, dict) and ("result" in parsed or "error" in parsed):
                last_payload = parsed
        if last_payload is None:
            raise RuntimeError("Empty SSE response from local MCP daemon.")
        return last_payload
    parsed = json.loads(raw_body)
    if not isinstance(parsed, dict):
        raise RuntimeError("Unexpected non-object JSON response from local MCP daemon.")
    return parsed


def mcp_call_tool(tool_name: str, arguments: dict[str, Any] | None = None, timeout: float = 35.0) -> dict[str, Any]:
    port, token = _read_bridge_auth()
    url = f"http://{HOST}:{port}/mcp"
    req_body = json.dumps(
        {
            "jsonrpc": "2.0",
            "id": f"cli_{int(time.time() * 1000)}",
            "method": "tools/call",
            "params": {
                "name": tool_name,
                "arguments": arguments or {},
            },
        },
        ensure_ascii=False,
    ).encode("utf-8")

    req = urllib.request.Request(
        url,
        data=req_body,
        method="POST",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "MCP-Protocol-Version": "2025-03-26",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            content_type = resp.headers.get("Content-Type", "")
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace") if exc.fp else ""
        raise RuntimeError(f"MCP HTTP {exc.code}: {body[:240]}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"MCP daemon unreachable on {HOST}:{port}: {exc.reason}") from exc

    envelope = _parse_mcp_http_response(raw, content_type)
    if "error" in envelope and envelope["error"]:
        err = envelope["error"]
        msg = err.get("message") if isinstance(err, dict) else str(err)
        raise RuntimeError(f"MCP JSON-RPC error: {msg}")

    result = envelope.get("result") or {}
    if isinstance(result.get("structuredContent"), dict):
        sc = result["structuredContent"]
        if result.get("isError") or sc.get("ok") is False:
            raise RuntimeError(str(sc.get("error") or f"Tool {tool_name} returned ok=false"))
        return sc

    content = result.get("content")
    if isinstance(content, list):
        text_parts = [
            str(item.get("text") or "")
            for item in content
            if isinstance(item, dict) and item.get("type") == "text"
        ]
        joined = "\n".join(text_parts).strip()
        if result.get("isError"):
            raise RuntimeError(joined or f"Tool {tool_name} returned isError=true")
        if joined:
            try:
                parsed = json.loads(joined)
                if isinstance(parsed, dict):
                    if parsed.get("ok") is False:
                        raise RuntimeError(str(parsed.get("error") or f"Tool {tool_name} returned ok=false"))
                    return parsed
            except json.JSONDecodeError:
                return {"ok": True, "text": joined}
    return {"ok": not bool(result.get("isError")), "raw": result}


def read_sanitized_pair_info() -> dict[str, Any]:
    info: dict[str, Any] = {
        "bridgeConfigExists": BRIDGE_CFG.is_file(),
        "extensionLocalConfigExists": EXT_LOCAL_CFG.is_file(),
        "portMatch": False,
        "tokenMatch": False,
        "tokenLength": 0,
    }
    try:
        b = json.loads(BRIDGE_CFG.read_text(encoding="utf-8")) if BRIDGE_CFG.is_file() else {}
        e = json.loads(EXT_LOCAL_CFG.read_text(encoding="utf-8")) if EXT_LOCAL_CFG.is_file() else {}
        b_tok = str(b.get("token") or "")
        e_tok = str(e.get("token") or "")
        info["tokenLength"] = len(b_tok)
        info["portMatch"] = int(b.get("port") or 0) == int(e.get("port") or -1) == PORT
        info["tokenMatch"] = bool(b_tok) and (b_tok == e_tok)
    except Exception:
        pass
    return info


def get_autostart_command() -> str | None:
    if not IS_WINDOWS:
        return None
    import winreg

    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, REG_RUN_PATH, 0, winreg.KEY_READ) as key:
            val, _ = winreg.QueryValueEx(key, REG_VALUE_NAME)
            return str(val)
    except FileNotFoundError:
        return None


def set_autostart(enabled: bool) -> str | None:
    if not IS_WINDOWS:
        raise RuntimeError("Windows HKCU Run autostart is only supported on Windows; on macOS/Linux --connect starts the daemon automatically on demand.")
    import winreg

    if enabled:
        py = str(PYTHONW_EXE if PYTHONW_EXE.is_file() else Path(sys.executable))
        cmd = f'"{py}" "{Path(__file__).resolve()}" ensure-daemon'
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, REG_RUN_PATH, 0, winreg.KEY_SET_VALUE) as key:
            winreg.SetValueEx(key, REG_VALUE_NAME, 0, winreg.REG_SZ, cmd)
        return cmd
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, REG_RUN_PATH, 0, winreg.KEY_SET_VALUE) as key:
        try:
            winreg.DeleteValue(key, REG_VALUE_NAME)
        except FileNotFoundError:
            pass
    return None


def detect_running_browsers() -> list[str]:
    found: set[str] = set()
    targets = ("vivaldi", "chrome", "chromium", "msedge", "brave")
    if IS_WINDOWS:
        try:
            out = subprocess.check_output(
                ["tasklist", "/FO", "CSV", "/NH"],
                text=True,
                encoding="utf-8",
                errors="ignore",
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            for line in out.splitlines():
                name = line.split(",")[0].strip('"').lower()
                for t in targets:
                    if name == f"{t}.exe":
                        found.add(t)
        except Exception:
            pass
    else:
        try:
            out = subprocess.check_output(["ps", "-A", "-o", "comm="], text=True, errors="ignore").lower()
            for line in out.splitlines():
                for t in targets:
                    if t in line:
                        found.add(t)
        except Exception:
            pass
    return sorted(found)


def find_daemon_pids() -> list[int]:
    if IS_WINDOWS:
        ps = (
            "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | "
            "Where-Object { $_.CommandLine -like '*dist*index.js*' -and $_.CommandLine -like '*--serve*' } | "
            "Select-Object -ExpandProperty ProcessId"
        )
        try:
            out = subprocess.check_output(
                ["powershell", "-NoProfile", "-Command", ps],
                text=True,
                encoding="utf-8",
                errors="ignore",
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            return [int(x.strip()) for x in out.splitlines() if x.strip().isdigit()]
        except Exception:
            return []
    try:
        out = subprocess.check_output(["ps", "-A", "-o", "pid=,args="], text=True, errors="ignore")
        pids: list[int] = []
        for line in out.splitlines():
            stripped = line.strip()
            if not stripped:
                continue
            parts = stripped.split(None, 1)
            if len(parts) == 2 and parts[0].isdigit():
                cmd = parts[1]
                if "dist/index.js" in cmd and "--serve" in cmd:
                    pids.append(int(parts[0]))
        return pids
    except Exception:
        return []


def spawn_daemon_detached() -> None:
    node = resolve_node_exe()
    if IS_WINDOWS:
        cmd_line = f'"{node}" "{DIST_INDEX}" --serve --extension-port {PORT}'
        ps = (
            "$startup = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly; "
            "$res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create "
            "-Arguments @{ CommandLine = $env:GEMINI_CIM_CMD; CurrentDirectory = $env:GEMINI_CIM_CWD; ProcessStartupInformation = $startup }; "
            "if ($res.ReturnValue -ne 0) { exit $res.ReturnValue }"
        )
        env = os.environ.copy()
        env["GEMINI_CIM_CMD"] = cmd_line
        env["GEMINI_CIM_CWD"] = str(REPO_DIR)
        try:
            subprocess.run(
                ["powershell", "-NoProfile", "-Command", ps],
                env=env,
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            return
        except Exception:
            pass
        creationflags = (
            getattr(subprocess, "DETACHED_PROCESS", 0)
            | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
            | getattr(subprocess, "CREATE_NO_WINDOW", 0)
        )
        subprocess.Popen(
            [node, str(DIST_INDEX), "--serve", "--extension-port", str(PORT)],
            cwd=str(REPO_DIR),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            close_fds=True,
            creationflags=creationflags,
        )
        return

    subprocess.Popen(
        [node, str(DIST_INDEX), "--serve", "--extension-port", str(PORT)],
        cwd=str(REPO_DIR),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        close_fds=True,
        start_new_session=True,
    )


def _ensure_daemon() -> tuple[int, dict[str, Any]]:
    if is_port_listening():
        return 0, {"ok": True, "alreadyRunning": True, "port": PORT}
    if not DIST_INDEX.is_file():
        return 1, {"ok": False, "error": f"Built entry not found: {DIST_INDEX}. Run `npm run build` first."}
    spawn_daemon_detached()
    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline:
        if is_port_listening():
            return 0, {"ok": True, "alreadyRunning": False, "port": PORT}
        time.sleep(0.15)
    return 1, {"ok": False, "error": f"Daemon did not start listening on {HOST}:{PORT} within 5s"}


def cmd_ensure_daemon(_args: argparse.Namespace) -> int:
    code, payload = _ensure_daemon()
    stream = sys.stdout if code == 0 else sys.stderr
    print(json.dumps(payload, ensure_ascii=False), file=stream)
    return code


def _stop_daemon() -> tuple[int, dict[str, Any]]:
    pids = find_daemon_pids()
    stopped: list[int] = []
    for pid in pids:
        try:
            if IS_WINDOWS:
                subprocess.run(
                    ["taskkill", "/PID", str(pid), "/T", "/F"],
                    check=False,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
            else:
                os.kill(pid, signal.SIGTERM)
            stopped.append(pid)
        except Exception:
            pass
    return 0, {"ok": True, "stoppedPids": stopped, "portStillListening": is_port_listening()}


def cmd_stop_daemon(_args: argparse.Namespace) -> int:
    code, payload = _stop_daemon()
    print(json.dumps(payload, ensure_ascii=False))
    return code


def cmd_status(_args: argparse.Namespace) -> int:
    autostart_cmd = get_autostart_command()
    payload = {
        "daemonListening": is_port_listening(),
        "daemonPids": find_daemon_pids(),
        "port": PORT,
        "pairing": read_sanitized_pair_info(),
        "runningBrowsers": detect_running_browsers(),
        "autostartEnabled": autostart_cmd is not None,
        "autostartCommand": autostart_cmd,
        "repoDir": str(REPO_DIR),
        "extensionDir": str(EXT_DIR),
        "pluginDir": str(PLUGIN_DIR),
    }
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


def _normalize_auth_user(raw: str | None) -> str | None:
    if raw is None:
        return None
    cleaned = str(raw).strip()
    if cleaned == "":
        return ""
    if not re.fullmatch(r"\d+", cleaned):
        raise ValueError(f'Invalid --auth-user "{raw}": expected a non-negative integer like "0" or "1" (or empty string).')
    return cleaned


def _update_default_auth_user(auth_user: str) -> dict[str, Any]:
    if not EXT_LOCAL_CFG.is_file():
        raise RuntimeError(f"Missing extension local config: {EXT_LOCAL_CFG}. Run `npm run setup` first.")
    data = json.loads(EXT_LOCAL_CFG.read_text(encoding="utf-8"))
    prev = str(data.get("authUser") or "")
    data["authUser"] = auth_user
    EXT_LOCAL_CFG.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return {"updated": prev != auth_user, "previousAuthUser": prev, "authUser": auth_user}


def _collect_health_snapshot(auth_user: str | None = None) -> dict[str, Any]:
    listening = is_port_listening()
    snapshot: dict[str, Any] = {
        "ok": False,
        "daemonListening": listening,
        "daemonPids": find_daemon_pids(),
        "port": PORT,
        "authUser": auth_user or "0",
        "pairing": read_sanitized_pair_info(),
        "runningBrowsers": detect_running_browsers(),
        "extensionConnected": False,
        "extensionVersion": None,
        "customGemsCount": 0,
        "customSkillsCount": 0,
        "customGems": [],
        "mcpStatusOk": False,
    }
    if not listening:
        snapshot["error"] = f"Local MCP daemon is not listening on {HOST}:{PORT}."
        return snapshot

    try:
        status_args: dict[str, Any] = {"ensureOpen": False}
        if auth_user:
            status_args["authUser"] = auth_user
        status_res = mcp_call_tool("gemini_status", status_args, timeout=15.0)
        diag = status_res.get("diagnostics") or {}
        snapshot["mcpStatusOk"] = bool(status_res.get("ok", True))
        snapshot["extensionConnected"] = bool(diag.get("extensionConnected"))
        snapshot["extensionVersion"] = diag.get("extensionVersion")
    except Exception as exc:
        snapshot["error"] = str(exc)
        return snapshot

    if snapshot["extensionConnected"]:
        try:
            list_args: dict[str, Any] = {"includeHidden": False}
            if auth_user:
                list_args["authUser"] = auth_user
            gems_res = mcp_call_tool("gemini_list_gems", list_args, timeout=21.0)
            gems = gems_res.get("gems") or []
            custom = [
                {
                    "id": g.get("id"),
                    "name": g.get("name"),
                    "kind": g.get("kind") or "gem",
                    "enabled": g.get("enabled"),
                }
                for g in gems
                if isinstance(g, dict) and not g.get("predefined")
            ]
            snapshot["customGemsCount"] = len(custom)
            snapshot["customSkillsCount"] = len(custom)
            snapshot["customGems"] = custom
        except Exception as exc:
            snapshot["gemsWarning"] = str(exc)

    snapshot["ok"] = bool(snapshot["daemonListening"] and snapshot["mcpStatusOk"] and snapshot["extensionConnected"])
    return snapshot


def cmd_health(args: argparse.Namespace) -> int:
    try:
        auth_user = _normalize_auth_user(getattr(args, "auth_user", None))
    except ValueError as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1
    snapshot = _collect_health_snapshot(auth_user=auth_user or None)
    print(json.dumps(snapshot, ensure_ascii=False, indent=2))
    return 0 if snapshot.get("ok") else 1


def _reload_all(auth_user: str | None = None) -> tuple[int, dict[str, Any]]:
    dev_reload = REPO_DIR / "scripts" / "dev-reload.mjs"
    node = resolve_node_exe()
    reload_stdout = ""
    reload_stderr = ""
    reload_rc = 1

    if dev_reload.is_file():
        proc = subprocess.run(
            [node, str(dev_reload)],
            cwd=str(REPO_DIR),
            text=True,
            encoding="utf-8",
            errors="replace",
            capture_output=True,
            timeout=60,
        )
        reload_rc = proc.returncode
        reload_stdout = proc.stdout.strip()
        reload_stderr = proc.stderr.strip()

    fallback_restart: dict[str, Any] | None = None
    if reload_rc != 0:
        _, stop_info = _stop_daemon()
        time.sleep(0.3)
        _, start_info = _ensure_daemon()
        fallback_restart = {"stop": stop_info, "start": start_info}

    deadline = time.monotonic() + 8.0
    health: dict[str, Any] = {}
    while time.monotonic() < deadline:
        health = _collect_health_snapshot(auth_user=auth_user)
        if health.get("ok"):
            break
        time.sleep(0.5)

    parsed_lines: list[Any] = []
    for line in reload_stdout.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            parsed_lines.append(json.loads(line))
        except json.JSONDecodeError:
            parsed_lines.append(line)

    output: dict[str, Any] = {
        "ok": bool(health.get("ok")),
        "reloadScriptExitCode": reload_rc,
        "reloadStdout": parsed_lines,
        "health": health,
    }
    if fallback_restart is not None:
        output["fallbackRestart"] = fallback_restart
    if reload_stderr:
        output["reloadStderr"] = reload_stderr[:500]
    return (0 if output["ok"] else 1), output


def cmd_reload(_args: argparse.Namespace) -> int:
    code, output = _reload_all()
    print(json.dumps(output, ensure_ascii=False, indent=2))
    return code


def _sync_gems(
    catalog_file: str | None = None,
    dry_run: bool = False,
    only: str | None = None,
    auth_user: str | None = None,
) -> tuple[int, dict[str, Any]]:
    catalog_path = Path(catalog_file) if catalog_file else GEMS_CATALOG
    if not catalog_path.is_file():
        return 1, {"ok": False, "error": f"Gems catalog not found: {catalog_path}"}

    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    specs = catalog.get("gems") or []
    if not isinstance(specs, list) or not specs:
        return 1, {"ok": False, "error": "Catalog contains no gems entries."}

    if only:
        needle = only.strip().lower()
        specs = [
            g for g in specs
            if str(g.get("slug", "")).lower() == needle or str(g.get("name", "")).lower() == needle
        ]
        if not specs:
            return 1, {"ok": False, "error": f'No Gem matched --only "{only}".'}

    if dry_run:
        return 0, {
            "ok": True,
            "dryRun": True,
            "authUser": auth_user or "0",
            "catalogPath": str(catalog_path),
            "count": len(specs),
            "gems": [
                {
                    "slug": g.get("slug"),
                    "name": g.get("name"),
                    "recommendedModel": g.get("recommendedModel", "Carbon"),
                    "enabled": bool(g.get("enabled", False)),
                    "promptChars": len(str(g.get("prompt") or "")),
                }
                for g in specs
            ],
        }

    existing_lock: dict[str, Any] = {}
    if GEMS_LOCK_FILE.is_file():
        try:
            existing_lock = json.loads(GEMS_LOCK_FILE.read_text(encoding="utf-8"))
        except Exception:
            existing_lock = {}
    locked_gems: dict[str, Any] = dict(existing_lock.get("gems") or {})

    results: list[dict[str, Any]] = []
    any_failed = False
    now_iso = datetime.now(timezone.utc).isoformat()

    for spec in specs:
        slug = str(spec.get("slug") or "").strip()
        name = str(spec.get("name") or "").strip()
        description = str(spec.get("description") or "").strip()
        prompt = str(spec.get("prompt") or "").strip()
        enabled = bool(spec.get("enabled", False))
        try:
            tool_args: dict[str, Any] = {
                "action": "upsert",
                "slug": slug or name,
                "name": slug or name,
                "description": description,
                "prompt": prompt,
                "enabled": enabled,
            }
            if auth_user:
                tool_args["authUser"] = auth_user
            res = mcp_call_tool("gemini_gems", tool_args, timeout=40.0)
            gem_obj = res.get("gem") or {}
            gem_id = gem_obj.get("id")
            action = res.get("action") or "unknown"
            results.append(
                {
                    "slug": slug,
                    "name": gem_obj.get("name") or slug or name,
                    "displayName": name,
                    "kind": gem_obj.get("kind") or "skill",
                    "enabled": gem_obj.get("enabled", enabled),
                    "action": action,
                    "id": gem_id,
                    "ok": True,
                }
            )
            if slug and gem_id:
                locked_gems[slug] = {
                    "id": gem_id,
                    "name": gem_obj.get("name") or slug,
                    "displayName": name,
                    "kind": gem_obj.get("kind") or "skill",
                    "enabled": gem_obj.get("enabled", enabled),
                    "recommendedModel": spec.get("recommendedModel", "Carbon"),
                    "syncedAt": now_iso,
                }
        except Exception as exc:
            any_failed = True
            results.append({"slug": slug, "name": name, "ok": False, "error": str(exc)})

    if locked_gems:
        GEMS_LOCK_FILE.parent.mkdir(parents=True, exist_ok=True)
        lock_payload = {
            "updatedAt": now_iso,
            "authUser": auth_user or "0",
            "catalogPath": str(catalog_path),
            "gems": locked_gems,
        }
        GEMS_LOCK_FILE.write_text(json.dumps(lock_payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    return (1 if any_failed else 0), {
        "ok": not any_failed,
        "authUser": auth_user or "0",
        "catalogPath": str(catalog_path),
        "lockFile": str(GEMS_LOCK_FILE),
        "results": results,
    }


def cmd_sync_gems(args: argparse.Namespace) -> int:
    try:
        auth_user = _normalize_auth_user(getattr(args, "auth_user", None))
    except ValueError as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1
    code, payload = _sync_gems(
        catalog_file=args.file,
        dry_run=args.dry_run,
        only=args.only,
        auth_user=auth_user or None,
    )
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return code


def cmd_onboard(args: argparse.Namespace) -> int:
    """One-command account switch / onboarding:
    optional default authUser update -> hot reload (clears stale session XSRF cache)
    -> live quota/login check -> idempotent 5 AGY Native Skills cloud sync.
    """
    try:
        auth_user = _normalize_auth_user(getattr(args, "auth_user", None))
    except ValueError as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1

    default_update: dict[str, Any] | None = None
    if args.set_default:
        try:
            default_update = _update_default_auth_user(auth_user or "")
        except Exception as exc:
            print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
            return 1

    effective_slot = auth_user or None
    reload_code, reload_info = _reload_all(auth_user=effective_slot)
    health = reload_info.get("health") or {}
    ext_connected = bool(health.get("extensionConnected"))

    usage_summary: dict[str, Any] | None = None
    usage_error: str | None = None
    sync_code = 1
    sync_info: dict[str, Any] = {"ok": False, "skipped": True, "reason": "Extension not connected"}

    if reload_code == 0 and ext_connected:
        try:
            usage_args: dict[str, Any] = {"forceRefresh": True}
            if effective_slot:
                usage_args["authUser"] = effective_slot
            usage_res = mcp_call_tool("gemini_usage", usage_args, timeout=20.0)
            usage_summary = {
                "ok": bool(usage_res.get("ok", True)),
                "subscriptionTier": usage_res.get("subscriptionTier"),
                "windows": usage_res.get("windows"),
            }
        except Exception as exc:
            usage_error = str(exc)

        sync_code, sync_info = _sync_gems(
            catalog_file=args.file,
            dry_run=False,
            only=args.only,
            auth_user=effective_slot,
        )

    overall_ok = bool(reload_code == 0 and ext_connected and sync_code == 0 and usage_error is None)
    payload: dict[str, Any] = {
        "ok": overall_ok,
        "authUser": effective_slot or "0",
        "extensionConnected": ext_connected,
        "extensionVersion": health.get("extensionVersion"),
        "daemonPids": health.get("daemonPids") or [],
        "usage": usage_summary,
        "skillsSync": sync_info,
    }
    if default_update is not None:
        payload["defaultAuthUserUpdated"] = default_update
    if usage_error is not None:
        payload["usageError"] = usage_error
    if not ext_connected:
        payload["reload"] = reload_info

    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0 if overall_ok else 1


def _iter_scan_files(targets: list[str]) -> list[Path]:
    files: list[Path] = []
    for raw in targets:
        p = Path(raw)
        if not p.exists() or p.is_symlink():
            continue
        if p.is_file():
            files.append(p)
        elif p.is_dir():
            for root, dirs, filenames in os.walk(p, followlinks=False):
                dirs[:] = [
                    d for d in dirs
                    if d not in SKIP_SCAN_DIRS and not (Path(root) / d).is_symlink()
                ]
                for fname in filenames:
                    fpath = Path(root) / fname
                    if not fpath.is_symlink():
                        files.append(fpath)
    return files


def cmd_redact_check(args: argparse.Namespace) -> int:
    bridge_token = ""
    try:
        _, bridge_token = _read_bridge_auth()
    except Exception:
        bridge_token = ""

    findings: list[dict[str, Any]] = []
    checked = 0
    for fpath in _iter_scan_files(args.paths):
        checked += 1
        if SECRET_FILE_NAME_RE.search(fpath.name):
            findings.append({"file": str(fpath), "line": 0, "rule": "sensitive_filename"})
            continue
        try:
            if fpath.stat().st_size > MAX_SCAN_FILE_BYTES:
                continue
            raw_bytes = fpath.read_bytes()
        except OSError:
            continue
        if raw_bytes.startswith((b"\xff\xfe", b"\xfe\xff")):
            text = raw_bytes.decode("utf-16", errors="ignore")
        elif b"\x00" in raw_bytes[:4096]:
            continue
        else:
            text = raw_bytes.decode("utf-8", errors="ignore")
        for lineno, line in enumerate(text.splitlines(), start=1):
            if bridge_token and len(bridge_token) >= 16 and bridge_token in line:
                findings.append({"file": str(fpath), "line": lineno, "rule": "local_bridge_token"})
                continue
            for rule_name, pattern in SECRET_PATTERNS:
                if pattern.search(line):
                    findings.append({"file": str(fpath), "line": lineno, "rule": rule_name})
                    break

    payload = {
        "ok": len(findings) == 0,
        "checkedFiles": checked,
        "findingsCount": len(findings),
        "findings": findings,
    }
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0 if not findings else 2


def cmd_autostart(args: argparse.Namespace) -> int:
    if not IS_WINDOWS:
        print(
            json.dumps(
                {
                    "ok": True,
                    "platform": sys.platform,
                    "autostartEnabled": False,
                    "note": "On macOS/Linux, --connect starts the background daemon on demand automatically.",
                },
                ensure_ascii=False,
            )
        )
        return 0
    if args.mode == "on":
        cmd = set_autostart(True)
        print(json.dumps({"ok": True, "autostartEnabled": True, "command": cmd}, ensure_ascii=False))
        return 0
    if args.mode == "off":
        set_autostart(False)
        print(json.dumps({"ok": True, "autostartEnabled": False}, ensure_ascii=False))
        return 0
    cmd = get_autostart_command()
    print(json.dumps({"ok": True, "autostartEnabled": cmd is not None, "command": cmd}, ensure_ascii=False))
    return 0


def cmd_copy_ext_path(_args: argparse.Namespace) -> int:
    ext_str = str(EXT_DIR)
    copied = False
    if IS_WINDOWS:
        try:
            subprocess.run(["clip.exe"], input=ext_str.encode("utf-16-le"), check=True)
            copied = True
        except Exception:
            pass
    elif IS_MACOS:
        try:
            subprocess.run(["pbcopy"], input=ext_str.encode("utf-8"), check=True)
            copied = True
        except Exception:
            pass
    else:
        for tool in (["wl-copy"], ["xclip", "-selection", "clipboard"]):
            if shutil.which(tool[0]):
                try:
                    subprocess.run(tool, input=ext_str.encode("utf-8"), check=True)
                    copied = True
                    break
                except Exception:
                    pass
    print(json.dumps({"ok": True, "copiedToClipboard": copied, "extensionDir": ext_str}, ensure_ascii=False))
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Gemini App Quota Bridge CLI")
    sub = p.add_subparsers(dest="command", required=True)
    sub.add_parser("ensure-daemon", help="Start loopback MCP daemon silently if not listening")
    sub.add_parser("stop-daemon", help="Stop background MCP daemon process(es)")
    sub.add_parser("status", help="Show daemon, pairing, browser, and autostart status")

    p_health = sub.add_parser("health", help="Verify daemon, browser extension, and synced cloud Skills")
    p_health.add_argument("--auth-user", default=None, help='Google account slot index, e.g. "0" or "1"')

    sub.add_parser("reload", help="Hot-reload Chrome extension, clear session auth cache, and restart daemon")

    p_onboard = sub.add_parser(
        "onboard",
        aliases=["switch-account"],
        help="Switch Google account: clear cached XSRF tokens, verify quota, and sync all 5 AGY Skills",
    )
    p_onboard.add_argument("--auth-user", default=None, help='Google account slot (/u/N), e.g. "0" or "1"')
    p_onboard.add_argument(
        "--set-default",
        action="store_true",
        help="Persist --auth-user into extension/local-config.json as the default slot",
    )
    p_onboard.add_argument("--file", default=None, help="Path to agy-gems.json catalog")
    p_onboard.add_argument("--only", default=None, help="Only sync one Skill by slug or name")

    p_sync = sub.add_parser("sync-gems", help="Idempotently sync AGY Native Skills catalog to Gemini App")
    p_sync.add_argument("--file", default=None, help="Path to agy-gems.json catalog")
    p_sync.add_argument("--dry-run", action="store_true", help="Print catalog entries without calling Gemini")
    p_sync.add_argument("--only", default=None, help="Only sync one Skill by slug or name")
    p_sync.add_argument("--auth-user", default=None, help='Google account slot (/u/N), e.g. "0" or "1"')

    p_redact = sub.add_parser("redact-check", help="Scan files/directories for secrets before uploading to Gemini")
    p_redact.add_argument("paths", nargs="+", help="Files or directories to scan")

    p_auto = sub.add_parser("autostart", help="Manage Windows logon autostart (macOS/Linux auto-start on demand)")
    p_auto.add_argument("mode", choices=["on", "off", "status"])
    sub.add_parser("copy-ext-path", help="Copy unpacked Chrome extension directory path to clipboard")
    return p


def pool_status() -> int:
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open("http://127.0.0.1:17421/api/state", timeout=3) as response:
            state = json.load(response)
        profiles = [{"id": p["id"], "status": p["status"]} for p in state["profiles"]]
        ok = any(p["status"] == "online" for p in profiles)
        print(json.dumps({"ok": ok, "mode": "chrome-pool", "paused": state.get("paused"), "profiles": profiles}))
        return 0 if ok else 1
    except (OSError, ValueError, KeyError, TypeError):
        print(json.dumps({"ok": False, "error": "Chrome pool unavailable. Check gemini_orchestrator."}))
        return 1


def main() -> int:
    ensure_utf8_stdio()
    args = build_parser().parse_args()
    if POOL_MODE:
        if args.command in {"status", "health", "ensure-daemon"}:
            return pool_status()
        if args.command in {"stop-daemon", "reload", "onboard", "switch-account"} or (
            args.command == "autostart" and args.mode == "on"
        ):
            print(json.dumps({"ok": False, "error": "Chrome pool active. Manage individual profiles via gemini_orchestrator."}))
            return 2
    handlers = {
        "ensure-daemon": cmd_ensure_daemon,
        "stop-daemon": cmd_stop_daemon,
        "status": cmd_status,
        "health": cmd_health,
        "reload": cmd_reload,
        "onboard": cmd_onboard,
        "switch-account": cmd_onboard,
        "sync-gems": cmd_sync_gems,
        "redact-check": cmd_redact_check,
        "autostart": cmd_autostart,
        "copy-ext-path": cmd_copy_ext_path,
    }
    return handlers[args.command](args)


if __name__ == "__main__":
    raise SystemExit(main())
