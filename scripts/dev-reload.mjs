import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ExtensionBridgeServer } from "../dist/extension/bridge.js";
import { createLogger } from "../dist/logger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const port = Number.parseInt(process.env.GEMINI_EXTENSION_PORT || "17321", 10);
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error(`Invalid GEMINI_EXTENSION_PORT: ${process.env.GEMINI_EXTENSION_PORT}`);
}
const bridgeConfigPath = path.join(
  process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || "", "AppData", "Local"),
  "gemini-app-mcp",
  "bridge.json",
);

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

async function main() {
  const t0 = Date.now();
  const manifest = JSON.parse(
    await fs.readFile(path.join(rootDir, "extension", "manifest.json"), "utf8"),
  );
  const targetVersion = String(manifest.version || "");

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
      const distIndex = path.join(rootDir, "dist", "index.js");
      const nodeExe = process.execPath;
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
    } catch (restartErr) {
      console.error("Failed to restart GeminiAppMcp daemon:", restartErr);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
