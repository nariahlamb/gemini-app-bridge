import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getAppDataDir } from "../dist/config.js";
import { ExtensionBridgeServer } from "../dist/extension/bridge.js";
import { createLogger } from "../dist/logger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const port = Number.parseInt(process.env.GEMINI_EXTENSION_PORT || "17321", 10);
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error(`Invalid GEMINI_EXTENSION_PORT: ${process.env.GEMINI_EXTENSION_PORT}`);
}
const bridgeConfigPath = path.join(getAppDataDir(process.env, process.platform), "bridge.json");

function runPwsh(script) {
  return execFileSync(
    "pwsh",
    [
      "-NoProfile",
      "-Command",
      `$ErrorActionPreference = 'Stop'; [Console]::InputEncoding = [Console]::OutputEncoding = $OutputEncoding = [System.Text.UTF8Encoding]::new($false); ${script}`,
    ],
    { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
}

function isPortOpen(targetPort) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host: "127.0.0.1", port: targetPort });
    sock.setTimeout(250);
    sock.once("connect", () => {
      sock.destroy();
      resolve(true);
    });
    sock.once("error", () => resolve(false));
    sock.once("timeout", () => {
      sock.destroy();
      resolve(false);
    });
  });
}

function stopExistingDaemon() {
  if (process.platform === "win32") {
    runPwsh(`
      $conns = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue
      foreach ($c in $conns) {
        $proc = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
        if ($proc -and $proc.ProcessName -eq 'node') {
          Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
        }
      }
      Start-Sleep -Milliseconds 250
    `);
    return;
  }
  spawnSync("pkill", ["-f", "dist/index.js.*--serve"], { stdio: "ignore" });
}

async function restartDaemon(t0) {
  const distIndex = path.join(rootDir, "dist", "index.js");
  const nodeExe = process.execPath;
  if (process.platform === "win32") {
    const escPsSingle = (v) => String(v).replace(/'/g, "''");
    const cmdLine = `"${nodeExe}" "${distIndex}" --serve --extension-port ${port}`;
    const pidOut = runPwsh(`
      $task = Get-ScheduledTask -TaskName "GeminiAppMcp" -ErrorAction SilentlyContinue
      if ($task) {
        Start-ScheduledTask -TaskName "GeminiAppMcp"
      } else {
        $startup = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly
        $null = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
          CommandLine = '${escPsSingle(cmdLine)}'
          CurrentDirectory = '${escPsSingle(rootDir)}'
          ProcessStartupInformation = $startup
        }
      }
      for ($i = 0; $i -lt 40; $i++) {
        $listen = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue
        if ($listen) {
          Write-Output $listen[0].OwningProcess
          break
        }
        Start-Sleep -Milliseconds 150
      }
    `);
    console.log(JSON.stringify({ daemonPid: Number(pidOut) || null, totalMs: Date.now() - t0 }));
    return;
  }

  const child = spawn(nodeExe, [distIndex, "--serve", "--extension-port", String(port)], {
    cwd: rootDir,
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  for (let i = 0; i < 40; i++) {
    if (await isPortOpen(port)) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  console.log(JSON.stringify({ daemonPid: child.pid ?? null, totalMs: Date.now() - t0 }));
}

async function main() {
  const t0 = Date.now();
  const manifest = JSON.parse(
    await fs.readFile(path.join(rootDir, "extension", "manifest.json"), "utf8"),
  );
  const targetVersion = String(manifest.version || "");

  stopExistingDaemon();
  if (process.platform !== "win32") {
    await new Promise((r) => setTimeout(r, 250));
  }

  const bridge = new ExtensionBridgeServer({ port, bridgeConfigPath }, createLogger(false));
  let reloaded = false;
  try {
    await bridge.start();
    try {
      for (let i = 0; i < 40 && !bridge.isClientConnected(); i++) {
        await new Promise((r) => setTimeout(r, 150));
      }
      const beforeVersion = bridge.extensionVersion;
      const beforeGen = bridge.connectionGeneration;
      if (bridge.isClientConnected()) {
        await bridge.callRpc("reload_extension", {}, 5_000).catch(() => {});
        for (let i = 0; i < 60; i++) {
          await new Promise((r) => setTimeout(r, 150));
          const genChanged = bridge.connectionGeneration > beforeGen;
          if (
            bridge.isClientConnected() &&
            genChanged &&
            (!targetVersion || bridge.extensionVersion === targetVersion)
          ) {
            reloaded = true;
            break;
          }
        }
        await bridge.callRpc("close_managed_tab", {}, 4_000).catch(() => {});
      }
      console.log(
        JSON.stringify({
          reloaded,
          beforeVersion,
          afterVersion: bridge.extensionVersion,
          targetVersion,
          beforeGen,
          afterGen: bridge.connectionGeneration,
          elapsedMs: Date.now() - t0,
        }),
      );
    } finally {
      await bridge.stop();
    }
  } finally {
    try {
      await restartDaemon(t0);
    } catch (restartErr) {
      console.error("Failed to restart GeminiAppMcp daemon:", restartErr);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
