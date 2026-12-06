import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const pluginSrcDir = path.join(rootDir, "integrations", "antigravity-plugin");
const targetPluginDir = path.join(os.homedir(), ".gemini", "config", "plugins", "gemini-app");
const distIndex = path.join(rootDir, "dist", "index.js");
const rawPort = (process.env.GEMINI_EXTENSION_PORT || "17321").trim();
const port = Number.parseInt(rawPort, 10);
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error(`Invalid GEMINI_EXTENSION_PORT "${rawPort}". Expected integer 1024..65535.`);
}

async function copyDirFiltered(src, dest) {
  await fs.mkdir(dest, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    if (
      entry.name === "__pycache__" ||
      entry.name === "mcp_config.json" ||
      entry.name === "repo_location.json" ||
      entry.name.endsWith(".pyc")
    ) {
      continue;
    }
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      await copyDirFiltered(srcPath, destPath);
    } else if (entry.isFile()) {
      await fs.copyFile(srcPath, destPath);
    }
  }
}

async function main() {
  try {
    await fs.access(distIndex);
  } catch {
    throw new Error(`Missing built entry: ${distIndex}. Run "npm run build" first.`);
  }

  // 1. Run core bridge setup (creates/reuses bridge.json and extension/local-config.json)
  execFileSync(process.execPath, [path.join(__dirname, "setup.mjs")], {
    cwd: rootDir,
    stdio: "inherit",
    env: process.env,
  });

  // 2. Copy Antigravity plugin files into ~/.gemini/config/plugins/gemini-app
  await copyDirFiltered(pluginSrcDir, targetPluginDir);

  // 3. Write machine-local mcp_config.json and repo_location.json (gitignored)
  const mcpConfig = {
    mcpServers: {
      bridge: {
        command: process.execPath,
        args: [distIndex.replace(/\\/g, "/"), "--connect"],
        env: {
          GEMINI_DRIVER: "extension",
          GEMINI_EXTENSION_PORT: String(port),
        },
      },
    },
  };
  await fs.writeFile(
    path.join(targetPluginDir, "mcp_config.json"),
    JSON.stringify(mcpConfig, null, 2) + "\n",
    "utf8",
  );
  await fs.writeFile(
    path.join(targetPluginDir, "repo_location.json"),
    JSON.stringify({ repoDir: rootDir, nodeExe: process.execPath, port }, null, 2) + "\n",
    "utf8",
  );

  const cliPath = path.join(targetPluginDir, "cli.py");
  console.log("");
  console.log("=== Antigravity Plugin Installed ===");
  console.log(`Plugin folder : ${targetPluginDir}`);
  console.log(`Extension dir : ${path.join(rootDir, "extension")}`);
  console.log("");
  console.log("Final two steps:");
  console.log(`1. Load the unpacked extension in Chrome/Vivaldi/Edge (copy path with: python "${cliPath}" copy-ext-path)`);
  console.log(`2. Sync all 5 AGY Native Skills & verify health: python "${cliPath}" onboard`);
}

main().catch((err) => {
  console.error("Antigravity plugin setup failed:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
