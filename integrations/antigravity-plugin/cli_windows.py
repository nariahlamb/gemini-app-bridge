#!/usr/bin/env python3
"""Management, health probe, Gems sync, redaction check, and silent autostart CLI for the Antigravity gemini-app bridge plugin."""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import winreg
from pathlib import Path

POOL_HOME = Path.home() / ".gemini" / "orchestrator"
POOL_MODE = (POOL_HOME / "profiles.json").is_file()
PORT = 17331 if POOL_MODE else int(os.environ.get("GEMINI_EXTENSION_PORT", "17321"))
HOST = "127.0.0.1"
REG_RUN_PATH = r"Software\Microsoft\Windows\CurrentVersion\Run"
REG_VALUE_NAME = "GeminiAppMcpDaemon"

PLUGIN_DIR = Path(__file__).resolve().parent
USER_HOME = Path(os.environ.get("USERPROFILE") or str(Path.home()))
LOCAL_APPDATA = Path(os.environ.get("LOCALAPPDATA") or str(USER_HOME / "AppData" / "Local"))

REPO_DIR = USER_HOME / ".gemini" / "mcp-servers" / "gemini-app-mcp"
DIST_INDEX = REPO_DIR / "dist" / "index.js"
EXT_DIR = POOL_HOME / "chrome-extension" if POOL_MODE else REPO_DIR / "extension"
EXT_LOCAL_CFG = EXT_DIR / "local-config.json"
BRIDGE_CFG = POOL_HOME / "bridge-pro-1" / "bridge.json" if POOL_MODE else LOCAL_APPDATA / "gemini-app-mcp" / "bridge.json"
GEMS_CATALOG = PLUGIN_DIR / "gems" / "agy-gems.json"
GEMS_LOCK_FILE = LOCAL_APPDATA / "gemini-app-mcp" / "agy-gems-lock.json"

PYTHONW_EXE = Path(sys.executable).with_name("pythonw.exe")

SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "venv", "dist", "build"}
SECRET_FILE_NAME_RE = re.compile(
    r"^(?:\.env(?:\..+)?|\.npmrc|\.pypirc|\.netrc|auth\.json|bridge\.json|local-config\.json|"
    r"id_rsa(?:\..+)?|id_ed25519(?:\..+)?)$|\.(?:pem|key|p12|pfx|jks|keystore)$|"
    r"(?:^|[-_.])(?:secret|credential|cookie)s?(?:[-_.]|$)",
    re.IGNORECASE,
)
SECRET_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("private_key_block", re.compile(r"-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----")),
    ("google_api_key", re.compile(r"\bAIza[0-9A-Za-z\-_]{35}\b")),
    ("openai_or_sk_key", re.compile(r"\bsk-(?:proj-|ant-api\d+-|live-|test-)?[A-Za-z0-9\-_]{20,}\b")),
    ("github_token", re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b")),
    ("aws_access_key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("bearer_header", re.compile(r"Authorization\s*:\s*Bearer\s+(?!<|\$\{)[A-Za-z0-9._\-]{16,}", re.IGNORECASE)),
    ("cookie_secret", re.compile(r"(?:__Secure-1PSID|__Secure-1PSIDTS|__Secure-3PSID)\s*=\s*[^;\s]{16,}")),
    (
        "env_secret_assignment",
        re.compile(
            r"^\s*(?:export\s+)?[A-Z][A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|COOKIE)\s*=\s*['\"]?(?!<|\$\{|your_|placeholder|example|dummy|changeme|None\b|True\b|False\b|null\b)[A-Za-z0-9_./+:\-]{16,}['\"]?\s*(?:#.*)?$"
        ),
    ),
]


def ensure_utf8_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def is_port_listening(host: str = HOST, port: int = PORT, timeout: float = 0.5) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def resolve_node_exe() -> str:
    return shutil.which("node") or "node"


def _read_bridge_token() -> str | None:
    if not BRIDGE_CFG.exists():
        return None
    try:
        data = json.loads(BRIDGE_CFG.read_text(encoding="utf-8"))
        token = str(data.get("token") or "").strip()
        return token if len(token) >= 32 else None
    except Exception:
        return None


def _parse_mcp_http_response(raw_body: str, content_type: str) -> dict:
    ct = (content_type or "").lower()
    if "text/event-stream" in ct:
        blocks = re.split(r"\r?\n\r?\n", raw_body)
        last_msg: dict | None = None
        for block in blocks:
            data_lines = [line[5:].lstrip() for line in block.splitlines() if line.startswith("data:")]
            if not data_lines:
                continue
            payload = "\n".join(data_lines).strip()
            if not payload:
                continue
            try:
                parsed = json.loads(payload)
                if isinstance(parsed, dict) and ("result" in parsed or "error" in parsed):
                    last_msg = parsed
            except json.JSONDecodeError:
                continue
        if last_msg is not None:
            return last_msg
        raise RuntimeError("Empty or unreadable SSE response from /mcp")
    return json.loads(raw_body)


def mcp_call_tool(tool_name: str, arguments: dict | None = None, timeout: float = 25.0) -> dict:
    token = _read_bridge_token()
    if not token:
        raise RuntimeError(f"Missing or invalid bridge token at {BRIDGE_CFG}")
    url = f"http://{HOST}:{PORT}/mcp"
    req_body = json.dumps(
        {
            "jsonrpc": "2.0",
            "id": int(time.time() * 1000) % 1_000_000,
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
            "Accept": "application/json, text/event-stream",
            "Content-Type": "application/json",
            "MCP-Protocol-Version": "2025-03-26",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            ct = resp.headers.get("Content-Type", "application/json")
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:300]
        raise RuntimeError(f"HTTP {exc.code} from /mcp: {detail}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Cannot reach daemon at {url}: {exc.reason}") from exc

    envelope = _parse_mcp_http_response(raw, ct)
    if "error" in envelope:
        err = envelope["error"]
        msg = err.get("message") if isinstance(err, dict) else str(err)
        raise RuntimeError(f"MCP error calling {tool_name}: {msg}")
    result = envelope.get("result") or {}
    if isinstance(result.get("structuredContent"), dict):
        sc = result["structuredContent"]
        if result.get("isError") or sc.get("ok") is False:
            raise RuntimeError(str(sc.get("error") or f"Tool {tool_name} returned ok=false"))
        return sc
    content = result.get("content") or []
    for item in content:
        if isinstance(item, dict) and item.get("type") == "text":
            txt = str(item.get("text") or "").strip()
            if result.get("isError"):
                raise RuntimeError(txt or f"Tool {tool_name} returned error")
            try:
                parsed = json.loads(txt)
                if isinstance(parsed, dict):
                    if parsed.get("ok") is False:
                        raise RuntimeError(str(parsed.get("error") or f"Tool {tool_name} returned ok=false"))
                    return parsed
            except json.JSONDecodeError:
                return {"ok": not bool(result.get("isError")), "text": txt}
    if result.get("isError"):
        raise RuntimeError(f"Tool {tool_name} failed without error text")
    return {"ok": True, "result": result}


def read_sanitized_pair_info() -> dict:
    info = {
        "bridgeConfigExists": BRIDGE_CFG.exists(),
        "extensionLocalConfigExists": EXT_LOCAL_CFG.exists(),
        "portMatch": False,
        "tokenMatch": False,
        "tokenLength": 0,
    }
    if not (BRIDGE_CFG.exists() and EXT_LOCAL_CFG.exists()):
        return info
    try:
        bj = json.loads(BRIDGE_CFG.read_text(encoding="utf-8"))
        lj = json.loads(EXT_LOCAL_CFG.read_text(encoding="utf-8"))
        bt = str(bj.get("token") or "")
        lt = str(lj.get("token") or "")
        info["portMatch"] = int(bj.get("port") or 0) == int(lj.get("port") or 0) == PORT
        info["tokenMatch"] = bool(bt) and bt == lt
        info["tokenLength"] = len(lt)
    except Exception as exc:
        info["error"] = str(exc)
    return info


def get_autostart_command() -> str | None:
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, REG_RUN_PATH, 0, winreg.KEY_READ) as key:
            val, _ = winreg.QueryValueEx(key, REG_VALUE_NAME)
            return str(val)
    except FileNotFoundError:
        return None
    except OSError:
        return None


def set_autostart(enabled: bool) -> dict:
    if enabled:
        pyw = str(PYTHONW_EXE) if PYTHONW_EXE.exists() else sys.executable
        cmd = f'"{pyw}" "{Path(__file__).resolve()}" ensure-daemon'
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, REG_RUN_PATH, 0, winreg.KEY_SET_VALUE) as key:
            winreg.SetValueEx(key, REG_VALUE_NAME, 0, winreg.REG_SZ, cmd)
        return {"autostartEnabled": True, "command": cmd}
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, REG_RUN_PATH, 0, winreg.KEY_SET_VALUE) as key:
            winreg.DeleteValue(key, REG_VALUE_NAME)
    except FileNotFoundError:
        pass
    return {"autostartEnabled": False, "command": None}


