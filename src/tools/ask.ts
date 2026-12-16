import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { extractCanonicalConversationId } from "../core/cleanup-queue.js";
import type { JobManager } from "../core/job-manager.js";
import type { SessionStore } from "../core/session-store.js";
import type { GeminiDriver } from "../drivers/types.js";
import { errorToolResult, okToolResult, type McpContentBlock } from "./helpers.js";

import { imagePoolFor } from "../core/image-workers.js";
import { isPoolImage } from "../core/image-pool.js";

const ASK_INPUT = {
  prompt: z.string().min(1).describe("Prompt to send."),
  feature: z
    .enum(["default", "deep_research", "create_image", "canvas"])
    .default("default")
    .describe("Feature mode: use 'default' (+ includeSources=true) for Gemini 4 native multi-step search/research, 'create_image' (+ downloadImagesDir) for image generation, or 'canvas'. Legacy 'deep_research' auto-routes to zero-tab native search reasoning unless researchPlanAction='pause'."),
  isolation: z
    .enum(["temporary", "session"])
    .optional()
    .describe("Omit for auto-optimal ('temporary' for one-shot; 'session' for sessionKey/deep_research/canvas)."),
  sessionKey: z
    .string()
    .min(1)
    .max(80)
    .optional()
    .describe("Named isolated multi-turn session key (zero-tab reuse)."),
  conversationId: z
    .string()
    .min(1)
    .optional()
    .describe("Explicit conversation ID or URL (cannot combine with temporary)."),
  newChat: z
    .boolean()
    .default(false)
    .describe("Force a fresh session chat when sessionKey is omitted."),
  keepInHistory: z
    .boolean()
    .default(false)
    .describe(
      "Keep this one-shot conversation in Gemini Web history instead of auto-deleting it after completion (cannot combine with isolation='temporary').",
    ),
  model: z
    .string()
    .min(1)
    .optional()
    .describe("Model tier: defaults to 'Neon' with high thinking (300s default timeout, Pro primary tier; legacy 'Carbon'/'Argon' auto-maps to 'Neon' in Pro mode). Use 'Hydrogen' for lightweight log/doc compaction. Append '-medium' or '-low' only to lower thinking effort."),
  gemId: z
    .string()
    .min(1)
    .optional()
    .describe("Optional Gem ID or Gemini 4 Native Skill slug/name (e.g. 'agy-code-auditor') from gemini_list_gems / gemini_gems to mount a persona zero-tab."),
  notebookIds: z
    .array(z.string().min(1))
    .max(5)
    .optional()
    .describe("Optional NotebookLM notebook IDs from gemini_list_notebooks to mount as zero-tab grounded knowledge sources."),
  files: z
    .array(z.string().min(1))
    .max(10)
    .optional()
    .describe(
      "Local file or directory paths (PDF/media/CSV/Excel/JSON/code/.zip). Directories auto-pack to plain text safely (preferred over .zip for code audits to avoid async subagent truncation). Small text/code files (<=64KB) auto-inline cleanly on fast_rpc.",
    ),
  authUser: z
    .string()
    .regex(/^\d+$/)
    .optional()
    .describe("Google multi-account slot index (e.g. '1')."),
  wait: z
    .boolean()
    .default(true)
    .describe("Wait synchronously (auto-hands off to async jobId at 135s to avoid 180s MCP host timeouts); false returns jobId immediately for gemini_poll."),
  researchPlanAction: z
    .enum(["auto_confirm", "pause"])
    .default("auto_confirm")
    .describe("Deep Research plan handling: auto_confirm or pause."),
  includeThoughts: z
    .boolean()
    .default(false)
    .describe("Include reasoning/thoughts when present."),
  includeSources: z
    .boolean()
    .default(false)
    .describe("Include grounding/Deep Research source links in response and saved report (default false)."),
  saveToFile: z
    .string()
    .min(1)
    .optional()
    .describe("Save full untruncated Markdown text report to local .md/.txt path (for create_image image files, use downloadImagesDir instead)."),
  overwriteSaveFile: z
    .boolean()
    .default(false)
    .describe("Allow overwriting existing saveToFile."),
  downloadImagesDir: z
    .string()
    .min(1)
    .optional()
    .describe("Save generated image files (PNG/JPEG/WEBP) to this local directory (required to persist create_image outputs)."),
  includeImagesInline: z
    .boolean()
    .default(false)
    .describe("Return generated images inline as MCP image blocks."),
  maxResponseChars: z
    .number()
    .int()
    .min(200)
    .max(500_000)
    .optional()
    .describe("Max inline Markdown chars (default 12000, or 2500 preview when saveToFile is set; full untruncated report is always written to saveToFile)."),
  timeoutMs: z
    .number()
    .int()
    .min(5_000)
    .max(900_000)
    .optional()
    .describe("Exact timeout in ms (default 300s Neon; 180s Hydrogen/create_image; 420s Carbon in Ultra mode; 360s/600s deep_research)."),
};

