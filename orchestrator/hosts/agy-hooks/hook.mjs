// AGY Hooks bridge for gemini_orchestrator (Node 24 zero-dependency ESM)
// Reads stdin JSON or CLI args, filters subagents/echoes/tool-outputs, posts to 127.0.0.1:17421/internal/hook

import fs from "node:fs";


const DEFAULT_HOOK_URL = "http://127.0.0.1:17421/internal/hook";
const NOTICE_TAG_RE = /^\s*\[GEMINI[ _]ORCHESTRATOR(?:\s+NOTICE)?\]/i;

export function isSubagentEvent(input) {
  if (!input || typeof input !== "object") return false;
  if (input.rootConversationId && input.rootConversationId !== input.conversationId) return true;
  if (input.is_subagent || input.isSubagent) return true;
  if (input.parent_session_id || input.parentSessionId || input.parentSession) return true;
  if (input.agent_type === "subagent" || input.origin === "subagent") return true;
  return false;
}

export function isEchoText(text) {
  if (!text || typeof text !== "string") return false;
  return text.trim().startsWith('[GMO]') || NOTICE_TAG_RE.test(text);
}

export function resolveSignal(event, input) {
  if (event !== "post") return undefined;
  const sig = input?.signal;
  if (sig === "failure" || sig === "review" || sig === "large") return sig;
  if (input?.error || input?.failed || input?.status === "error" || (Number(input?.exit_code) || 0) !== 0) {
    return "failure";
  }
  if (/edit_file|write_to_file|replace_file_content/.test(input?.toolCall?.name||"")) return "review";
  if (input?.needs_review || input?.review) return "review";
  if (input?.large_change || (Number(input?.changed_files) || 0) >= 5) return "large";
  return undefined;
}

export function buildHookPayload(event, input = {}) {
  const session = String(
    input.conversationId ?? input.root_session_id ??
      input.rootSessionId ??
      input.session_id ??
      input.sessionId ??
      input.session ??
      "",
  ).trim();
  const workspace = String(
    input.workspace ?? input.cwd ?? input.workspace_root ?? process.cwd(),
  ).trim();
  const rawText =
    event === "pre"
      ? String(input.lastUserInput ?? input.prompt ?? input.user_prompt ?? input.text ?? "").trim()
      : "";
  const turn = String(
    input.turn_id ?? input.turnId ?? input.turn ?? "",
  ).trim();

  const payload = {
    host: "agy",
    session,
    workspace,
    event,
    text: rawText,
    turn,
  };
  const signal = resolveSignal(event, input);
  if (signal) payload.signal = signal;
  return payload;
}

export async function postHook(payload, opts = {}) {
  const hookUrl = opts.hookUrl || DEFAULT_HOOK_URL;
  const fetchFn = opts.fetchImpl || globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? 800;

  if (typeof fetchFn !== "function") return { notice: "" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(hookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res || !res.ok) return { notice: "" };
    const data = await res.json().catch(() => null);
    const notice = typeof data?.notice === "string" ? data.notice.trim() : "";
    return { notice };
  } catch {
    return { notice: "" };
  } finally {
    clearTimeout(timer);
  }
}

export async function handleHookEvent(event, input, opts = {}) {
  if (event !== "pre" && event !== "post" && event !== "stop") {
    return { notice: "" };
  }
  if (isSubagentEvent(input)) return { notice: "" };

  const payload = buildHookPayload(event, input);
  if (!payload.session) return { notice: "" };
  if (event === "pre" && (!payload.text || isEchoText(payload.text))) {
    return { notice: "" };
  }

  const { notice } = await postHook(payload, opts);
  return { notice: notice || "" };
}

async function main() {
  const event = process.argv[2] || "pre";
  let raw = "";
  try {
    if (!process.stdin.isTTY) {
      raw = fs.readFileSync(0, "utf8");
    }
  } catch {}
  let input = {};
  if (raw.trim()) {
    try {
      input = JSON.parse(raw);
    } catch {
      input = {};
    }
  }
  if(event==='stop'&&(input.continuationActive||input.terminationReason!=='NO_TOOL_CALL'))return console.log('{"decision":"stop"}');
  const {notice}=await handleHookEvent(event,input);
  const out=event==='stop'?(notice?{decision:'continue',reason:notice}:{decision:'stop'}):event==='pre'&&notice?{injectSteps:[{systemMessage:{systemMessage:notice}}]}:{};
  console.log(JSON.stringify(out));
}
if(import.meta.main)main().catch(()=>console.log('{}'));