def detect_running_browsers() -> list[str]:
    targets = {"chrome.exe": "chrome"}
    found: set[str] = set()
    try:
        out = subprocess.check_output(
            ["tasklist", "/FO", "CSV", "/NH"],
            text=True,
            encoding="utf-8",
            errors="ignore",
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            timeout=5,
        )
        for line in out.splitlines():
            parts = line.strip().split(",")
            if not parts:
                continue
            exe = parts[0].strip('"').lower()
            if exe in targets:
                found.add(targets[exe])
    except Exception:
        pass
    return sorted(found)


def find_daemon_pids() -> list[int]:
    ps_script = (
        "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | "
        "Where-Object { $_.CommandLine -like '*gemini-app-mcp*' -and $_.CommandLine -like '*--serve*' } | "
        "Select-Object -ExpandProperty ProcessId"
    )
    pids: list[int] = []
    try:
        out = subprocess.check_output(
            ["powershell", "-NoProfile", "-Command", ps_script],
            text=True,
            encoding="utf-8",
            errors="ignore",
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            timeout=8,
        )
        for token in out.split():
            if token.isdigit():
                pids.append(int(token))
    except Exception:
        pass
    return pids


def spawn_daemon_detached_wmi() -> tuple[int | None, str]:
    """Spawn node --serve via WMI Win32_Process.Create so it breaks away from AGY's Windows Job Object."""
    node_exe = resolve_node_exe()
    cmd_line = f'"{node_exe}" "{DIST_INDEX}" --serve --extension-port {PORT}'
    ps_script = (
        "$ErrorActionPreference = 'Stop'; "
        "$startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }; "
        "$res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ "
        "CommandLine = $env:GEMINI_CIM_CMD; "
        "CurrentDirectory = $env:GEMINI_CIM_CWD; "
        "ProcessStartupInformation = $startup }; "
        "@{ ReturnValue = $res.ReturnValue; ProcessId = $res.ProcessId } | ConvertTo-Json -Compress"
    )
    env = os.environ.copy()
    env["GEMINI_CIM_CMD"] = cmd_line
    env["GEMINI_CIM_CWD"] = str(REPO_DIR)
    try:
        out = subprocess.check_output(
            ["powershell", "-NoProfile", "-Command", ps_script],
            env=env,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            timeout=10,
        ).strip()
        data = json.loads(out)
        if int(data.get("ReturnValue", -1)) == 0 and data.get("ProcessId"):
            return int(data["ProcessId"]), "wmi"
        return None, f"wmi_return_{data.get('ReturnValue')}"
    except Exception as exc:
        return None, f"wmi_error:{exc}"


