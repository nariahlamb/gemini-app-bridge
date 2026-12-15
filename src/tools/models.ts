import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { JobManager } from "../core/job-manager.js";
import type { GeminiDriver } from "../drivers/types.js";
import { errorToolResult, okToolResult } from "./helpers.js";

const LIST_MODELS_INPUT = {};

const SELECT_MODEL_INPUT = {
  model: z.string().min(1).describe("Model label/substring ('Neon', 'Hydrogen', 'Auto', 'Carbon')."),
};

const LIST_GEMS_INPUT = {
  includeHidden: z.boolean().default(false).describe("Include hidden system Gems."),
  authUser: z.string().regex(/^\d+$/).optional().describe("Optional Google account slot."),
};

const MANAGE_GEMS_INPUT = {
  action: z
    .enum(["list", "get", "create", "update", "upsert", "delete", "enable", "disable"])
    .default("list")
    .describe(
      "Action: list, get, create, update, upsert (idempotent SKILL.md ZIP sync), enable, disable, or delete Gemini 4 Native Managed Skills (/skills). System predefined Gems are read-only.",
    ),
  gemId: z
    .string()
    .min(1)
    .optional()
    .describe("Target Skill/Gem ID (or kebab-case slug/name for get/update/enable/disable/delete)."),
  slug: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe("Kebab-case Skill name (1-64 lowercase letters, digits, hyphens, or CJK; preferred for create/upsert)."),
  name: z
    .string()
    .min(1)
    .max(120)
    .optional()
    .describe("Skill/Gem name (normalized to kebab-case for Managed Skills; also accepted for lookup)."),
  description: z
    .string()
    .max(500)
    .optional()
    .describe("Short Skill description stored in SKILL.md frontmatter."),
  prompt: z
    .string()
    .min(1)
    .max(40_000)
    .optional()
    .describe("Markdown instructions body for SKILL.md (required for create/upsert)."),
  enabled: z
    .boolean()
    .optional()
    .describe("Whether the Managed Skill is globally active in everyday Gemini Web chats (defaults to false so AGY mounts it on-demand without polluting user chats)."),
  includeHidden: z
    .boolean()
    .default(false)
    .describe("Include hidden system Gems when action='list'."),
  customOnly: z
    .boolean()
    .default(false)
    .describe("Return only user-created Managed Skills / custom Gems when action='list'."),
  authUser: z.string().regex(/^\d+$/).optional().describe("Optional Google account slot."),
};

