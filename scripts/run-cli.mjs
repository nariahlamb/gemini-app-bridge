import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const cliPath = path.join(rootDir, "integrations", "antigravity-plugin", "cli.py");

function findPython() {
  const candidates =
    process.platform === "win32"
      ? [
          { cmd: "python", prefix: [] },
          { cmd: "py", prefix: ["-3"] },
          { cmd: "python3", prefix: [] },
        ]
      : [
          { cmd: "python3", prefix: [] },
          { cmd: "python", prefix: [] },
        ];

  for (const c of candidates) {
    const res = spawnSync(c.cmd, [...c.prefix, "--version"], {
      stdio: "ignore",
      windowsHide: true,
    });
    if (!res.error && res.status === 0) {
      return c;
    }
  }
  return null;
}

const py = findPython();
if (!py) {
  console.error("Python 3.10+ is required to run this command, but no python/python3/py executable was found in PATH.");
  process.exit(1);
}

const args = [...py.prefix, cliPath, ...process.argv.slice(2)];
const env = { ...process.env, GEMINI_BRIDGE_REPO: rootDir };
const result = spawnSync(py.cmd, args, {
  cwd: rootDir,
  env,
  stdio: "inherit",
});

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