def _ensure_daemon() -> tuple[int, dict]:
    if is_port_listening():
        pids = find_daemon_pids()
        return 0, {"ok": True, "alreadyRunning": True, "port": PORT, "pids": pids}
    if not DIST_INDEX.exists():
        return 1, {"ok": False, "error": f"Missing built entry: {DIST_INDEX}"}

    pid, method = spawn_daemon_detached_wmi()
    if pid is None:
        env = os.environ.copy()
        env["GEMINI_DRIVER"] = "extension"
        env["GEMINI_EXTENSION_PORT"] = str(PORT)
        flags = (
            getattr(subprocess, "CREATE_NO_WINDOW", 0)
            | getattr(subprocess, "DETACHED_PROCESS", 0)
            | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
        )
        proc = subprocess.Popen(
            [resolve_node_exe(), str(DIST_INDEX), "--serve", "--extension-port", str(PORT)],
            cwd=str(REPO_DIR),
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            close_fds=True,
            creationflags=flags,
        )
        pid = proc.pid
        method = f"popen_fallback({method})"

    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline:
        if is_port_listening():
            return 0, {"ok": True, "started": True, "pid": pid, "launchMethod": method, "port": PORT}
        time.sleep(0.15)

    return 1, {
        "ok": False,
        "error": f"Daemon did not start listening on {HOST}:{PORT} within 5s",
        "pid": pid,
        "launchMethod": method,
    }


def cmd_ensure_daemon(_args: argparse.Namespace) -> int:
    code, payload = _ensure_daemon()
    stream = sys.stdout if code == 0 else sys.stderr
    print(json.dumps(payload, ensure_ascii=False), file=stream)
    return code


