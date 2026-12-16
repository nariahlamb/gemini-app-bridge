import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import type { AskOptions, JobSnapshot } from "./job-manager.js";
import { imageQuotaNotice } from "./image-quota.js";

type Attempt = { profileId: string; jobId?: string; status: string; retryAt?: number; reason?: string };
type Cooldown = { jobId: string; retryAt: number; strikes: number };
type PoolSnapshot = Omit<Partial<JobSnapshot>, "phase"> & {
  jobId: string; status: JobSnapshot["status"]; phase: string; attempts: Attempt[];
  profileId?: string; nextCheckAt?: number;
};
type Task = {
  id: string; startedAt: number; attempts: Attempt[]; phase: string;
  done: Promise<void>; handoff: AbortController; stop: AbortController; nextCheckAt?: number;
  result?: JobSnapshot; error?: string;
};
export type ImageWorker = {
  ask(args: AskOptions): Promise<JobSnapshot>;
  poll(id: string, cancel: boolean): Promise<JobSnapshot>;
  close(): Promise<void>;
};
export type Available = { ids: string[]; busy: string[]; capacity: number; open(id: string): ImageWorker };
const hour = 3600000;
function delay(ms: number, signal?: AbortSignal) {
  return new Promise<void>(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    if (signal?.aborted) finish();
    else signal?.addEventListener("abort", finish, {once: true});
  });
}

export function isPoolImage(a: AskOptions) {
  return a.feature === "create_image" && !!a.downloadImagesDir && !a.includeImagesInline &&
    !a.sessionKey && !a.conversationId && !a.keepInHistory && !a.allowActiveTabReuse &&
    !a.gemId && !a.notebookIds?.length && !a.saveToFile && a.authUser === undefined &&
    (!a.isolation || a.isolation === "temporary");
}

function imageFeatureUnavailable(value: unknown) {
  const text = value instanceof Error ? value.message : typeof value === "string" ? value : "";
  return text.includes('Feature "create_image" control was not found on the current Gemini page.');
}

function limited(j: JobSnapshot) {
  if (j.response?.savedImages?.length || j.response?.failedImages?.length || j.response?.partial) return false;
  // Existing workers may still run the older no-image classifier.
  return (j.status === "quota_limited" && j.error?.startsWith("IMAGE_QUOTA_LIMITED:")) ||
    (j.status === "failed" && j.error === "Image generation returned no usable image: no image data" &&
      imageQuotaNotice(j.response?.markdown));
}

export class ImagePool {
  private readonly tasks = new Map<string, Task>();
  private readonly leased = new Set<string>();
  private readonly cooldown = new Map<string, Cooldown>();
  private last?: string;
  private storageError = false;

  constructor(private available: (args: AskOptions) => Promise<Available>, private file?: string) {
    if (file && existsSync(file)) {
      try {
        const state = JSON.parse(readFileSync(file, "utf8"));
        for (const [id, entry] of Object.entries<Cooldown>(state)) {
          if (!Number.isFinite(entry.retryAt) || !Number.isInteger(entry.strikes) || typeof entry.jobId !== "string") throw Error();
          this.cooldown.set(id, entry);
        }
      } catch { this.storageError = true; }
    }
  }

