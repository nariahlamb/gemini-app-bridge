import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { GeminiDriver } from "../drivers/types.js";
import type { AskOptions, JobManager, JobSnapshot } from "./job-manager.js";
import { validateSafeOutputPath } from "./artifacts.js";
import { ImagePool, type ImageWorker } from "./image-pool.js";

const root = join(homedir(), ".gemini", "orchestrator");
const pools = new WeakMap<JobManager, ImagePool>();
type Profile = { id: string; enabled: boolean; caps: string[]; port: number };
type Health = { id: string; status: string; activeTasks: number; endpoint: string };
type Policy = { imagePool?: string[]; roots?: string[]; allWorkspaces?: boolean; limit?: number; mode?: string };

function policy(): Policy {
  const file = join(root, "policy.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
}

export function imageProfiles(cfg: Policy): string[] {
  const ids = cfg.imagePool;
  if (!Array.isArray(ids) || !ids.every(id => typeof id === "string" && /^[a-z0-9_-]+$/i.test(id))) return [];
  return [...new Set(ids)];
}

// Check the source files and destination together before every dispatch, including
// wake-up after a cooldown. Never broaden a scoped policy to all workspaces.
export function checkImagePaths(cfg: Policy, args: AskOptions, outputRoot?: string) {
  const dest = args.downloadImagesDir!;
  const paths = [dest, ...(args.files ?? [])];
  if (!paths.every(isAbsolute)) throw Error("Pooled image jobs require absolute paths");
  validateSafeOutputPath(dest, {outputRoot, isDirectory:true});
  if (cfg.allWorkspaces === true) return;
  const allowed = cfg.roots?.some(dir => {
    try {
      const base = realpathSync(dir);
      for (const name of paths) validateSafeOutputPath(name, {outputRoot:base});
      return true;
    } catch { return false; }
  });
  if (!allowed) throw Error("Image inputs and output must share an authorized workspace");
}

function requireJob(reply: { job?: JobSnapshot; error?: string; note?: string }) {
  if (!reply.job) throw Error(reply.error || reply.note || "No child job returned");
  return reply.job;
}

async function available(manager: JobManager, driver: GeminiDriver, coordinator: string, args: AskOptions) {
  const url = (name: string) => new URL("../../orchestrator/" + name + ".mjs", import.meta.url).href;
  const [{loadProfiles}, {connect}, response] = await Promise.all([
    import(url("profiles")), import(url("worker")),
    fetch("http://127.0.0.1:17421/api/state", { signal: AbortSignal.timeout(4000), redirect: "error" }),
  ]);
  if (!response.ok) throw Error("Image pool health unavailable");
  const state = await response.json() as { paused: boolean; profiles: Health[] };
  const cfg = policy(), ids = imageProfiles(cfg);
  if (state.paused || cfg.mode === "off" || ids[0] !== coordinator) throw Error("Image pool paused or disabled");
  checkImagePaths(cfg, args, driver.config.outputRoot);
  const profiles: Profile[] = loadProfiles();
  const primary = profiles.find(p => p.id === coordinator);
  if (primary?.port !== driver.config.extensionPort) throw Error("Image coordinator port mismatch");
  const model = (args.model ?? "Neon").toLowerCase();
  const online = profiles.filter(p => ids.includes(p.id) && p.enabled && p.caps.some(c => c.toLowerCase() === model) &&
    state.profiles.some(h => h.id === p.id && h.status === "online" && h.endpoint === "localhost:" + p.port));
  const limit = Math.min(4, Math.max(1, cfg.limit || 2));
  return {
    ids: ids.filter(id => online.some(p => p.id === id)),
    busy: state.profiles.filter(h => h.activeTasks > 0).map(h => h.id),
    capacity: limit - state.profiles.reduce((n,h) => n + h.activeTasks, 0),
    open(id: string): ImageWorker {
      if (id === coordinator) return {
        ask: async input => requireJob(await manager.submitAsk(input)),
        poll: (jobId, cancel) => manager.pollJob(jobId, {action: cancel ? "cancel" : "poll", waitMs: 5000}),
        close: async () => {},
      };
      const entry = fileURLToPath(new URL("../index.js", import.meta.url));
      const client = connect(online.find(p => p.id === id), {timeout: 60000, entry});
      return {
        ask: async input => requireJob(await client.call("gemini_ask", input)),
        poll: async (jobId, cancel) => requireJob(await client.call("gemini_poll", {jobId, cancel, waitMs: 5000})),
        close: () => client.close(),
      };
    },
  };
}

// Only the first opted-in profile coordinates. Other daemons never recurse.
export function imagePoolFor(driver: GeminiDriver, manager: JobManager) {
  if (driver.connectionMode !== "extension" || !driver.config.bridgeConfigPath) return;
  const existing = pools.get(manager);
  if (existing) return existing;
  const path = resolve(driver.config.bridgeConfigPath);
  if (!path.startsWith(root + sep)) return;
  const [coordinator] = imageProfiles(policy());
  if (!coordinator || path !== join(root, "bridge-" + coordinator, "bridge.json")) return;
  const pool = new ImagePool(args => available(manager, driver, coordinator, args), join(root, "image-cooldown.json"));
  pools.set(manager, pool);
  return pool;
}