export function registerModelTools(
  server: McpServer,
  driver: GeminiDriver,
  jobManager: JobManager,
): void {
  server.registerTool(
    "gemini_list_models",
    {
      title: "List Gemini Models",
      description: "Read available model options from Gemini App.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: LIST_MODELS_INPUT,
    },
    async () => {
      try {
        const runListModels = async () => {
          const res = await driver.listModels();
          if (res.gateSnapshot) {
            return okToolResult({
              ok: false,
              currentModel: null,
              models: [],
              session: res.gateSnapshot,
            });
          }
          return okToolResult({
            ok: true,
            currentModel: res.currentModel,
            models: res.models,
            session: await driver.inspectSession({ ensureOpen: false }),
          });
        };
        if (driver.supportsZeroTabListModels?.()) {
          return await runListModels();
        }
        const lease = await jobManager.withExclusiveLease("list_models", runListModels);
        if (lease.acquired) return lease.value;
        return okToolResult({
          ok: false, busy: true, activeJobId: lease.activeJobId, currentModel: null, models: [],
        });
      } catch (err) {
        return errorToolResult(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    "gemini_select_model",
    {
      title: "Select Gemini Model",
      description:
        "Switch the active model in Gemini App by case-insensitive exact match or unambiguous substring match.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: SELECT_MODEL_INPUT,
    },
    async ({ model }) => {
      try {
        const lease = await jobManager.withExclusiveLease("select_model", async () => {
          const res = await driver.selectModel(model);
          if (res.gateSnapshot) {
            return okToolResult({
              ok: false,
              previousModel: null,
              selectedModel: null,
              session: res.gateSnapshot,
            });
          }
          const session = await driver.inspectSession({ ensureOpen: false });
          return okToolResult({
            ok: true,
            previousModel: res.previousModel,
            selectedModel: res.selectedModel,
            session,
          });
        });

        if (!lease.acquired) {
          const session = await driver.inspectSession({ ensureOpen: false });
          return okToolResult({
            ok: false,
            busy: true,
            activeJobId: lease.activeJobId,
            previousModel: null,
            selectedModel: null,
            session: {
              ...session,
              actionRequired: `Managed tab is reserved by active job "${lease.activeJobId}". Poll or stop it first.`,
            },
          });
        }
        return lease.value;
      } catch (err) {
        return errorToolResult(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    "gemini_list_gems",
    {
      title: "List Gemini Gems & Native Skills",
      description:
        "List available system Gems and custom Gemini 4 Native Managed Skills (/skills) zero-tab so you can mount a persona via gemini_ask(gemId=...).",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: LIST_GEMS_INPUT,
    },
    async ({ includeHidden, authUser }) => {
      try {
        if (!driver.listGems) {
          return okToolResult({
            ok: false,
            gems: [],
            error: "gemini_list_gems requires the Chrome extension driver.",
          });
        }
        const res = await driver.listGems({ includeHidden, authUser });
        const gems = [...res.gems];
        const existingNames = new Set(gems.map((g) => g.name.trim().toLowerCase()));
        for (const localSkill of jobManager.listLocalSkills()) {
          if (!existingNames.has(localSkill.name.trim().toLowerCase())) {
            gems.push(localSkill);
          }
        }
        return okToolResult({
          ok: true,
          count: gems.length,
          gems,
          ...(res.skillsPartialError ? { skillsPartialError: res.skillsPartialError } : {}),
        });
      } catch (err) {
        return errorToolResult(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    "gemini_gems",
    {
      title: "Manage Gemini 4 Native Skills & Gems",
      description:
        "List, inspect, create, update, idempotently upsert (via SKILL.md ZIP + Scotty agent_skills + SMuXte), enable/disable (pdelZc), or delete (SL49ud) Gemini 4 Native Managed Skills zero-tab. System predefined Gems are strictly read-only.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
      inputSchema: MANAGE_GEMS_INPUT,
    },
    async (args) => {
      try {
        if (!driver.manageGem) {
          return okToolResult({
            ok: false,
            error: "gemini_gems requires the Chrome extension driver (>= 2.12.0).",
          });
        }
        const hasNameOrSlug = Boolean(args.slug?.trim() || args.name?.trim());
        const hasTarget = Boolean(args.gemId?.trim() || hasNameOrSlug);
        if ((args.action === "create" || args.action === "upsert") && (!hasNameOrSlug || !args.prompt?.trim())) {
          return errorToolResult(`gemini_gems(action='${args.action}') requires non-empty name/slug and prompt.`);
        }
        if (
          (args.action === "get" ||
            args.action === "update" ||
            args.action === "delete" ||
            args.action === "enable" ||
            args.action === "disable") &&
          !hasTarget
        ) {
          return errorToolResult(`gemini_gems(action='${args.action}') requires gemId, slug, or name.`);
        }
        const res = await driver.manageGem(args);
        if (args.action === "list" && Array.isArray(res.gems)) {
          const gems = [...res.gems];
          const existingNames = new Set(gems.map((g) => g.name.trim().toLowerCase()));
          for (const localSkill of jobManager.listLocalSkills()) {
            if (!existingNames.has(localSkill.name.trim().toLowerCase())) {
              gems.push(localSkill);
            }
          }
          return okToolResult({ ...res, count: gems.length, gems, ok: res.ok !== false });
        }
        if (
          args.action === "create" ||
          args.action === "update" ||
          args.action === "upsert" ||
          args.action === "delete" ||
          args.action === "enable" ||
          args.action === "disable"
        ) {
          jobManager.invalidateGemCache(args.authUser);
        }
        return okToolResult({ ...res, ok: res.ok !== false });
      } catch (err) {
        return errorToolResult(err instanceof Error ? err.message : String(err));
      }
    },
  );
}