  private save() {
    if (!this.file) return;
    try {
      const tmp = this.file + "." + randomUUID();
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.cooldown)), { mode: 0o600, flag: "wx" });
      renameSync(tmp, this.file);
    } catch { this.storageError = true; }
  }

  status() {
    const all = [...this.tasks.values()];
    return { version: 1, storageError: this.storageError,
      cooldowns: [...this.cooldown].map(([profileId, entry]) => ({ profileId, ...entry,
        state: entry.retryAt > Date.now() ? "cooldown" : "probe_due" })),
      jobs: [...all.filter(t => t.phase !== "done"), ...all.filter(t => t.phase === "done").slice(-5)]
        .map(t => ({ jobId: t.id, phase: t.phase === "done" ? t.result?.status ?? "failed" : t.phase,
          nextCheckAt: t.nextCheckAt, lastAttempt: t.attempts.at(-1) })) };
  }

  async submit(args: AskOptions) {
    for (const [key,t] of this.tasks) if (t.phase === "done" && this.tasks.size >= 100) this.tasks.delete(key);
    if (this.tasks.size >= 100) throw Error("Image queue full; no submission made");
    const t: Task = { id: "img_" + randomUUID(), startedAt: Date.now(), phase: "queued", attempts: [],
      stop: new AbortController(), handoff: new AbortController(), done: Promise.resolve() };
    this.tasks.set(t.id, t);
    t.done = this.run(t, args).catch((error: Error) => {
      const attempt = t.attempts.at(-1);
      if (attempt?.status === "running" || attempt?.status === "submitting") {
        attempt.status = "uncertain";
        t.error = "IMAGE_UNCERTAIN: inspect the original task; do not resubmit. " + error.message;
      } else t.error = error.message;
    }).finally(() => { t.phase = "done"; t.nextCheckAt = undefined; });
    if (args.wait !== false) {
      try { await Promise.race([t.done, delay(Math.min(args.timeoutMs ?? 180000, 135000), t.handoff.signal)]); }
      finally { t.handoff.abort(); }
    }
    const job = await this.poll(t.id);
    return { ok: ["completed", "running"].includes(job.status), job,
      ...(job.status === "running" ? { handedOffToAsync: true, note: "后台自动处理，仅用主 jobId 调 gemini_poll，勿重复提交。" } : {}) };
  }

  async poll(id: string, waitMs = 0, cancel = false): Promise<PoolSnapshot> {
    const t = this.tasks.get(id);
    if (!t) throw Error("Unknown image pool jobId (possibly restarted); check outputs before resubmitting: " + id);
    if (cancel && t.phase !== "done") t.stop.abort();
    if (waitMs && t.phase !== "done") {
      const ctl = new AbortController();
      try { await Promise.race([t.done, delay(waitMs, ctl.signal)]); }
      finally { ctl.abort(); }
    }
    const now = Date.now(), done = t.phase === "done";
    const status: JobSnapshot["status"] = done ? t.result?.status ?? (t.stop.signal.aborted && !t.error ? "stopped" : "failed") : "running";
    return { ...t.result, jobId: id, status, feature: "create_image", phase: done ? status : t.stop.signal.aborted ? "cancelling" : t.phase,
      startedAt: t.startedAt, durationMs: (t.result?.updatedAt ?? now) - t.startedAt,
      recommendedPollSec: done ? 0 : t.nextCheckAt ? Math.max(1, Math.ceil((t.nextCheckAt - now)/1000)) : 10,
      nextCheckAt: t.nextCheckAt, profileId: t.attempts.at(-1)?.profileId,
      attempts: t.attempts.map(a => ({ ...a })), ...(t.error ? { error: t.error } : {}) };
  }

  private async run(t: Task, args: AskOptions) {
    const signal = t.stop.signal, deadline = t.startedAt + 48 * hour;
    const featureUnavailable = new Set<string>();
    while (!signal.aborted) {
      if (this.storageError) throw Error("Image cooldown storage unavailable; no further submission");
      if (Date.now() >= deadline) throw Error("Image pool wait expired after 48h");
      const pool = await this.available(args);
      if (signal.aborted) return;
      if (!pool.ids.length) throw Error("No online authorized image profile; no submission made");
      const candidates = pool.ids.filter(id => !featureUnavailable.has(id));
      if (!candidates.length) throw Error("IMAGE_FEATURE_UNAVAILABLE: Gemini did not expose the create_image control on any remaining profile; no prompt was submitted. Profiles: " + [...featureUnavailable].join(", "));
      const now = Date.now();
      const ready = candidates.filter(id => (this.cooldown.get(id)?.retryAt ?? 0) <= now);
      const start = ready.indexOf(this.last ?? "") + 1;
      const id = this.leased.size < pool.capacity && [...ready.slice(start), ...ready.slice(0,start)]
        .find(id => !pool.busy.includes(id) && !this.leased.has(id));
      if (!id) {
        t.phase = ready.length ? "queued" : "waiting_quota";
        t.nextCheckAt = Math.min(deadline, ready.length ? now + 5000 : Math.min(...candidates.map(i => this.cooldown.get(i)!.retryAt)));
        if (!ready.length) t.handoff.abort();
        await delay(t.nextCheckAt - now, signal);
        t.nextCheckAt = undefined;
        continue;
      }
      this.last = id;
      this.leased.add(id);
      const attempt: Attempt = {profileId: id, status: "submitting"};
      t.attempts.push(attempt);
      t.phase = "generating";
      let worker: ImageWorker | undefined;
      try {
        worker = pool.open(id);
        let job: JobSnapshot;
        try {
          job = await worker.ask({ ...args, wait: false, isolation: "temporary" });
        } catch (error) {
          if (!imageFeatureUnavailable(error)) throw error;
          featureUnavailable.add(id);
          attempt.status = "feature_unavailable";
          attempt.reason = "pre_submit_feature_control_missing";
          continue;
        }
        if (!job?.jobId) throw Error("missing child jobId");
        attempt.jobId = job.jobId;
        attempt.status = "running";
        while (job.status === "running") {
          const cancelling = signal.aborted;
          job = await worker.poll(attempt.jobId, cancelling);
          if (job?.jobId !== attempt.jobId) throw Error("child jobId mismatch");
          if (job.status === "running") await delay(cancelling ? 1000 : 250);
        }
        attempt.status = job.status;
        if (imageFeatureUnavailable(job.error)) {
          featureUnavailable.add(id);
          attempt.status = "feature_unavailable";
          attempt.reason = "pre_submit_feature_control_missing";
          continue;
        }
        if (!limited(job)) {
          t.result = job;
          if (job.status === "completed" && job.response?.savedImages?.length && this.cooldown.delete(id)) this.save();
          return;
        }
        const strikes = Math.min(4, (this.cooldown.get(id)?.strikes ?? 0) + 1);
        const retryAt = Date.now() + Math.min(6, 2 ** (strikes - 1)) * hour;
        Object.assign(attempt, { status: "quota_limited", retryAt });
        this.cooldown.set(id, { retryAt, strikes, jobId: job.jobId });
        this.save();
      } finally {
        this.leased.delete(id);
        await worker?.close().catch(() => {});
      }
    }
  }
}