def _stop_daemon() -> tuple[int, dict]:
    killed: list[int] = []
    try:
        for pid in find_daemon_pids():
            subprocess.run(
                ["taskkill", "/PID", str(pid), "/F"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                timeout=5,
            )
            killed.append(pid)
    except Exception as exc:
        return 1, {"ok": False, "error": str(exc)}

    return 0, {"ok": True, "killedPids": killed, "portListening": is_port_listening()}


def cmd_stop_daemon(_args: argparse.Namespace) -> int:
    code, payload = _stop_daemon()
    stream = sys.stdout if code == 0 else sys.stderr
    print(json.dumps(payload, ensure_ascii=False), file=stream)
    return code


def cmd_status(_args: argparse.Namespace) -> int:
    auto_cmd = get_autostart_command()
    pids = find_daemon_pids()
    result = {
        "daemonListening": is_port_listening(),
        "daemonPids": pids,
        "host": HOST,
        "port": PORT,
        "distExists": DIST_INDEX.exists(),
        "pairing": read_sanitized_pair_info(),
        "autostartEnabled": auto_cmd is not None,
        "autostartCommand": auto_cmd,
        "runningBrowsers": detect_running_browsers(),
        "extensionDir": str(EXT_DIR),
        "gemsCatalogPath": str(GEMS_CATALOG),
        "gemsLockExists": GEMS_LOCK_FILE.exists(),
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


def _normalize_auth_user(raw: str | None) -> str | None:
    if raw is None:
        return None
    val = str(raw).strip()
    if not val:
        return ""
    if not re.fullmatch(r"\d+", val):
        raise ValueError(f'Invalid --auth-user "{raw}": expected a non-negative integer like "0" or "1" (or empty string).')
    return val


def _normalize_account_tier(raw: str | None) -> str:
    val = str(raw or "").strip().lower()
    if val in {"pro", "ultra", "auto"}:
        return val
    return "pro"


def _update_local_config(auth_user: str | None = None, account_tier: str | None = None) -> dict:
    if not EXT_LOCAL_CFG.exists():
        raise FileNotFoundError(f"Missing extension local config: {EXT_LOCAL_CFG}")
    data = json.loads(EXT_LOCAL_CFG.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("Invalid extension local-config.json format")
    prev_auth = str(data.get("authUser") or "")
    prev_tier = str(data.get("accountTier") or "")
    if auth_user is not None:
        data["authUser"] = auth_user
    if account_tier is not None:
        data["accountTier"] = _normalize_account_tier(account_tier)
    EXT_LOCAL_CFG.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return {
        "updated": True,
        "previousAuthUser": prev_auth,
        "authUser": str(data.get("authUser") or ""),
        "previousAccountTier": prev_tier or "pro",
        "accountTier": str(data.get("accountTier") or "pro"),
    }


def _collect_health_snapshot(auth_user: str | None = None) -> dict:
    listening = is_port_listening()
    snapshot: dict = {
        "ok": False,
        "daemonListening": listening,
        "daemonPids": find_daemon_pids(),
        "port": PORT,
        **({"authUser": auth_user} if auth_user else {}),
        "pairing": read_sanitized_pair_info(),
        "runningBrowsers": detect_running_browsers(),
        "extensionConnected": False,
        "extensionVersion": None,
        "customGemsCount": 0,
        "customGems": [],
    }
    if not listening:
        snapshot["error"] = f"Daemon is not listening on {HOST}:{PORT}"
        return snapshot

    try:
        status_args: dict = {"ensureOpen": False}
        if auth_user:
            status_args["authUser"] = auth_user
        status_res = mcp_call_tool("gemini_status", status_args, timeout=10.0)
        diag = status_res.get("diagnostics") if isinstance(status_res.get("diagnostics"), dict) else {}
        ext_connected = bool(diag.get("extensionConnected"))
        snapshot["extensionConnected"] = ext_connected
        snapshot["extensionVersion"] = diag.get("extensionVersion")
        snapshot["mcpStatusOk"] = bool(status_res.get("ok"))
        if isinstance(status_res.get("tokenStatus"), dict):
            snapshot["tokenStatus"] = status_res["tokenStatus"]
        if ext_connected:
            try:
                gems_args: dict = {"includeHidden": False}
                if auth_user:
                    gems_args["authUser"] = auth_user
                gems_res = mcp_call_tool("gemini_list_gems", gems_args, timeout=32.0)
                gems = gems_res.get("gems") if isinstance(gems_res.get("gems"), list) else []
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
                snapshot["customSkillsCount"] = len(custom)
                snapshot["customGemsCount"] = len(custom)
                snapshot["customGems"] = custom
            except Exception as gem_exc:
                snapshot["gemsProbeError"] = str(gem_exc)
        snapshot["ok"] = bool(listening and ext_connected)
    except Exception as exc:
        snapshot["error"] = str(exc)
    return snapshot


def cmd_health(args: argparse.Namespace) -> int:
    try:
        auth_user = _normalize_auth_user(getattr(args, "auth_user", None))
    except ValueError as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1
    snap = _collect_health_snapshot(auth_user=auth_user or None)
    print(json.dumps(snap, ensure_ascii=False, indent=2))
    return 0 if snap.get("ok") else 1


def _reload_all(auth_user: str | None = None) -> tuple[int, dict]:
    reload_script = REPO_DIR / "scripts" / "dev-reload.mjs"
    if not reload_script.exists():
        return 1, {"ok": False, "error": f"Missing {reload_script}"}
    proc = subprocess.run(
        [resolve_node_exe(), str(reload_script)],
        cwd=str(REPO_DIR),
        text=True,
        encoding="utf-8",
        errors="replace",
        capture_output=True,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        timeout=45,
    )
    fallback_restart = None
    if proc.returncode != 0 or not is_port_listening():
        _, stop_info = _stop_daemon()
        _, start_info = _ensure_daemon()
        fallback_restart = {"stop": stop_info, "start": start_info}
    # Wait briefly for extension reconnect after reload
    deadline = time.monotonic() + 8.0
    health = _collect_health_snapshot(auth_user=auth_user or None)
    while not health.get("ok") and time.monotonic() < deadline:
        time.sleep(0.4)
        health = _collect_health_snapshot(auth_user=auth_user or None)
    output = {
        "ok": bool(health.get("ok")),
        "reloadScriptExitCode": proc.returncode,
        "reloadStdout": [ln for ln in proc.stdout.splitlines() if ln.strip()][-4:],
        **({"fallbackRestart": fallback_restart} if fallback_restart is not None else {}),
        "health": health,
    }
    return (0 if output["ok"] else 1), output


def cmd_reload(_args: argparse.Namespace) -> int:
    code, output = _reload_all()
    stream = sys.stdout if code == 0 or "health" in output else sys.stderr
    print(json.dumps(output, ensure_ascii=False, indent=2), file=stream)
    return code


def _sync_gems(
    catalog_file: str | None = None,
    dry_run: bool = False,
    only: list[str] | None = None,
    auth_user: str | None = None,
) -> tuple[int, dict]:
    catalog_path = Path(catalog_file) if catalog_file else GEMS_CATALOG
    if not catalog_path.exists():
        return 1, {"ok": False, "error": f"Catalog not found: {catalog_path}"}
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    gems_spec = catalog.get("gems") if isinstance(catalog, dict) else None
    if not isinstance(gems_spec, list) or not gems_spec:
        return 1, {"ok": False, "error": "Catalog contains no gems entries"}

    only_filter = {s.strip().lower() for s in (only or []) if s.strip()}
    selected = [
        g for g in gems_spec
        if not only_filter
        or str(g.get("slug", "")).lower() in only_filter
        or str(g.get("name", "")).lower() in only_filter
    ]
    if not selected:
        return 1, {"ok": False, "error": f"No gems matched --only filter: {sorted(only_filter)}"}

    if dry_run:
        return 0, {
            "ok": True,
            "dryRun": True,
            **({"authUser": auth_user} if auth_user else {}),
            "catalogPath": str(catalog_path),
            "count": len(selected),
            "gems": [
                {
                    "slug": g.get("slug"),
                    "name": g.get("name"),
                    "recommendedModel": g.get("recommendedModel"),
                    "promptChars": len(str(g.get("prompt") or "")),
                }
                for g in selected
            ],
        }

    results: list[dict] = []
    lock_entries: dict[str, dict] = {}
    target_slot = auth_user or "0"
    if GEMS_LOCK_FILE.exists():
        try:
            prev = json.loads(GEMS_LOCK_FILE.read_text(encoding="utf-8"))
            if prev.get("authUser") == target_slot and isinstance(prev.get("gems"), dict):
                lock_entries.update(prev["gems"])
        except Exception:
            pass

    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
    any_error = False
    cloud_skills_restricted = False
    for spec in selected:
        slug = str(spec.get("slug") or "").strip()
        name = str(spec.get("name") or "").strip()
        description = str(spec.get("description") or "").strip()
        prompt = str(spec.get("prompt") or "").strip()
        enabled = bool(spec.get("enabled", False))
        try:
            tool_args: dict = {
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
            gem_obj = res.get("gem") if isinstance(res.get("gem"), dict) else {}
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
                lock_entries[slug] = {
                    "id": gem_id,
                    "name": gem_obj.get("name") or slug,
                    "displayName": name,
                    "kind": gem_obj.get("kind") or "skill",
                    "enabled": gem_obj.get("enabled", enabled),
                    "recommendedModel": spec.get("recommendedModel") or "Neon",
                    "syncedAt": now_iso,
                }
        except Exception as exc:
            msg = str(exc)
            if "FAST_SKILL_CREATE_FAILED" in msg and "[1003]" in msg:
                cloud_skills_restricted = True
                break
            any_error = True
            results.append({"slug": slug, "name": name, "ok": False, "error": msg})

    if cloud_skills_restricted:
        results = []
        if not only_filter:
            lock_entries = {}
        for spec in selected:
            slug = str(spec.get("slug") or "").strip()
            name = str(spec.get("name") or "").strip()
            canonical = slug or name
            local_id = f"local:{canonical}"
            results.append(
                {
                    "slug": slug,
                    "name": canonical,
                    "displayName": name,
                    "kind": "skill",
                    "enabled": False,
                    "action": "local_catalog_fallback",
                    "mode": "local_catalog_fallback",
                    "id": local_id,
                    "ok": True,
                }
            )
            if canonical:
                lock_entries[canonical] = {
                    "id": local_id,
                    "name": canonical,
                    "displayName": name,
                    "kind": "skill",
                    "mode": "local_catalog_fallback",
                    "enabled": False,
                    "recommendedModel": spec.get("recommendedModel") or "Neon",
                    "syncedAt": now_iso,
                }
        any_error = False

    if lock_entries:
        GEMS_LOCK_FILE.parent.mkdir(parents=True, exist_ok=True)
        GEMS_LOCK_FILE.write_text(
            json.dumps(
                {
                    "updatedAt": now_iso,
                    "authUser": target_slot,
                    **({"mode": "local_catalog_fallback", "cloudSkillsRestricted": True} if cloud_skills_restricted else {}),
                    "catalogPath": str(catalog_path),
                    "gems": lock_entries,
                },
                ensure_ascii=False,
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )

    payload = {
        "ok": not any_error,
        "authUser": target_slot,
        **({"mode": "local_catalog_fallback", "cloudSkillsRestricted": True, "warning": "Google returned [1003] on SMuXte (this account has not enabled cloud /skills creation); AGY skills are active via local catalog transparent mount."} if cloud_skills_restricted else {}),
        "catalogPath": str(catalog_path),
        "lockFile": str(GEMS_LOCK_FILE),
        "results": results,
    }
    return (0 if not any_error else 1), payload


def cmd_sync_gems(args: argparse.Namespace) -> int:
    try:
        auth_user = _normalize_auth_user(getattr(args, "auth_user", None))
    except ValueError as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1
    code, payload = _sync_gems(
        catalog_file=args.file,
        dry_run=bool(args.dry_run),
        only=args.only,
        auth_user=auth_user or None,
    )
    stream = sys.stdout if code == 0 or "results" in payload else sys.stderr
    print(json.dumps(payload, ensure_ascii=False, indent=2), file=stream)
    return code


def cmd_onboard(args: argparse.Namespace) -> int:
    try:
        auth_user = _normalize_auth_user(getattr(args, "auth_user", None))
    except ValueError as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1

    tier_arg = getattr(args, "tier", None)
    norm_tier = _normalize_account_tier(tier_arg) if tier_arg is not None else "pro"
    default_update: dict | None = None
    if getattr(args, "set_default", False) or tier_arg is not None:
        try:
            default_update = _update_local_config(
                auth_user=auth_user if getattr(args, "set_default", False) else None,
                account_tier=norm_tier,
            )
        except Exception as exc:
            print(json.dumps({"ok": False, "error": f"Failed to update local-config.json: {exc}"}, ensure_ascii=False), file=sys.stderr)
            return 1

    reload_code, reload_res = _reload_all(auth_user=auth_user or None)
    health = reload_res.get("health") if isinstance(reload_res.get("health"), dict) else {}
    ext_connected = bool(health.get("extensionConnected"))

    usage_summary: dict | None = None
    usage_warning: str | None = None
    usage_error: str | None = None
    sync_code = 1
    sync_res: dict = {"ok": False, "skipped": True, "reason": "Extension not connected"}

    if reload_code == 0 and ext_connected:
        try:
            usage_args: dict = {"forceRefresh": True}
            if auth_user:
                usage_args["authUser"] = auth_user
            u = mcp_call_tool("gemini_usage", usage_args, timeout=32.0)
            usage_summary = {
                "ok": bool(u.get("ok")),
                "subscriptionTier": u.get("subscriptionTier"),
                "windows": u.get("windows") or [],
                **({"usageUnsupported": True} if u.get("usageUnsupported") else {}),
            }
            if u.get("warning"):
                usage_warning = str(u.get("warning"))
        except Exception as exc:
            msg = str(exc)
            if "ViewerRpcs.getUserStatus" in msg or "field does not exist" in msg:
                usage_warning = msg
            else:
                usage_error = msg

        sync_code, sync_res = _sync_gems(
            catalog_file=getattr(args, "file", None),
            dry_run=False,
            only=getattr(args, "only", None),
            auth_user=auth_user or None,
        )

    overall_ok = bool(reload_code == 0 and ext_connected and sync_code == 0 and usage_error is None)
    skills_warning = sync_res.get("warning") if isinstance(sync_res, dict) else None
    output = {
        "ok": overall_ok,
        "authUser": auth_user or "0",
        "accountTier": norm_tier,
        **({"defaultConfigUpdate": default_update} if default_update is not None else {}),
        "extensionConnected": ext_connected,
        "extensionVersion": health.get("extensionVersion"),
        "daemonPids": health.get("daemonPids") or [],
        **({"usage": usage_summary} if usage_summary is not None else {}),
        **({"usageWarning": usage_warning} if usage_warning is not None else {}),
        **({"usageError": usage_error} if usage_error is not None else {}),
        **({"skillsWarning": skills_warning} if skills_warning else {}),
        "skillsSync": sync_res,
    }
    print(json.dumps(output, ensure_ascii=False, indent=2))
    return 0 if overall_ok else 1


def _iter_scan_files(raw_paths: list[str]) -> list[Path]:
    files: list[Path] = []
    for raw in raw_paths:
        p = Path(raw)
        if not p.exists():
            raise FileNotFoundError(f"Path not found: {raw}")
        if p.is_symlink():
            continue
        if p.is_file():
            files.append(p)
        elif p.is_dir():
            for root, dirnames, filenames in os.walk(p):
                dirnames[:] = [
                    d for d in dirnames
                    if d not in SKIP_DIRS and not (Path(root) / d).is_symlink()
                ]
                for fname in filenames:
                    candidate = Path(root) / fname
                    if not candidate.is_symlink():
                        files.append(candidate)
    return files


def _scan_files_for_secrets(files: list[Path]) -> tuple[int, list[dict]]:
    bridge_token = _read_bridge_token()
    findings: list[dict] = []
    checked = 0
    for fpath in files:
        if SECRET_FILE_NAME_RE.search(fpath.name):
            findings.append({"file": str(fpath), "line": 0, "rule": "blocked_secret_filename"})
            checked += 1
            continue
        try:
            raw_bytes = fpath.read_bytes()
        except OSError as exc:
            findings.append({"file": str(fpath), "line": 0, "rule": f"unreadable:{exc}"})
            continue
        if raw_bytes.startswith((b"\xff\xfe", b"\xfe\xff")):
            checked += 1
            text = raw_bytes.decode("utf-16", errors="ignore")
        elif b"\x00" in raw_bytes[:4096]:
            continue
        else:
            checked += 1
            text = raw_bytes.decode("utf-8", errors="ignore")
        for lineno, line in enumerate(text.splitlines(), start=1):
            if bridge_token and bridge_token in line:
                findings.append({"file": str(fpath), "line": lineno, "rule": "local_bridge_token_leak"})
            for rule_name, pattern in SECRET_PATTERNS:
                if pattern.search(line):
                    findings.append({"file": str(fpath), "line": lineno, "rule": rule_name})
    return checked, findings


def cmd_redact_check(args: argparse.Namespace) -> int:
    try:
        files = _iter_scan_files(args.paths)
    except FileNotFoundError as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1

    checked, findings = _scan_files_for_secrets(files)
    report = {
        "ok": len(findings) == 0,
        "checkedFiles": checked,
        "findingsCount": len(findings),
        "findings": findings[:50],
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if not findings else 2


def _build_tree_lines(root: Path, max_depth: int = 3, max_entries: int = 250) -> list[str]:
    lines: list[str] = []
    root_depth = len(root.resolve().parts)
    for cur_root, dirnames, filenames in os.walk(root):
        cur_path = Path(cur_root)
        rel = cur_path.relative_to(root)
        depth = 0 if rel == Path(".") else len(rel.parts)
        dirnames[:] = sorted(
            d for d in dirnames
            if d not in SKIP_DIRS and not d.startswith(".git") and not (cur_path / d).is_symlink()
        )
        if depth >= max_depth:
            dirnames[:] = []
        indent = "  " * depth
        if rel != Path("."):
            lines.append(f"{indent}{rel.name}/")
            if len(lines) >= max_entries:
                lines.append("... (tree truncated)")
                return lines
        for fname in sorted(filenames):
            if SECRET_FILE_NAME_RE.search(fname):
                continue
            cand = cur_path / fname
            if cand.is_symlink():
                continue
            lines.append(f"{indent}{'  ' if rel != Path('.') else ''}{fname}")
            if len(lines) >= max_entries:
                lines.append("... (tree truncated)")
                return lines
        _ = root_depth
    return lines


def cmd_pack_context(args: argparse.Namespace) -> int:
    ws = Path(args.workspace).resolve()
    if not ws.exists() or not ws.is_dir():
        print(json.dumps({"ok": False, "error": f"Workspace directory not found: {args.workspace}"}, ensure_ascii=False), file=sys.stderr)
        return 1

    max_chars = max(4_000, min(500_000, int(args.max_chars)))
    depth = max(1, min(6, int(args.depth)))
    target_files: list[Path] = []
    for raw_f in (args.files or []):
        fp = Path(raw_f)
        if not fp.is_absolute():
            fp = (ws / fp).resolve()
        else:
            fp = fp.resolve()
        if not fp.exists():
            print(json.dumps({"ok": False, "error": f"Attached file not found: {raw_f}"}, ensure_ascii=False), file=sys.stderr)
            return 1
        if fp.is_dir():
            target_files.extend(_iter_scan_files([str(fp)]))
        else:
            target_files.append(fp)

    # Mandatory secret redaction check across explicitly packed files (and light tree check)
    scan_targets = target_files if target_files else _iter_scan_files([str(ws)])
    checked, findings = _scan_files_for_secrets(scan_targets)
    non_filename_findings = [f for f in findings if f.get("rule") != "blocked_secret_filename"]
    blocked = findings if target_files else non_filename_findings
    if blocked:
        print(
            json.dumps(
                {
                    "ok": False,
                    "blockedByRedactCheck": True,
                    "checkedFiles": checked,
                    "findingsCount": len(blocked),
                    "findings": blocked[:20],
                },
                ensure_ascii=False,
                indent=2,
            ),
            file=sys.stderr,
        )
        return 2

    sections: list[str] = [
        f"# Workspace Orientation Snapshot: {ws.name}",
        f"- Root: `{ws}`",
        f"- Generated: `{dt.datetime.now(dt.timezone.utc).isoformat()}`",
        "",
        "## Directory Tree",
        "```text",
        *_build_tree_lines(ws, max_depth=depth),
        "```",
    ]

    if (ws / ".git").exists():
        try:
            st = subprocess.check_output(
                ["git", "-C", str(ws), "status", "--short"],
                text=True,
                encoding="utf-8",
                errors="replace",
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                timeout=8,
            ).strip()
            df = subprocess.check_output(
                ["git", "-C", str(ws), "diff", "--stat"],
                text=True,
                encoding="utf-8",
                errors="replace",
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                timeout=8,
            ).strip()
            sections.extend([
                "",
                "## Git Summary",
                "```text",
                st or "(clean working tree)",
                *(["", df] if df else []),
                "```",
            ])
        except Exception:
            pass

    budget_used = sum(len(s) + 1 for s in sections)
    inlined_files: list[str] = []
    truncated_files: list[str] = []
    for fp in target_files:
        if SECRET_FILE_NAME_RE.search(fp.name):
            continue
        try:
            raw_bytes = fp.read_bytes()
        except OSError:
            continue
        if b"\x00" in raw_bytes[:4096]:
            continue
        text = raw_bytes.decode("utf-8", errors="replace")
        try:
            rel_label = str(fp.relative_to(ws))
        except ValueError:
            rel_label = str(fp)
        numbered = "\n".join(f"{idx}: {ln}" for idx, ln in enumerate(text.splitlines(), start=1))
        block = f"\n## File: `{rel_label}`\n```text\n{numbered}\n```"
        if budget_used + len(block) > max_chars:
            remaining = max_chars - budget_used
            if remaining > 500:
                clipped = numbered[: remaining - 200]
                sections.append(f"\n## File: `{rel_label}` (truncated)\n```text\n{clipped}\n... [TRUNCATED]\n```")
                budget_used = max_chars
            truncated_files.append(rel_label)
            continue
        sections.append(block)
        budget_used += len(block)
        inlined_files.append(rel_label)

    content = "\n".join(sections) + "\n"
    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(content, encoding="utf-8")
        print(
            json.dumps(
                {
                    "ok": True,
                    "out": str(out_path),
                    "chars": len(content),
                    "checkedFiles": checked,
                    "inlinedFiles": inlined_files,
                    "truncatedFiles": truncated_files,
                },
                ensure_ascii=False,
                indent=2,
            )
        )
    else:
        print(content, end="")
    return 0


def cmd_autostart(args: argparse.Namespace) -> int:
    action = args.action
    if action == "status":
        cmd = get_autostart_command()
        print(json.dumps({"autostartEnabled": cmd is not None, "command": cmd}, ensure_ascii=False, indent=2))
        return 0
    res = set_autostart(action == "on")
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0


def cmd_cleanup_untitled(args: argparse.Namespace) -> int:
    try:
        res = mcp_call_tool(
            "gemini_sessions",
            {
                "action": "sweep_untitled",
                "dryRun": bool(args.dry_run),
                "limit": int(args.limit),
            },
            timeout=60.0,
        )
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False, indent=2), file=sys.stderr)
        return 1
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0 if res.get("ok") else 1


def cmd_copy_ext_path(_args: argparse.Namespace) -> int:
    ext_str = str(EXT_DIR)
    copied = False
    try:
        subprocess.run(
            ["clip.exe"],
            input=ext_str.encode("utf-16-le"),
            check=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            timeout=5,
        )
        copied = True
    except Exception:
        copied = False

    print(
        json.dumps(
            {
                "copiedToClipboard": copied,
                "extensionDir": ext_str,
                "steps": [
                    "在 Chrome 地址栏打开 chrome://extensions",
                    "打开右上角「开发者模式」",
                    "加载已解压的扩展，按当前 Profile 单独完成配对",
                ],
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


def cmd_refresh_token(args: argparse.Namespace) -> int:
    try:
        auth_user = _normalize_auth_user(getattr(args, "auth_user", None))
    except ValueError as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1

    if not is_port_listening():
        print(
            json.dumps(
                {"ok": False, "error": f"Daemon is not listening on {HOST}:{PORT}"},
                ensure_ascii=False,
                indent=2,
            ),
            file=sys.stderr,
        )
        return 1

    call_args: dict = {
        "ensureOpen": False,
        "refreshToken": True,
        "includeUsage": not bool(getattr(args, "no_usage", False)),
    }
    if auth_user:
        call_args["authUser"] = auth_user

    try:
        res = mcp_call_tool("gemini_status", call_args, timeout=35.0)
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False, indent=2), file=sys.stderr)
        return 1

    refresh_info = res.get("tokenRefresh") if isinstance(res.get("tokenRefresh"), dict) else None
    token_status = res.get("tokenStatus") if isinstance(res.get("tokenStatus"), dict) else None
    diag = res.get("diagnostics") if isinstance(res.get("diagnostics"), dict) else {}
    ok = bool(refresh_info.get("ok")) if refresh_info is not None else False
    output = {
        "ok": ok,
        "extensionConnected": bool(diag.get("extensionConnected")),
        "extensionVersion": diag.get("extensionVersion"),
        **({"tokenRefresh": refresh_info} if refresh_info is not None else {}),
        **({"tokenStatus": token_status} if token_status is not None else {}),
        **({"usage": res.get("usage")} if isinstance(res.get("usage"), dict) else {}),
        **({"error": refresh_info.get("error")} if refresh_info and refresh_info.get("error") else {}),
    }
    print(json.dumps(output, ensure_ascii=False, indent=2))
    return 0 if ok else 1


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Gemini App Quota Bridge CLI (v1.1)")
    sub = p.add_subparsers(dest="command", required=True)

    sub.add_parser("ensure-daemon", help="Check Chrome pool availability in pool mode")
    sub.add_parser("stop-daemon", help="Stop background gemini-app-mcp daemon")
    sub.add_parser("status", help="Show sanitized local bridge/daemon/browser status")
    p_health = sub.add_parser("health", help="Run end-to-end MCP probe against daemon and Chrome extension")
    p_health.add_argument("--auth-user", help="Optional Google account slot (/u/N)")
    p_refresh = sub.add_parser(
        "refresh-token",
        help="Force-refresh Gemini session XSRF token (with silent background recovery if expired)",
    )
    p_refresh.add_argument("--auth-user", help="Optional Google account slot (/u/N)")
    p_refresh.add_argument("--no-usage", action="store_true", help="Skip quota verification after refreshing token")
    sub.add_parser("reload", help="Hot-reload Chrome extension, clear session auth cache, restart daemon, and verify health")

    p_sync = sub.add_parser("sync-gems", help="Idempotently sync AGY Native Skills catalog to Gemini App")
    p_sync.add_argument("--file", help="Optional custom gems JSON catalog path")
    p_sync.add_argument("--dry-run", action="store_true", help="Preview Skills without calling Gemini App")
    p_sync.add_argument("--only", nargs="+", help="Sync only specified slug(s) or name(s)")
    p_sync.add_argument("--auth-user", help="Optional Google account slot (/u/N)")

    p_onboard = sub.add_parser(
        "onboard",
        aliases=["switch-account"],
        help="One-click after switching Google account: clear cache, reload bridge, check usage, and sync all AGY Skills",
    )
    p_onboard.add_argument("--auth-user", help='Optional Google account slot (/u/N, e.g. "3"; pass "" with --set-default to reset)')
    p_onboard.add_argument("--set-default", action="store_true", help="Persist --auth-user into extension/local-config.json as default")
    p_onboard.add_argument("--tier", choices=["pro", "ultra", "auto"], default=None, help="Account tier to persist into local-config.json (default: pro)")
    p_onboard.add_argument("--file", help="Optional custom gems JSON catalog path")
    p_onboard.add_argument("--only", nargs="+", help="Sync only specified slug(s) or name(s)")

    p_redact = sub.add_parser("redact-check", help="Scan local files/dirs for secrets before uploading to Gemini App")
    p_redact.add_argument("paths", nargs="+", help="File or directory paths to scan")

    p_pack = sub.add_parser("pack-context", help="GemBridge-style 1-shot workspace orientation snapshot with mandatory secret redaction check")
    p_pack.add_argument("workspace", help="Workspace root directory")
    p_pack.add_argument("--files", nargs="*", help="Specific files or directories to inline with line numbers")
    p_pack.add_argument("--out", help="Optional Markdown file path to write snapshot")
    p_pack.add_argument("--max-chars", type=int, default=120000, help="Character budget cap (default: 120000)")
    p_pack.add_argument("--depth", type=int, default=3, help="Max directory tree depth (default: 3)")

    p_auto = sub.add_parser("autostart", help="Manage Windows login silent autostart")
    p_auto.add_argument("action", choices=["on", "off", "status"])

    p_clean = sub.add_parser(
        "cleanup-untitled",
        help="Safely detect and delete orphan Untitled ghost conversations on Gemini Web",
    )
    p_clean.add_argument("--dry-run", action="store_true", help="Preview orphan Untitled conversations without deleting")
    p_clean.add_argument("--limit", type=int, default=100, help="Max recent conversations to scan (default: 100)")

    sub.add_parser("copy-ext-path", help="Copy extension folder path to clipboard and show load steps")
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
            args.command == "autostart" and args.action == "on"
        ):
            print(json.dumps({"ok": False, "error": "Chrome pool active. Manage individual profiles via gemini_orchestrator."}))
            return 2
    handlers = {
        "ensure-daemon": cmd_ensure_daemon,
        "stop-daemon": cmd_stop_daemon,
        "status": cmd_status,
        "health": cmd_health,
        "refresh-token": cmd_refresh_token,
        "reload": cmd_reload,
        "sync-gems": cmd_sync_gems,
        "onboard": cmd_onboard,
        "switch-account": cmd_onboard,
        "redact-check": cmd_redact_check,
        "pack-context": cmd_pack_context,
        "autostart": cmd_autostart,
        "cleanup-untitled": cmd_cleanup_untitled,
        "copy-ext-path": cmd_copy_ext_path,
    }
    return handlers[args.command](args)


if __name__ == "__main__":
    raise SystemExit(main())