const POLL_INPUT = {
  jobId: z
    .string()
    .min(1)
    .optional()
    .describe("Job ID from gemini_ask."),
  jobIds: z
    .array(z.string().min(1))
    .min(1)
    .max(10)
    .optional()
    .describe("Optional batch of jobIds to poll concurrently in one call (waits up to waitMs for the first to finish and returns all snapshots)."),
  action: z
    .enum(["poll", "confirm_research_plan", "cancel"])
    .default("poll")
    .describe("poll, confirm_research_plan, or cancel."),
  cancel: z
    .boolean()
    .optional()
    .describe("Compatibility alias for action='cancel' (prefer action='cancel')."),
  waitMs: z
    .number()
    .int()
    .min(0)
    .max(120_000)
    .default(0)
    .describe("Bounded wait ms (0 = immediate snapshot; prefer 0 when polling multiple jobs concurrently)."),
  maxResponseChars: z
    .number()
    .int()
    .min(200)
    .max(500_000)
    .optional()
    .describe("Override max inline Markdown chars."),
};

const SESSIONS_INPUT = {
  action: z
    .enum(["list", "get", "bind", "delete", "clear", "purge_remote", "sweep_untitled"])
    .default("list")
    .describe(
      "Action on local sessionKey mappings or orphan remote cleanup ('purge_remote' deletes specific conversationIds; 'sweep_untitled' detects & cleans orphan Untitled ghost chats safely).",
    ),
  sessionKey: z
    .string()
    .min(1)
    .max(80)
    .optional()
    .describe("Target sessionKey (for get/bind/delete)."),
  conversationId: z
    .string()
    .min(1)
    .optional()
    .describe("Conversation ID (for action='bind')."),
  conversationIds: z
    .array(z.string().min(1))
    .min(1)
    .max(50)
    .optional()
    .describe("Remote conversation IDs or /app/<id> URLs to delete on action='purge_remote'."),
  dryRun: z
    .boolean()
    .default(false)
    .optional()
    .describe("Preview orphan Untitled conversations without deleting on action='sweep_untitled'."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .default(100)
    .optional()
    .describe("Max recent conversations to scan on action='sweep_untitled'."),
  deleteRemote: z
    .boolean()
    .default(true)
    .describe(
      "Also delete the remote Gemini Web conversation(s) for MCP-owned sessions on action='delete'|'clear' (user-bound chats are never deleted remotely).",
    ),
};

export function registerAskTools(
  server: McpServer,
  driver: GeminiDriver,
  jobManager: JobManager,
  sessionStore: SessionStore,
): void {
  const pool = imagePoolFor(driver, jobManager);
  server.registerTool(
    "gemini_ask",
    {
      title: "Ask Gemini App",
      description:
        "Chrome 专用能力入口，限指定 Gem、NotebookLM、生图、Canvas 或特定远端会话。通用工作请先检查 gemini_orchestrator 的通知与任务。临时生图下载自动调度，用 img_ 主任务号轮询，不重提。",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      inputSchema: ASK_INPUT,
    },
    async (args, extra) => {
      try {
        if (pool && isPoolImage(args)) return okToolResult(await pool.submit(args));
        const progressToken = extra?._meta?.progressToken;
        let progressStep = 0;
        const onProgress =
          progressToken !== undefined && typeof extra?.sendNotification === "function"
            ? (p: { stage: string; textChars?: number; thoughtChars?: number; elapsedMs?: number }) => {
                progressStep += 1;
                const detail =
                  p.stage === "streaming"
                    ? `streaming (${p.textChars ?? 0} chars)`
                    : p.stage === "thinking"
                      ? `thinking (${p.thoughtChars ?? 0} chars)`
                      : p.stage;
                void extra
                  .sendNotification({
                    method: "notifications/progress",
                    params: {
                      progressToken,
                      progress: progressStep,
                      message: `Gemini ${detail}`,
                    },
                  })
                  .catch(() => {});
              }
            : undefined;
        const result = await jobManager.submitAsk({ ...args, ...(onProgress ? { onProgress } : {}) });
        const extraBlocks: McpContentBlock[] = [];
        if (result.job?.response?.inlineImages) {
          for (const img of result.job.response.inlineImages) {
            extraBlocks.push({
              type: "image",
              mimeType: img.mimeType,
              data: img.base64,
            });
          }
        }

        // Strip bulky base64 from JSON payload while keeping MCP image blocks
        const sanitizedJob = result.job
          ? {
              ...result.job,
              ...(result.job.response
                ? {
                    response: {
                      ...result.job.response,
                      inlineImages: undefined,
                    },
                  }
                : {}),
            }
          : undefined;

        return okToolResult(
          {
            ok: result.ok,
            ...(result.offline ? { offline: true } : {}),
            ...(result.busy ? { busy: true } : {}),
            ...(result.handedOffToAsync ? { handedOffToAsync: true } : {}),
            ...(result.note ? { note: result.note } : {}),
            ...(result.activeJobId ? { activeJobId: result.activeJobId } : {}),
            ...(sanitizedJob ? { job: sanitizedJob } : {}),
            ...(result.session && !sanitizedJob ? { session: result.session } : {}),
          },
          extraBlocks,
        );
      } catch (err) {
        return errorToolResult(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    "gemini_poll",
    {
      title: "Poll Or Drive Async Gemini Job",
      description:
        "Inspect progress of an active/async Gemini task (e.g. Deep Research or wait=false ask), optionally confirm a proposed Deep Research plan, wait up to waitMs for completion, or cancel cleanly.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      inputSchema: POLL_INPUT,
    },
    async ({ jobId, jobIds, action, cancel, waitMs, maxResponseChars }) => {
      try {
        const effectiveAction = cancel === true ? "cancel" : action;
        if (jobIds && jobIds.length > 0) {
          if (effectiveAction !== "poll") {
            return errorToolResult(
              "jobIds is only supported with action='poll'; pass a single jobId for cancel or confirm_research_plan.",
            );
          }
          const snapshots = pool && jobIds.some(id => id.startsWith("img_"))
            ? await Promise.all(jobIds.map(id => id.startsWith("img_") ? pool.poll(id, waitMs)
                : jobManager.pollJob(id, {waitMs, maxResponseChars})))
            : await jobManager.pollJobs(jobIds, { waitMs, maxResponseChars });
          const sanitizedJobs = snapshots.map((snap) => ({
            ...snap,
            ...(snap.response ? { response: { ...snap.response, inlineImages: undefined } } : {}),
          }));
          return okToolResult({
            ok: sanitizedJobs.every(
              (s) =>
                s.status === "completed" ||
                s.status === "running" ||
                s.status === "awaiting_research_plan",
            ),
            jobs: sanitizedJobs,
          });
        }
        if (pool && jobId?.startsWith("img_")) {
          if (effectiveAction === "confirm_research_plan") return errorToolResult("Not a research job");
          const job = await pool.poll(jobId, waitMs, effectiveAction === "cancel");
          return okToolResult({ ok: ["running", "completed"].includes(job.status), job });
        }
        const snapshot = await jobManager.pollJob(jobId, {
          action: effectiveAction,
          waitMs,
          maxResponseChars,
        });

        const extraBlocks: McpContentBlock[] = [];
        if (snapshot.response?.inlineImages) {
          for (const img of snapshot.response.inlineImages) {
            extraBlocks.push({
              type: "image",
              mimeType: img.mimeType,
              data: img.base64,
            });
          }
        }

        const sanitized = {
          ...snapshot,
          ...(snapshot.response
            ? {
                response: {
                  ...snapshot.response,
                  inlineImages: undefined,
                },
              }
            : {}),
        };

        return okToolResult(
          {
            ok:
              snapshot.status === "completed" ||
              snapshot.status === "running" ||
              snapshot.status === "awaiting_research_plan",
            job: sanitized,
          },
          extraBlocks,
        );
      } catch (err) {
        return errorToolResult(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    "gemini_sessions",
    {
      title: "Manage Isolated Agent Sessions",
      description:
        "List, inspect, bind, delete, or clear local MCP-owned sessionKey -> conversationId mappings. Deleting or clearing MCP-owned sessions also deletes their remote Gemini Web conversations by default (user-bound chats are never deleted remotely).",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      inputSchema: SESSIONS_INPUT,
    },
    async ({ action, sessionKey, conversationId, conversationIds, dryRun, limit, deleteRemote }) => {
      try {
        if (action === "list") {
          const sessions = await sessionStore.list();
          return okToolResult({ ok: true, count: sessions.length, sessions });
        }

        if (action === "get") {
          if (!sessionKey) return errorToolResult("sessionKey is required for action='get'.");
          const session = await sessionStore.get(sessionKey);
          return okToolResult({ ok: session !== null, session });
        }

        if (action === "bind") {
          if (!sessionKey || !conversationId) {
            return errorToolResult(
              "Both sessionKey and conversationId are required for action='bind'.",
            );
          }
          const cleanId = extractCanonicalConversationId(conversationId);
          if (!cleanId) {
            return errorToolResult(
              `Invalid conversationId "${conversationId}". Expected a Gemini conversation ID or /app/<id> URL.`,
            );
          }
          const authMatch = conversationId.trim().match(/(?:^https?:\/\/[^/]+)?\/?u\/(\d+)\//i);
          const boundAuth = authMatch?.[1] ?? driver.config.authUser;
          const origin = new URL(driver.config.appUrl).origin;
          const url =
            boundAuth && boundAuth !== "0"
              ? `${origin}/u/${boundAuth}/app/${cleanId}`
              : `${origin}/app/${cleanId}`;
          const record = await jobManager.bindUserSession({
            sessionKey,
            conversationId: cleanId,
            url,
            authUser: boundAuth,
          });
          return okToolResult({ ok: true, session: record });
        }

        if (action === "delete") {
          if (!sessionKey) return errorToolResult("sessionKey is required for action='delete'.");
          const outcome = await jobManager.deleteManagedSession(sessionKey, { deleteRemote });
          return okToolResult({ ok: true, sessionKey, ...outcome });
        }

        if (action === "purge_remote") {
          if (!conversationIds || conversationIds.length === 0) {
            return errorToolResult("conversationIds is required for action='purge_remote'.");
          }
          const outcome = await jobManager.purgeRemoteConversations(conversationIds);
          return okToolResult({
            ok: outcome.failed.length === 0 && outcome.stillListed.length === 0,
            ...outcome,
          });
        }

        if (action === "sweep_untitled") {
          const outcome = await jobManager.sweepOrphanUntitledConversations({ dryRun, limit });
          return okToolResult({
            ok: outcome.failed.length === 0 && outcome.stillListed.length === 0,
            ...outcome,
          });
        }

        const outcome = await jobManager.clearManagedSessions({ deleteRemote });
        return okToolResult({ ok: true, ...outcome });
      } catch (err) {
        return errorToolResult(err instanceof Error ? err.message : String(err));
      }
    },
  );
}
