import { mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { expect, it, vi } from "vitest";
import { JobManager } from "../src/core/job-manager.js";
import { SessionStore } from "../src/core/session-store.js";
import type { GeminiDriver } from "../src/drivers/types.js";
import type { SessionSnapshot, StreamProbe } from "../src/types.js";

type TabUpdateListener = (id: number, change: { status: string }) => void;

it("samples the content once per poll and reports same-length edits without HTML", async () => {
  const source = await readFile("extension/content.js", "utf8");
  const article = {
    innerHTML: "<p>one</p>",
    textContent: "one",
  };
  const response = {
    querySelector: (selector: string) => selector === "message-content" ? article : null,
    querySelectorAll: () => [],
  };
  const responseReads = vi.fn(() => [response]);
  const observe = vi.fn();
  const dispatchEvent = vi.fn();
  const document = {
    body: {},
    hidden: true,
    title: "Gemini",
    querySelectorAll: (selector: string) =>
      selector.startsWith("model-response,") ? responseReads() : [],
  };
  const window = {
    location: { href: "https://gemini.google.com/app/abc" },
    dispatchEvent,
  };
  const context = vm.createContext({
    window, document, URL, performance, CustomEvent,
    MutationObserver: class { observe = observe; },
  });
  vm.runInContext(source, context);
  expect(observe).not.toHaveBeenCalled();
  const poll = () => vm.runInContext(
    'window.__geminiMcpContentApi.dispatchAction({ action: "poll_turn_state" })',
    context,
  ) as Promise<{ probe: StreamProbe }>;
  const first = await poll();
  article.innerHTML = "<p>two</p>";
  const second = await poll();
  expect(observe).toHaveBeenCalledTimes(1);
  expect(dispatchEvent).toHaveBeenCalledTimes(2);
  expect(responseReads).toHaveBeenCalledTimes(2);
  expect(second.probe.lastHtmlLength).toBe(first.probe.lastHtmlLength);
  expect(second.probe.lastHtmlHash).not.toBe(first.probe.lastHtmlHash);
  expect(second.probe.lastHtmlNonEmpty).toBe(true);
  expect(second.probe).not.toHaveProperty("lastHtml");
});

it("skips unchanged job writes, resets quiescence on hash changes, and completes once", async () => {
  const dir = await mkdtemp(path.join("test", ".gemini-session-"));
  const storePath = path.join(dir, "sessions.json");
  const store = new SessionStore(storePath);
  const upsert = vi.spyOn(store, "upsert");
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  const session: SessionSnapshot = {
    status: "ready", url: "https://gemini.google.com/app/abc", conversationId: "abc",
    title: "Existing", currentModel: "Pro", connectionMode: "extension",
  };
  const probe: StreamProbe = {
    userCount: 1, responseCount: 1, stopVisible: false, busyVisible: false,
    actionBarVisible: true, researchPlanVisible: false, lastHtmlLength: 10,
    lastHtmlHash: "01234567", lastHtmlNonEmpty: true, bannerText: null, quotaLimited: false,
  };
  const extractRawTurn = vi.fn(async () => ({
    cleanedHtml: "<p>two</p>", plainText: "two", codeBlocks: [],
  }));
  const pollTurnState = vi.fn(async () => ({ session, probe }));
  const manager = new JobManager({
    config: { quiescenceMs: 100 },
    ensureReady: async () => {},
    inspectSession: async () => session,
    startNewChat: async () => ({ temporaryActive: false }),
    submitPrompt: async () => ({
      prevUserCount: 0, prevResponseCount: 0, prevLastResponseHtmlLength: 0,
    }),
    pollTurnState, extractRawTurn,
  } as unknown as GeminiDriver, store);

  try {
    const submitted = await manager.submitAsk({ prompt: "Test", sessionKey: "test", wait: false });
    const jobId = submitted.job!.jobId;
    await utimes(storePath, 1, 1);
    const unchangedMtime = (await stat(storePath)).mtimeMs;
    await manager.pollJob(jobId);
    probe.lastHtmlHash = "89abcdef";
    clock.mockReturnValue(1200);
    expect((await manager.pollJob(jobId)).status).toBe("running");
    expect(extractRawTurn).not.toHaveBeenCalled();
    expect(upsert).toHaveBeenCalledTimes(1);
    const record = (await store.get("test"))!;
    await store.upsert(record);
    expect((await stat(storePath)).mtimeMs).toBe(unchangedMtime);

    await manager.pollJob(jobId);
    clock.mockReturnValue(1400);
    const results = await Promise.all([manager.pollJob(jobId), manager.pollJob(jobId)]);
    expect(results.map((result) => result.status)).toEqual(["completed", "completed"]);
    expect(extractRawTurn).toHaveBeenCalledTimes(1);
    expect(pollTurnState).toHaveBeenCalledTimes(4);
    expect(upsert).toHaveBeenCalledTimes(3);
    expect(upsert).toHaveBeenLastCalledWith(expect.objectContaining({ touch: true }));
    expect((await stat(storePath)).mtimeMs).toBeGreaterThan(unchangedMtime);
  } finally {
    clock.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

it.each([
  ["/app/abc", "ready", false, "remove"],
  ["/app", "ready", false, "remove"],
  ["/app", "generating", false, null],
  ["/app", "ready", true, null],
])("recycles only an inactive, ready managed tab (%s, %s, %s)", async (pathname, status, active, expected) => {
  const source = await readFile("extension/background.js", "utf8");
  const tab = { id: 23, windowId: 4, url: "https://gemini.google.com" + pathname, active };
  const noListener = { addListener: () => {} };
  const remove = vi.fn(async () => {});
  const discard = vi.fn(async () => {});
  const executeScript = vi.fn(async () => []);
  const getAll = vi.fn(async () => []);
  const set = vi.fn(async () => {});
  const context = vm.createContext({
    URL, setTimeout, clearTimeout,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => ({ token: "placeholder".repeat(4), enabled: false }) },
        session: { get: async () => ({}), set },
      },
      windows: { get: async () => ({ type: "normal", focused: true }), getAll },
      scripting: { executeScript },
      tabs: {
        onRemoved: noListener, onUpdated: noListener, get: async () => tab,
        remove, discard, sendMessage: async () => ({ status, url: tab.url }),
      },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });
  const result = await vm.runInContext(source + `
    (async () => {
      const session = await handleRpcMethod("inspect_session");
      await setManagedTabId(23);
      lastRpcActivityMs = Date.now() - 300001;
      await recycleIdleManagedTab();
      return session;
    })();
  `, context);

  expect(result.status).toBe("disconnected");
  expect(getAll).not.toHaveBeenCalled();
  expect(discard.mock.calls).toHaveLength(0);
  expect(remove.mock.calls).toHaveLength(expected === "remove" ? 1 : 0);
  if (expected === "remove") expect(set).toHaveBeenLastCalledWith({ managedTabId: null });
});

it("recycles an idle managed tab after a service-worker restart using persisted state", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const tab = { id: 23, windowId: 4, url: "https://gemini.google.com/app/abc", active: false };
  const noListener = { addListener: () => {} };
  let removed = false;
  const remove = vi.fn(async () => {
    removed = true;
  });
  const localState = {
    token: "placeholder".repeat(4),
    enabled: false,
    managedTabId: 23,
    managedTabIds: [23],
    lastRpcActivityMs: Date.now() - 60_000,
  };
  const localSet = vi.fn(async (next: Record<string, unknown>) => Object.assign(localState, next));
  const context = vm.createContext({
    URL, setTimeout, clearTimeout,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => localState, set: localSet },
        session: { get: async () => ({}), set: vi.fn(async () => {}) },
      },
      windows: { get: async () => ({ type: "normal", focused: true }), getAll: vi.fn(async () => []) },
      scripting: { executeScript: vi.fn(async () => []) },
      tabs: {
        onRemoved: noListener, onUpdated: noListener,
        get: async () => {
          if (removed) throw new Error("No tab with id: 23");
          return tab;
        },
        remove, sendMessage: async () => ({ status: "ready", url: tab.url }),
        query: vi.fn(async () => []),
      },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });
  await vm.runInContext(source + `
    (async () => {
      activeManagedTabId = null;
      lastRpcActivityMs = 0;
      await recycleIdleManagedTab();
    })();
  `, context);

  expect(remove).toHaveBeenCalledOnce();
  expect(localSet).toHaveBeenCalledWith(expect.objectContaining({ managedTabId: null }));
});

it("navigates only the managed tab after Gemini leaves stale turns, without collapsing its group", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const tab = { id: 23, windowId: 4, groupId: 7, url: "https://gemini.google.com/app" };
  const onUpdated = new Set<TabUpdateListener>();
  const noListener = { addListener: () => {} };
  const sendMessage = vi.fn()
    .mockResolvedValueOnce({ freshChatNavigationRequired: true })
    .mockResolvedValueOnce({ status: "ready" })
    .mockResolvedValueOnce({ temporaryActive: true });
  const navigate = vi.fn(async () => {
    for (const listener of onUpdated) listener(tab.id, { status: "complete" });
  });
  const groupUpdate = vi.fn();
  const executeScript = vi.fn(async () => []);
  const context = vm.createContext({
    URL, setTimeout, clearTimeout,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => ({ token: "placeholder".repeat(4), enabled: false }) },
        session: { get: async () => ({ managedTabId: tab.id }) },
      },
      tabs: {
        onRemoved: noListener,
        onUpdated: {
          addListener: (listener: TabUpdateListener) => onUpdated.add(listener),
          removeListener: (listener: TabUpdateListener) => onUpdated.delete(listener),
        },
        get: async () => tab,
        reload: navigate,
        sendMessage,
      },
      tabGroups: { query: async () => [{ id: tab.groupId }], update: groupUpdate },
      scripting: { executeScript },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });
  const result = await vm.runInContext(
    source + "\nhandleRpcMethod('start_new_chat', { temporary: true });",
    context,
  );

  expect(result).toEqual({ temporaryActive: true });
  expect(navigate).toHaveBeenCalledExactlyOnceWith(tab.id);
  expect(sendMessage).toHaveBeenNthCalledWith(3, tab.id, expect.objectContaining({ afterNavigation: true }));
  expect(groupUpdate).not.toHaveBeenCalled();
  expect(onUpdated.size).toBe(1);
  expect(executeScript.mock.calls).toHaveLength(4);
});

it("flushes hidden-tab requestAnimationFrame chains and finite UI animations on __gemini_mcp_tick", async () => {
  const source = await readFile("extension/page-awake.js", "utf8");
  const listeners = new Map<string, () => void>();
  let finishedAnimCount = 0;
  const fakeAnim = {
    playState: "running",
    effect: { getComputedTiming: () => ({ iterations: 1, duration: 150 }) },
    finish() {
      this.playState = "finished";
      finishedAnimCount += 1;
    },
  };
  const infiniteSpinner = {
    playState: "running",
    effect: { getComputedTiming: () => ({ iterations: Infinity, duration: 1000 }) },
    finish() {
      throw new Error("Infinite spinner must never be fast-forwarded");
    },
  };

  const context = vm.createContext({
    requestAnimationFrame: () => 99,
    cancelAnimationFrame: () => {},
    addEventListener: (name: string, fn: () => void) => listeners.set(name, fn),
    document: {
      hidden: true,
      getAnimations: () => [fakeAnim, infiniteSpinner],
    },
    performance: { now: () => 1234 },
    MessageChannel,
    setTimeout,
    clearTimeout,
  });
  context.window = context;

  vm.runInContext(source, context);

  // Activate managed-tab flag first (personal tabs without __gemini_mcp_tick remain 100% native)
  listeners.get("__gemini_mcp_tick")?.();

  let chainedRan = false;
  (context.requestAnimationFrame as (cb: () => void) => number)(() => {
    (context.requestAnimationFrame as (cb: () => void) => number)(() => {
      chainedRan = true;
    });
  });

  listeners.get("__gemini_mcp_tick")?.();
  await new Promise((r) => setTimeout(r, 30));

  expect(chainedRan).toBe(true);
  expect(finishedAnimCount).toBe(1);
});

it("fetches Gemini Web 5-hour and 7-day usage quota via GraphQL without opening any tab and caches 30s", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const noListener = { addListener: () => {} };
  const tabsCreate = vi.fn();
  const fetchMock = vi.fn(async (url: string) => ({
    ok: true,
    status: 200,
    type: "basic",
    text: async () =>
      `)]}'\n` +
      JSON.stringify([
        {
          data: {
            viewer: {
              rpcs: {
                getUsageInfo: {
                  subscriptionTier: "GOOGLE_ONE_AI_ULTRA",
                  pools: [
                    {
                      poolType: "GXU_FIVE_HOURLY",
                      percentageUsed: 0.244,
                      gxu: { windowRefreshesAt: "2026-12-02T10:00:00Z" },
                    },
                    {
                      poolType: "GXU_WEEKLY",
                      percentageUsed: 0.081,
                      gxu: { windowRefreshesAt: "2026-12-08T00:00:00Z" },
                    },
                  ],
                },
              },
            },
          },
        },
      ]),
    url,
  }));

  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    setTimeout,
    clearTimeout,
    fetch: fetchMock,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => ({ token: "placeholder".repeat(4), enabled: false }), set: async () => {} },
        session: { get: async () => ({}), set: async () => {} },
      },
      tabs: { onRemoved: noListener, onUpdated: noListener, create: tabsCreate },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });

  const [first, second] = (await vm.runInContext(
    source +
      `
    (async () => {
      const a = await handleRpcMethod("get_usage", {});
      const b = await handleRpcMethod("get_usage", {});
      return [a, b];
    })();
  `,
    context,
  )) as [Record<string, unknown>, Record<string, unknown>];

  expect(tabsCreate).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(first).toMatchObject({
    ok: true,
    subscriptionTier: "GOOGLE_ONE_AI_ULTRA",
    windows: [
      {
        name: "5 hours",
        poolType: "GXU_FIVE_HOURLY",
        percentUsed: 24,
        resetsAt: "2026-12-02T10:00:00.000Z",
        spanSeconds: 18000,
      },
      {
        name: "7 days",
        poolType: "GXU_WEEKLY",
        percentUsed: 8,
        resetsAt: "2026-12-08T00:00:00.000Z",
        spanSeconds: 604800,
      },
    ],
  });
  expect(second.cached).toBe(true);
});

it("executes direct StreamGenerate fast_generate without opening tabs, parses model identity, and deletes temp chat when inner[49]=40", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const noListener = { addListener: () => {} };
  const tabsCreate = vi.fn();
  const seenRequests: Array<{ url: string; method?: string; headers?: Record<string, string>; body?: string }> = [];

  const fetchMock = vi.fn(async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
    seenRequests.push({ url, method: init?.method, headers: init?.headers, body: init?.body });
    if (url.endsWith("/app")) {
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `<html><script>{"SNlM0e":"mock_xsrf_token_123456","cfb2h":"boq_gemini-web-uiserver_20261201.02_p0"}</script></html>`,
      };
    }
    if (url.includes("StreamGenerate")) {
      const inner = [
        null,
        ["c_temp_998877", "r_resp_1122"],
        null,
        null,
        [["rc_choice_1", ["[cite_start]FAST_CARBON_REPLY [cite: 1]"], ...Array(35).fill(null), [["Thought chain"]]]],
        "cf41b0e0dd7d53e5",
        null,
        null,
        "4 Carbon",
      ];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n123\n${JSON.stringify([["wrb.fr", null, JSON.stringify(inner)]])}\n`,
      };
    }
    const payload = new URLSearchParams(String(init?.body)).get("f.req");
    expect(JSON.parse(payload!)).toEqual([[["GzXR5e", '["c_temp_998877"]', null, "d0"]]]);
    return { ok: true, status: 200, type: "basic", text: async () => JSON.stringify([["wrb.fr", "GzXR5e", null, null, null, [], "d0"]]) };
  });

  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    crypto: { randomUUID: () => "11111111-2222-3333-4444-555555555555" },
    setTimeout,
    clearTimeout,
    fetch: fetchMock,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => ({ token: "placeholder".repeat(4), enabled: false, accountTier: "ultra" }), set: async () => {} },
        session: { get: async () => ({}), set: async () => {} },
      },
      tabs: { onRemoved: noListener, onUpdated: noListener, create: tabsCreate },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });

  const result = (await vm.runInContext(
    source + `\nhandleRpcMethod("fast_generate", { prompt: "Hello Carbon", model: "gemini-4-carbon", temporary: true });`,
    context,
  )) as Record<string, unknown>;
  await new Promise((r) => setTimeout(r, 20));

  expect(tabsCreate).not.toHaveBeenCalled();
  expect(result).toMatchObject({
    text: "[cite_start]FAST_CARBON_REPLY [cite: 1]",
    thoughts: "Thought chain",
    reportedModel: "4 Carbon",
    remoteConversationId: "temp_998877",
    conversationId: null,
    temporaryActive: true,
  });
  const streamReq = seenRequests.find((r) => r.url.includes("StreamGenerate"));
  expect(streamReq?.headers?.["x-goog-ext-525001261-jspb"]).toContain("95a4c0abcba24364");
  expect(streamReq?.headers?.["x-goog-ext-525001261-jspb"]).toContain(",8,2,");
  expect(seenRequests.some((r) => r.url.includes("rpcids=GzXR5e"))).toBe(true);
});

it("uploads attachments via content-push, supports multi-turn inner[2], coalesces SNlM0e, and isolates per-slot tabs", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const noListener = { addListener: () => {} };
  let appFetches = 0;
  const createdTabs: Array<{ id: number; url: string; active: boolean; status: string }> = [];
  const removedTabIds: number[] = [];
  const seenStreams: string[] = [];

  const fetchMock = vi.fn(async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: unknown }) => {
    if (url.includes("content-push.googleapis.com/upload")) {
      expect(init?.headers?.["Push-ID"]).toBe("feeds/mcudyrk2a4khkz");
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => "/contrib_service/ttl_1d/mock_file_token_xyz",
      };
    }
    if (url.endsWith("/app")) {
      appFetches += 1;
      await new Promise((r) => setTimeout(r, 15));
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `<html><script>{"SNlM0e":"coalesced_xsrf_123456","cfb2h":"boq_gemini-web-uiserver_20261201.02_p0"}</script></html>`,
      };
    }
    if (url.includes("StreamGenerate")) {
      seenStreams.push(String(init?.body || ""));
      const inner = [
        null,
        ["c_multi_7788", "r_turn2_99"],
        null,
        null,
        [["rc_turn2_01", ["MULTI_UPLOAD_OK"]]],
        "e6fa609c3fa255c0",
        null,
        null,
        "4 Neon",
      ];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", null, JSON.stringify(inner)]])}\n`,
      };
    }
    return { ok: true, status: 200, type: "basic", text: async () => ")]}'\n[]" };
  });

  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    FormData,
    Blob,
    atob,
    TextDecoder,
    crypto: { randomUUID: () => "22222222-3333-4444-5555-666666666666" },
    setTimeout,
    clearTimeout,
    fetch: fetchMock,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => ({ token: "placeholder".repeat(4), enabled: false }), set: async () => {} },
        session: { get: async () => ({}), set: async () => {} },
      },
      windows: { getAll: async () => [{ id: 1, focused: true, type: "normal" }], get: async () => ({ id: 1, type: "normal" }) },
      tabs: {
        onRemoved: noListener,
        onUpdated: noListener,
        create: async (opts: { url: string; active?: boolean }) => {
          const tab = { id: 100 + createdTabs.length, url: opts.url, active: Boolean(opts.active), status: "complete" };
          createdTabs.push(tab);
          return tab;
        },
        get: async (id: number) => createdTabs.find((t) => t.id === id) || null,
        remove: async (id: number) => {
          removedTabIds.push(id);
        },
        query: async () => createdTabs,
      },
      scripting: { executeScript: async () => [{ documentId: "doc1" }] },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });

  const [r1, r2] = (await vm.runInContext(
    source +
      `\nPromise.all([
        handleRpcMethod("fast_generate", {
          prompt: "Analyze data",
          model: "gemini-4-neon",
          temporary: false,
          conversationId: "multi_7788",
          responseId: "r_turn1",
          choiceId: "rc_turn1",
          files: [{ name: "data.csv", mimeType: "text/csv", bytes: 7, base64: "YSxiCjEsMg==" }],
        }),
        handleRpcMethod("fast_generate", { prompt: "Second parallel", model: "gemini-4-hydrogen", temporary: true }),
      ]);`,
    context,
  )) as Array<Record<string, unknown>>;

  expect(appFetches).toBe(1); // Single-flight SNlM0e coalescing!
  expect(r1.conversationId).toBe("multi_7788");
  expect(r1.responseId).toBe("r_turn2_99");
  expect(r1.choiceId).toBe("rc_turn2_01");
  expect(seenStreams.some((b) => decodeURIComponent(b).includes("/contrib_service/ttl_1d/mock_file_token_xyz"))).toBe(true);
  expect(seenStreams.some((b) => decodeURIComponent(b).includes("c_multi_7788"))).toBe(true);

  // Per-slot isolated background tabs do not overwrite or sweep each other
  const [slotA, slotB] = (await vm.runInContext(
    `Promise.all([
      handleRpcMethod("ensure_ready", { tabSlot: "job_dr_1" }),
      handleRpcMethod("ensure_ready", { tabSlot: "job_dr_2" }),
    ]);`,
    context,
  )) as Array<{ tabId: number }>;
  expect(slotA.tabId).not.toBe(slotB.tabId);
  expect(createdTabs.every((t) => t.active === false)).toBe(true);
  expect(removedTabIds).toEqual([]);

  // close_managed_tab({ allSlots: true }) cleans up all isolated slot tabs on shutdown
  const closeAll = (await vm.runInContext(
    `handleRpcMethod("close_managed_tab", { allSlots: true });`,
    context,
  )) as { closedCount: number };
  expect(closeAll.closedCount).toBeGreaterThanOrEqual(2);
  expect(removedTabIds).toEqual(expect.arrayContaining([slotA.tabId, slotB.tabId]));
});

it("aborts in-flight fast_generate fetch via cancel_fast_generate and hydrates persisted slotManagedTabs", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const noListener = { addListener: () => {} };
  const sessionStore: Record<string, unknown> = { slotManagedTabs: { job_persisted: 777 } };
  let aborted = false;

  const fetchMock = vi.fn(async (url: string, init?: { signal?: AbortSignal }) => {
    if (url.endsWith("/app")) {
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `<html><script>{"SNlM0e":"cancel_xsrf_123456","cfb2h":"boq_gemini-web-uiserver_20261201.02_p0"}</script></html>`,
      };
    }
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        aborted = true;
        const err = new Error("The operation was aborted");
        err.name = "AbortError";
        reject(err);
      });
    });
  });

  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    TextDecoder,
    crypto: { randomUUID: () => "33333333-4444-5555-6666-777777777777" },
    setTimeout,
    clearTimeout,
    fetch: fetchMock,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: {
          get: async () => ({
            token: "placeholder".repeat(4),
            enabled: false,
            subscriptionTierBySlot: { "0": "PRO" },
          }),
          set: async () => {},
        },
        session: {
          get: async () => ({ ...sessionStore }),
          set: async (obj: Record<string, unknown>) => Object.assign(sessionStore, obj),
        },
      },
      windows: { getAll: async () => [{ id: 1, focused: true, type: "normal" }], get: async () => ({ id: 1, type: "normal" }) },
      tabs: {
        onRemoved: noListener,
        onUpdated: noListener,
        get: async (id: number) =>
          id === 777 ? { id: 777, url: "https://gemini.google.com/app/dr1", active: false, status: "complete" } : null,
        query: async () => [],
      },
      scripting: { executeScript: async () => [{ documentId: "doc777" }] },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });

  vm.runInContext(source, context);

  // Hydrate persisted slot after simulated SW restart without creating a duplicate tab
  const restored = (await vm.runInContext(
    `handleRpcMethod("ensure_ready", { tabSlot: "job_persisted" });`,
    context,
  )) as { tabId: number };
  expect(restored.tabId).toBe(777);

  // Start fast_generate and cancel it end-to-end via cancel_fast_generate
  const fastPromise = vm.runInContext(
    `handleRpcMethod("fast_generate", { jobId: "fast_cancel_1", prompt: "Long task", model: "gemini-4-hydrogen" });`,
    context,
  ) as Promise<unknown>;
  await new Promise((r) => setTimeout(r, 25));
  const cancelRes = (await vm.runInContext(
    `handleRpcMethod("cancel_fast_generate", { jobId: "fast_cancel_1" });`,
    context,
  )) as { cancelled: boolean };
  expect(cancelRes.cancelled).toBe(true);
  await expect(fastPromise).rejects.toThrow(/FAST_CANCELLED:/);
  expect(aborted).toBe(true);
});

it("extracts Field 43 citations, Field 7 generated images, detects model downgrade, mounts gemId, and runs batchexecute RPCs zero-tab", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const noListener = { addListener: () => {} };
  const tabsCreate = vi.fn();
  let streamBodySeen = "";

  const fetchMock = vi.fn(async (url: string, init?: { body?: string }) => {
    if (url.endsWith("/app")) {
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `<html><script>{"SNlM0e":"v240_xsrf_123456","cfb2h":"boq_gemini-web-uiserver_20261202.01_p0"}</script></html>`,
      };
    }
    if (url.includes("lh3.googleusercontent.com/gg-dl/mock-img")) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => "image/png" },
        arrayBuffer: async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1]).buffer,
      };
    }
    if (url.includes("StreamGenerate")) {
      streamBodySeen = decodeURIComponent(String(init?.body || ""));
      // Sparse JSPB rich block at candidate[12]: field 7 ("8") = generated images, field 43 ("44") = citations
      const richBlock = [
        {
          "8": [[[[null, null, null, [null, null, "A sunset mountain", "https://lh3.googleusercontent.com/gg-dl/mock-img"]], ["img_id_1"]]]],
          "44": [
            [[" [cite: 1, 2]"], [
              [null, null, null, [[null, "https://www.example.com/doc1", "Example Doc 1"]]],
              [null, null, null, [[null, "https://docs.python.org/3/", "Python Docs"]]],
            ]],
          ],
        },
      ];
      const candidate: unknown[] = new Array(13).fill(null);
      candidate[0] = "rc_rich_1";
      candidate[1] = ["Grounded reply ![img](http://googleusercontent.com/image_generation_content/0)"];
      candidate[12] = richBlock;
      const inner = [
        null,
        ["c_rich_1", "r_rich_1"],
        null,
        null,
        [candidate],
        "56fdd199312815e2",
        null,
        null,
        "4 Hydrogen", // Requested Carbon -> silently downgraded to Hydrogen!
      ];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", null, JSON.stringify(inner)]])}\n`,
      };
    }
    if (url.includes("rpcids=otAQ7b")) {
      const body: unknown[] = new Array(16).fill(null);
      body[15] = [
        ["95a4c0abcba24364", "Carbon", "Code & complex", null, null, null, null, null, null, null, null, "4 Carbon"],
        ["e6fa609c3fa255c0", "Neon", "Deeper analysis", null, null, null, null, null, null, null, null, "4 Neon"],
      ];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", "otAQ7b", JSON.stringify(body), null, null, null, "generic"]])}\n`,
      };
    }
    if (url.includes("rpcids=CNgdBe")) {
      const sysBody = [null, null, [["gem_sys_1", ["Coding Partner", "Helps with code"], ["Be concise"]]]];
      const custBody = [null, null, [["gem_cust_1", ["Security Auditor", "Finds bugs"], ["Audit strictly"]]]];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () =>
          `)]}'\n100\n${JSON.stringify([
            ["wrb.fr", "CNgdBe", JSON.stringify(sysBody), null, null, null, "system"],
            ["wrb.fr", "CNgdBe", JSON.stringify(custBody), null, null, null, "custom"],
          ])}\n`,
      };
    }
    if (url.includes("rpcids=MaZiqc")) {
      const recentBody = [null, null, [["c_conv_alpha", "Alpha Architecture"], ["c_conv_beta", "Beta Plan"]]];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () =>
          `)]}'\n100\n${JSON.stringify([["wrb.fr", "MaZiqc", JSON.stringify(recentBody), null, null, null, "recent"]])}\n`,
      };
    }
    return { ok: true, status: 200, type: "basic", text: async () => ")]}'\n[]" };
  });

  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    TextDecoder,
    Uint8Array,
    btoa,
    crypto: { randomUUID: () => "44444444-5555-6666-7777-888888888888" },
    setTimeout,
    clearTimeout,
    fetch: fetchMock,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => ({ token: "placeholder".repeat(4), enabled: false }), set: async () => {} },
        session: { get: async () => ({}), set: async () => {} },
      },
      tabs: { onRemoved: noListener, onUpdated: noListener, create: tabsCreate },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });

  vm.runInContext(source, context);

  const fastRes = (await vm.runInContext(
    `handleRpcMethod("fast_generate", { prompt: "Test @YouTube", model: "gemini-4-carbon", gemId: "gem_cust_1", fetchImages: true, temporary: true });`,
    context,
  )) as Record<string, unknown>;

  expect(tabsCreate).not.toHaveBeenCalled();
  expect(streamBodySeen).toContain("gem_cust_1");
  expect(fastRes.text).toBe("Grounded reply");
  expect(fastRes.modelDowngraded).toBe(true);
  expect(fastRes.reportedModel).toBe("4 Hydrogen");
  expect(fastRes.sources).toEqual([
    { title: "Example Doc 1", url: "https://www.example.com/doc1", domain: "example.com" },
    { title: "Python Docs", url: "https://docs.python.org/3/", domain: "docs.python.org" },
  ]);
  expect((fastRes.images as Array<{ base64?: string; mimeType?: string }>)[0].mimeType).toBe("image/png");
  expect((fastRes.images as Array<{ base64?: string }>)[0].base64).toBeTruthy();

  const modelsRes = (await vm.runInContext(`handleRpcMethod("fast_list_models", {});`, context)) as {
    models: Array<{ label: string }>;
  };
  expect(modelsRes.models.map((m) => m.label)).toEqual(["4 Carbon", "4 Neon"]);

  const gemsRes = (await vm.runInContext(`handleRpcMethod("fast_list_gems", {});`, context)) as {
    gems: Array<{ id: string; predefined: boolean }>;
  };
  expect(gemsRes.gems).toEqual([
    expect.objectContaining({ id: "gem_sys_1", predefined: true }),
    expect.objectContaining({ id: "gem_cust_1", predefined: false }),
  ]);

  const convRes = (await vm.runInContext(
    `handleRpcMethod("fast_list_conversations", { limit: 10, query: "beta" });`,
    context,
  )) as Array<{ id: string; title: string }>;
  expect(convRes).toEqual([expect.objectContaining({ id: "conv_beta", title: "Beta Plan" })]);
});

it("handles fast_delete_conversations normalization, XSRF retry, wrb.fr null success, and stream-abort CID cleanup", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const noListener = { addListener: () => {} };
  const calls: Array<{ url: string; body: string }> = [];
  let deleteAttempt = 0;

  const fetchMock = vi.fn(async (url: string, init?: { body?: string }) => {
    const body = typeof init?.body === "string" ? init.body : "";
    calls.push({ url, body });
    if (url.endsWith("/app")) {
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `{"SNlM0e":"xsrf_tok_${deleteAttempt}","cfb2h":"boq_gemini-web-uiserver_20261118.04_p0"}`,
      };
    }
    if (url.includes("rpcids=GzXR5e")) {
      deleteAttempt += 1;
      if (deleteAttempt === 1) {
        return { ok: false, status: 400, type: "basic", text: async () => "bad xsrf" };
      }
      const decoded = decodeURIComponent(body);
      const rows = decoded.includes("c_convB")
        ? [["er", "GzXR5e", null, null, null, [5, "not_found"], "generic"]]
        : [["wrb.fr", "GzXR5e", null, null, null, [], "generic"]];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify(rows)}\n`,
      };
    }
    if (url.includes("StreamGenerate")) {
      // Simulate stream that emits CID frame and then fails mid-stream
      let chunkSent = false;
      const frame = `)]}'\n99\n${JSON.stringify([["wrb.fr", null, JSON.stringify([null, ["c_aborted123", "r_1"], null, null, [["rc_1", ["partial"]]]])]])}\n`;
      return {
        ok: true,
        status: 200,
        type: "basic",
        body: {
          getReader: () => ({
            read: async () => {
              if (!chunkSent) {
                chunkSent = true;
                return { done: false, value: new TextEncoder().encode(frame) };
              }
              const abortErr = new Error("The operation was aborted.");
              abortErr.name = "AbortError";
              throw abortErr;
            },
            cancel: async () => {},
          }),
        },
      };
    }
    return { ok: false, status: 404, type: "basic", text: async () => "" };
  });

  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    TextDecoder,
    TextEncoder,
    crypto: { randomUUID: () => "22222222-3333-4444-5555-666666666666" },
    setTimeout,
    clearTimeout,
    fetch: fetchMock,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => ({ token: "placeholder".repeat(4), enabled: false }), set: async () => {} },
        session: { get: async () => ({}), set: async () => {} },
      },
      tabs: { onRemoved: noListener, onUpdated: noListener, create: vi.fn() },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });

  // 1. Batch delete normalizes c_ prefix, deduplicates, retries HTTP 400 XSRF, treats null wrb.fr & not_found as deleted
  const delRes = (await vm.runInContext(
    source + `\nhandleRpcMethod("fast_delete_conversations", { conversationIds: ["c_convA", "convA", "convB"], authUser: "1" });`,
    context,
  )) as { deleted: string[]; failed: Array<{ id: string; error: string }> };
  expect(delRes.failed).toEqual([]);
  expect([...delRes.deleted].sort()).toEqual(["convA", "convB"]);
  const delReq = calls.filter((c) => c.url.includes("rpcids=GzXR5e"));
  expect(delReq.length).toBe(3);
  expect(delReq.every((r) => r.url.includes("/u/1/_/BardChatUi/data/batchexecute"))).toBe(true);
  expect(delReq.some((r) => decodeURIComponent(r.body).includes("c_convA"))).toBe(true);
  expect(delReq.some((r) => decodeURIComponent(r.body).includes("c_convB"))).toBe(true);

  // 2. Stream timeout/abort after partial text preserves partial content while still cleaning up temporary CID
  const partialRes = (await vm.runInContext(
    `handleRpcMethod("fast_generate", { prompt: "abort test", temporary: true, timeoutMs: 10000 });`,
    context,
  )) as { text: string; partial?: boolean; partialTimeoutReason?: string };
  expect(partialRes.text).toBe("partial");
  expect(partialRes.partial).toBe(true);
  expect(partialRes.partialTimeoutReason).toMatch(/FAST_TIMEOUT:/);
  expect(calls.some((c) => c.url.includes("rpcids=GzXR5e") && decodeURIComponent(c.body).includes("c_aborted123"))).toBe(true);
});

it("fast_list_conversations uses unpartitioned recent filter (field 10) and paginates cursors without corrupting pinned flags", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const noListener = { addListener: () => {} };
  const maZiqcPayloads: string[] = [];

  const fetchMock = vi.fn(async (url: string, init?: { body?: string }) => {
    const body = typeof init?.body === "string" ? init.body : "";
    if (url.endsWith("/app")) {
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `{"SNlM0e":"xsrf_list_tok","cfb2h":"boq_gemini-web-uiserver_20261202.12_p0"}`,
      };
    }
    if (url.includes("rpcids=MaZiqc")) {
      const decoded = decodeURIComponent(body);
      maZiqcPayloads.push(decoded);
      if (decoded.includes("cursor_p2")) {
        const page2 = [null, null, [["c_recent_3", "Recent Page 2"]]];
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () =>
            `)]}'\n100\n${JSON.stringify([["wrb.fr", "MaZiqc", JSON.stringify(page2), null, null, null, "recent"]])}\n`,
        };
      }
      const pinnedBody = [null, null, [["c_pin_1", "Pinned Chat"]]];
      const recentPage1 = [null, "cursor_p2", [["c_recent_1", "Recent Unpartitioned 1"], ["c_recent_2", "Recent Unpartitioned 2"]]];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () =>
          `)]}'\n100\n${JSON.stringify([
            ["wrb.fr", "MaZiqc", JSON.stringify(pinnedBody), null, null, null, "pinned"],
            ["wrb.fr", "MaZiqc", JSON.stringify(recentPage1), null, null, null, "recent"],
          ])}\n`,
      };
    }
    return { ok: false, status: 404, type: "basic", text: async () => "" };
  });

  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    TextDecoder,
    TextEncoder,
    crypto: { randomUUID: () => "33333333-4444-5555-6666-777777777777" },
    setTimeout,
    clearTimeout,
    fetch: fetchMock,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => ({ token: "placeholder".repeat(4), enabled: false }), set: async () => {} },
        session: { get: async () => ({}), set: async () => {} },
      },
      tabs: { onRemoved: noListener, onUpdated: noListener, create: vi.fn() },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });

  vm.runInContext(source, context);
  const res = (await vm.runInContext(
    `handleRpcMethod("fast_list_conversations", { limit: 100 });`,
    context,
  )) as Array<{ id: string; title: string; pinned: boolean }>;

  expect(res).toEqual([
    expect.objectContaining({ id: "pin_1", title: "Pinned Chat", pinned: true }),
    expect.objectContaining({ id: "recent_1", title: "Recent Unpartitioned 1", pinned: false }),
    expect.objectContaining({ id: "recent_2", title: "Recent Unpartitioned 2", pinned: false }),
    expect.objectContaining({ id: "recent_3", title: "Recent Page 2", pinned: false }),
  ]);
  expect(maZiqcPayloads.length).toBe(2);
  expect(maZiqcPayloads[0]).toContain("[1,null,1]");
  expect(maZiqcPayloads[0]).toContain("[0,null,1,null,null,null,null,null,null,1]");
  expect(maZiqcPayloads[1]).toContain("cursor_p2");
});

it("runs Deep Research completely zero-tab (Turn 1 plan -> auto-confirm Turn 2 -> vCj0tc artifact hydration)", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const noListener = { addListener: () => {} };
  const tabsCreate = vi.fn();
  const streamPayloads: Array<unknown[]> = [];
  let streamCall = 0;

  const fetchMock = vi.fn(async (url: string, init?: { body?: string }) => {
    const body = typeof init?.body === "string" ? init.body : "";
    if (url.endsWith("/app")) {
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `{"SNlM0e":"xsrf_dr_tok","cfb2h":"boq_gemini-web-uiserver_20261203.04_p0"}`,
      };
    }
    if (url.includes("StreamGenerate")) {
      streamCall += 1;
      const freq = new URLSearchParams(body).get("f.req") || "[]";
      const outer = JSON.parse(freq);
      const inner = JSON.parse(outer[1]);
      streamPayloads.push(inner);

      if (streamCall === 1) {
        // Turn 1: Research plan proposal in richBlock field 56 (AHd)
        const richBlock = [
          null,
          {
            "56": [
              "QUIC vs TCP Fast Open",
              [
                [1, "Protocol Basics", "Compare handshake round trips"],
                [2, "Security", "Analyze 0-RTT replay tradeoffs"],
              ],
              "Ready in a few mins",
              ["Start research", [null, null, null, "Start research"]],
            ],
          },
        ];
        const cand = ["rc_plan_1", ["Here is my plan.\nhttp://googleusercontent.com/deep_research_confirmation_content/0"]];
        cand[12] = richBlock as unknown as string;
        const frame = [null, ["c_dr_zero_1", "r_plan_1"], null, null, [cand]];
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", null, JSON.stringify(frame)]])}\n`,
        };
      }

      // Turn 2: Async cloud Deep Research placeholder + artifactId
      const art = new Array(18).fill(null);
      art[0] = "im_dr_art_1";
      art[2] = "QUIC vs TCP Fast Open";
      art[10] = 3;
      art[17] = ["", [], null, []];
      const cand2: unknown[] = [
        "rc_exec_2",
        ["Great, I'm on it. You can leave this chat in the meantime.\nhttp://googleusercontent.com/immersive_entry_chip/0"],
      ];
      cand2[30] = [art];
      const frame2 = [null, ["c_dr_zero_1", "r_exec_2"], null, null, [cand2]];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", null, JSON.stringify(frame2)]])}\n`,
      };
    }
    if (url.includes("rpcids=vCj0tc")) {
      const fullReport = "# QUIC vs TCP Fast Open\n\n" + "Detailed security and latency analysis of 0-RTT handshakes. ".repeat(8);
      const artBody = new Array(18).fill(null);
      artBody[0] = "im_dr_art_1";
      artBody[2] = "QUIC vs TCP Fast Open";
      artBody[10] = 3;
      artBody[17] = [fullReport, [["https://datatracker.ietf.org/doc/html/rfc9000", "RFC 9000 QUIC"]], "en", []];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () =>
          `)]}'\n100\n${JSON.stringify([["wrb.fr", "vCj0tc", JSON.stringify(artBody), null, null, null, "generic"]])}\n`,
      };
    }
    return { ok: false, status: 404, type: "basic", text: async () => "" };
  });

  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    TextDecoder,
    TextEncoder,
    crypto: { randomUUID: () => "44444444-5555-6666-7777-888888888888" },
    setTimeout,
    clearTimeout,
    fetch: fetchMock,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => ({ token: "placeholder".repeat(4), enabled: false }), set: async () => {} },
        session: { get: async () => ({}), set: async () => {} },
      },
      tabs: { onRemoved: noListener, onUpdated: noListener, create: tabsCreate },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });

  vm.runInContext(source, context);
  const res = (await vm.runInContext(
    `handleRpcMethod("fast_generate", { prompt: "Compare QUIC vs TFO", feature: "deep_research", temporary: false, deferTemporaryDelete: true, timeoutMs: 30000 });`,
    context,
  )) as { text: string; sources?: Array<{ url: string }>; remoteConversationId: string };

  expect(tabsCreate).not.toHaveBeenCalled();
  expect(streamPayloads).toHaveLength(2);
  expect(streamPayloads[0][49]).toBe(1); // FEATURE_MODE_DEEP_RESEARCH
  expect(streamPayloads[0][45]).toBeNull(); // never temporary for Deep Research
  expect(streamPayloads[0][83]).toBeNull(); // no Remy-only flag on Deep Research
  expect((streamPayloads[1][0] as unknown[])[0]).toBe("Start research");
  expect((streamPayloads[1][2] as unknown[]).slice(0, 3)).toEqual(["c_dr_zero_1", "r_plan_1", "rc_plan_1"]);
  expect(res.remoteConversationId).toBe("dr_zero_1");
  expect(res.text).toContain("# QUIC vs TCP Fast Open");
  expect(res.sources?.some((s) => s.url === "https://datatracker.ietf.org/doc/html/rfc9000")).toBe(true);
});

it("detaches confirmed Deep Research to zero-tab cloud polling (closes tab immediately and completes via hNvQHb)", async () => {
  const fullReport =
    "# Final Cloud Deep Research Report\n\n" +
    "Detailed multi-section findings comparing QUIC 0-RTT and TCP Fast Open across modern CDN deployments. ".repeat(10);
  const closeManagedTab = vi.fn(async () => {});
  const deleteConversations = vi.fn(async (ids: string[]) => ({ deleted: ids, failed: [] }));
  let planConfirmed = false;
  let fastConvCalls = 0;

  const fastGetConversation = vi.fn(async () => {
    fastConvCalls += 1;
    if (fastConvCalls === 1) {
      return {
        conversationId: "dr_cloud_1",
        url: "https://gemini.google.com/app/dr_cloud_1",
        title: "QUIC vs TFO",
        inProgress: false,
        convStatusState: 0,
        turns: [
          { index: 0, userText: "Deep topic", assistantMarkdown: "Here's my plan.", assistantPlainText: "Here's my plan.", sources: [] },
          {
            index: 1,
            userText: "Start research",
            assistantMarkdown: "Great, I'm on it. This can take up to an hour, and I'll let you know when the research is finished. You can leave this chat in the meantime.",
            assistantPlainText: "Great, I'm on it.",
            sources: [],
          },
        ],
      };
    }
    return {
      conversationId: "dr_cloud_1",
      url: "https://gemini.google.com/app/dr_cloud_1",
      title: "QUIC vs TFO",
      inProgress: false,
      convStatusState: 0,
      turns: [
        { index: 0, userText: "Deep topic", assistantMarkdown: "Here's my plan.", assistantPlainText: "Here's my plan.", sources: [] },
        {
          index: 1,
          userText: "Start research",
          assistantMarkdown: fullReport,
          assistantPlainText: fullReport,
          sources: [{ title: "RFC 9000", url: "https://datatracker.ietf.org/doc/html/rfc9000", domain: "datatracker.ietf.org" }],
        },
      ],
    };
  });

  const driver = {
    connectionMode: "extension" as const,
    config: { appUrl: "https://gemini.google.com/app", quiescenceMs: 30 },
    ensureReady: vi.fn(async () => ({
      status: "ready",
      url: "https://gemini.google.com/app",
      conversationId: null,
      title: null,
      currentModel: "Carbon",
      connectionMode: "extension",
    })),
    inspectSession: vi.fn(async () => ({
      status: "ready",
      url: "https://gemini.google.com/app/dr_cloud_1",
      conversationId: "dr_cloud_1",
      title: "QUIC vs TFO",
      currentModel: "Carbon",
      connectionMode: "extension",
    })),
    startNewChat: vi.fn(async () => ({ temporaryActive: false })),
    setFeature: vi.fn(async () => ({ feature: "deep_research", activated: true })),
    submitPrompt: vi.fn(async () => ({ prevUserCount: 0, prevResponseCount: 0, prevLastResponseHtmlLength: 0 })),
    confirmResearchPlan: vi.fn(async () => {
      planConfirmed = true;
      return { confirmed: true };
    }),
    pollTurnState: vi.fn(async () => ({
      session: {
        status: planConfirmed ? "ready" : "awaiting_research_plan",
        url: "https://gemini.google.com/app/dr_cloud_1",
        conversationId: "dr_cloud_1",
        title: "QUIC vs TFO",
        currentModel: "Carbon",
        connectionMode: "extension",
      },
      probe: {
        userCount: planConfirmed ? 2 : 1,
        responseCount: planConfirmed ? 2 : 1,
        lastHtmlLength: 140,
        lastHtmlHash: planConfirmed ? "hash_turn2" : "hash_turn1",
        lastHtmlNonEmpty: true,
        stopVisible: false,
        busyVisible: false,
        actionBarVisible: true,
        researchPlanVisible: !planConfirmed,
        quotaLimited: false,
        bannerText: null,
        quietElapsedMs: 200,
      },
    })),
    extractRawTurn: vi.fn(async () => ({
      cleanedHtml: planConfirmed
        ? "<p>Great, I'm on it. You can leave this chat in the meantime.</p>"
        : "<h2>Plan</h2><p>1. Step A</p>",
      plainText: planConfirmed
        ? "Great, I'm on it. You can leave this chat in the meantime."
        : "Plan Step A",
      thoughts: "",
      codeBlocks: [],
      sources: [],
      images: [],
    })),
    fastGetConversation,
    closeManagedTab,
    deleteConversations,
  } as unknown as GeminiDriver;

  const manager = new JobManager(driver, new SessionStore(path.join(os.tmpdir(), "gemini-mcp-test-unused-dr-cloud-detach.json")));
  const paused = await manager.submitAsk({
    prompt: "Deep topic",
    feature: "deep_research",
    researchPlanAction: "pause",
    includeSources: true,
    wait: true,
    timeoutMs: 10_000,
  });

  expect(paused.ok).toBe(true);
  expect(paused.job?.status).toBe("awaiting_research_plan");
  expect(deleteConversations).not.toHaveBeenCalled();

  const confirmed = await manager.pollJob(paused.job!.jobId, {
    action: "confirm_research_plan",
    waitMs: 10_000,
  });
  expect(confirmed.status).toBe("completed");
  expect(confirmed.transport).toBe("fast_rpc");
  expect(closeManagedTab).toHaveBeenCalledTimes(1);
  expect(manager.getActiveDomJobIds()).toEqual([]);
  expect(confirmed.response?.markdown).toContain("# Final Cloud Deep Research Report");
  expect(confirmed.response?.sources?.[0]?.url).toBe("https://datatracker.ietf.org/doc/html/rfc9000");
  expect(deleteConversations).toHaveBeenCalledWith(["dr_cloud_1"], expect.anything());
});

it("fast_get_conversation parses hNvQHb turns chronologically and hydrates deferred artifacts via vCj0tc", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const noListener = { addListener: () => {} };
  const fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith("/app")) {
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `{"SNlM0e":"xsrf_conv_tok","cfb2h":"boq_gemini-web-uiserver_20261203.04_p0"}`,
      };
    }
    if (url.includes("rpcids=hNvQHb")) {
      const artPlaceholder = new Array(18).fill(null);
      artPlaceholder[0] = "im_hydrated_1";
      artPlaceholder[2] = "Canvas Utility";
      artPlaceholder[10] = 2;
      artPlaceholder[14] = ["", "ts"];
      const newestCand: unknown[] = ["rc_2", ["Created your Canvas utility."]];
      newestCand[30] = [artPlaceholder];
      const newestTurn = [["c_conv_1", "r_2"], null, [["Write debounce"]], [[newestCand]]];
      const olderTurn = [["c_conv_1", "r_1"], null, [["Hello"]], [[["rc_1", ["Hi there!"]]]]];
      const body = [[newestTurn, olderTurn], null, null, ["Debounce Chat"], [0]];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () =>
          `)]}'\n100\n${JSON.stringify([["wrb.fr", "hNvQHb", JSON.stringify(body), null, null, null, "generic"]])}\n`,
      };
    }
    if (url.includes("rpcids=vCj0tc")) {
      const hydrated = new Array(18).fill(null);
      hydrated[0] = "im_hydrated_1";
      hydrated[2] = "Canvas Utility";
      hydrated[10] = 2;
      hydrated[14] = ["export const debounce = () => {};", "typescript"];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () =>
          `)]}'\n100\n${JSON.stringify([["wrb.fr", "vCj0tc", JSON.stringify(hydrated), null, null, null, "generic"]])}\n`,
      };
    }
    return { ok: false, status: 404, type: "basic", text: async () => "" };
  });

  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    TextDecoder,
    TextEncoder,
    crypto: { randomUUID: () => "55555555-6666-7777-8888-999999999999" },
    setTimeout,
    clearTimeout,
    fetch: fetchMock,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => ({ token: "placeholder".repeat(4), enabled: false }), set: async () => {} },
        session: { get: async () => ({}), set: async () => {} },
      },
      tabs: { onRemoved: noListener, onUpdated: noListener, create: vi.fn() },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });

  vm.runInContext(source, context);
  const conv = (await vm.runInContext(
    `handleRpcMethod("fast_get_conversation", { conversationId: "conv_1", lastNTurns: 5, includeThoughts: false });`,
    context,
  )) as { title: string; turns: Array<{ userText: string; assistantMarkdown: string; canvas?: { content: string; language?: string } }> };

  expect(conv.title).toBe("Debounce Chat");
  expect(conv.turns).toHaveLength(2);
  expect(conv.turns[0].userText).toBe("Hello");
  expect(conv.turns[1].userText).toBe("Write debounce");
  expect(conv.turns[1].canvas?.content).toBe("export const debounce = () => {};");
  expect(conv.turns[1].canvas?.language).toBe("typescript");
});

it("prevents idle Chrome lag: page-awake stays native when visible+unfocused and content skips link scan when signed in", async () => {
  const awakeSrc = await readFile("extension/page-awake.js", "utf8");
  const nativeRaf = vi.fn(() => 7);
  const awakeCtx = vm.createContext({
    name: "__gemini_mcp_isolated_tab__",
    requestAnimationFrame: nativeRaf,
    cancelAnimationFrame: () => {},
    addEventListener: () => {},
    document: { hidden: false, hasFocus: () => false, readyState: "complete" },
    location: { hash: "", pathname: "/app", search: "" },
    performance: { now: () => 5000 },
    setTimeout,
    clearTimeout,
  });
  awakeCtx.window = awakeCtx;
  vm.runInContext(awakeSrc, awakeCtx);
  const rafId = (awakeCtx.requestAnimationFrame as (cb: () => void) => number)(() => {});
  expect(rafId).toBe(7);
  expect(nativeRaf).toHaveBeenCalledOnce();

  const contentSrc = await readFile("extension/content.js", "utf8");
  const getComputedStyleSpy = vi.fn(() => ({ display: "block", visibility: "visible", opacity: "1" }));
  const fakeComposer = {
    isConnected: true,
    getClientRects: () => [{ width: 100, height: 40 }],
    getBoundingClientRect: () => ({ width: 100, height: 40 }),
  };
  const linkQuerySpy = vi.fn(() => []);
  const contentCtx = vm.createContext({
    window: {
      location: { href: "https://gemini.google.com/app" },
      getComputedStyle: getComputedStyleSpy,
      dispatchEvent: () => {},
    },
    document: {
      body: {},
      hidden: false,
      title: "Google Gemini",
      querySelectorAll: (sel: string) => {
        if (sel === "a, button") return linkQuerySpy();
        if (sel.includes("ql-editor")) return [fakeComposer];
        return [];
      },
    },
    URL,
    performance,
    CustomEvent,
    MutationObserver: class { observe() {} disconnect() {} },
  });
  vm.runInContext(contentSrc, contentCtx);
  const snap = (await vm.runInContext(
    'window.__geminiMcpContentApi.dispatchAction({ action: "inspect_session" })',
    contentCtx,
  )) as { status: string };
  expect(snap.status).toBe("ready");
  expect(linkQuerySpy).not.toHaveBeenCalled();
});

it("defaults omitted model to Carbon with high thinking (never Hydrogen), mounts notebookIds in field 12, and runs NXpLKc / XPSWpd / Jba3ib zero-tab", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const noListener = { addListener: () => {} };
  const streamPayloads: unknown[][] = [];
  const rpcBodies: Array<{ rpc: string; body: string }> = [];

  const fetchMock = vi.fn(async (url: string, init?: { body?: string }) => {
    const body = typeof init?.body === "string" ? init.body : "";
    if (url.endsWith("/app")) {
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `{"SNlM0e":"xsrf_v27_token_ok","cfb2h":"boq_gemini-web-uiserver_20261203.03_p0"}`,
      };
    }
    if (url.includes("StreamGenerate")) {
      const sp = new URLSearchParams(body);
      const outer = JSON.parse(sp.get("f.req") || "[]");
      streamPayloads.push(JSON.parse(outer[1]));
      const inner = [null, ["c_nb_1", "r_nb_1"], null, null, [["rc_nb_1", ["Grounded on notebook"]]], "95a4c0abcba24364", null, null, "4 Carbon"];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", null, JSON.stringify(inner)]])}\n`,
      };
    }
    if (url.includes("rpcids=NXpLKc")) {
      rpcBodies.push({ rpc: "NXpLKc", body });
      const nbBody = [[["nb_arch_1", "Personal Architecture KB", [1796320000, 0], 12]]];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", "NXpLKc", JSON.stringify(nbBody), null, null, null, "generic"]])}\n`,
      };
    }
    if (url.includes("rpcids=XPSWpd")) {
      rpcBodies.push({ rpc: "XPSWpd", body });
      const taskBody = [
        [
          [
            "task_daily_1",
            [["Summarize AI releases", null, "AI Radar", 1], null, [[[[9, 0, 0]], [1, 3, 5], null, null, [1, 5], null, null, ["Asia/Shanghai"]]], ["c_sched_1"]],
            [1],
          ],
        ],
      ];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", "XPSWpd", JSON.stringify(taskBody), null, null, null, "generic"]])}\n`,
      };
    }
    if (url.includes("rpcids=Jba3ib")) {
      rpcBodies.push({ rpc: "Jba3ib", body });
      const createdBody = [null, ["task_new_1", [["Check RFC updates", null, "RFC Watch", 1], null, [[[[8, 30, 0]], null, null, null, [1, 4], null, null, ["UTC"]]], [null]], [1]]];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", "Jba3ib", JSON.stringify(createdBody), null, null, null, "generic"]])}\n`,
      };
    }
    if (url.includes("rpcids=GzXR5e") || url.includes("rpcids=DH63Df") || url.includes("rpcids=Q4Gw3c")) {
      const match = url.match(/rpcids=([^&]+)/);
      const rpc = match ? match[1] : "";
      rpcBodies.push({ rpc, body });
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", rpc, null, null, null, [], "generic"]])}\n`,
      };
    }
    return { ok: false, status: 404, type: "basic", text: async () => "" };
  });

  const tabsCreate = vi.fn();
  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    TextDecoder,
    TextEncoder,
    crypto: { randomUUID: () => "77777777-8888-9999-aaaa-bbbbbbbbbbbb" },
    setTimeout,
    clearTimeout,
    fetch: fetchMock,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => ({ token: "placeholder".repeat(4), enabled: false }), set: async () => {} },
        session: { get: async () => ({}), set: async () => {} },
      },
      tabs: { onRemoved: noListener, onUpdated: noListener, create: tabsCreate },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });

  vm.runInContext(source, context);

  // 1. Omitted model defaults to Neon (mode 3, high thinking think=2) & mounts notebookIds in inner[0][3] field 12
  const genRes = (await vm.runInContext(
    `handleRpcMethod("fast_generate", { prompt: "Review architecture", notebookIds: ["nb_arch_1"], temporary: true });`,
    context,
  )) as { text: string; reportedModel: string };
  expect(tabsCreate).not.toHaveBeenCalled();
  expect(genRes.text).toBe("Grounded on notebook");
  expect(streamPayloads[0][79]).toBe(3); // Neon mode=3 (Pro default)
  expect(streamPayloads[0][80]).toBe(2); // High thinking by default
  expect(streamPayloads[0][96]).toBe(1);
  // Explicit -medium and -low overrides still work; Auto routes to Neon high; Ultra accountTier enables Carbon
  const cfgAuto = vm.runInContext(`resolveFastModelConfig("Auto")`, context) as { mode: number; think: number };
  const cfgMed = vm.runInContext(`resolveFastModelConfig("Carbon-medium", { accountTier: "ultra" })`, context) as { mode: number; think: number };
  const cfgLow = vm.runInContext(`resolveFastModelConfig("Neon-low")`, context) as { mode: number; think: number };
  expect(cfgAuto).toMatchObject({ mode: 3, think: 2 });
  expect(cfgMed).toMatchObject({ mode: 8, think: 4 });
  expect(cfgLow).toMatchObject({ mode: 3, think: 1 });
  const fileSlot = (streamPayloads[0][0] as unknown[])[3] as unknown[][];
  expect(fileSlot).toHaveLength(1);
  expect(fileSlot[0][11]).toEqual([["nb_arch_1"]]);

  // 2. fast_list_notebooks parses NXpLKc
  const nbRes = (await vm.runInContext(`handleRpcMethod("fast_list_notebooks", {});`, context)) as {
    notebooks: Array<{ id: string; displayName: string; sourceCount?: number }>;
  };
  expect(nbRes.notebooks).toHaveLength(1);
  expect(nbRes.notebooks[0]).toMatchObject({ id: "nb_arch_1", displayName: "Personal Architecture KB", sourceCount: 12 });

  // 3. fast_list_tasks & fast_manage_task (create/pause/delete)
  const tasksRes = (await vm.runInContext(`handleRpcMethod("fast_list_tasks", {});`, context)) as {
    tasks: Array<{ id: string; title: string; status: string; conversationId?: string }>;
  };
  expect(tasksRes.tasks).toHaveLength(1);
  expect(tasksRes.tasks[0]).toMatchObject({ id: "task_daily_1", title: "AI Radar", status: "active", conversationId: "sched_1" });

  const createRes = (await vm.runInContext(
    `handleRpcMethod("fast_manage_task", { action: "create", prompt: "Check RFC updates", title: "RFC Watch", hour: 8, minute: 30, unit: "day", timeZone: "UTC" });`,
    context,
  )) as { ok: boolean; task?: { id: string; title: string } };
  expect(createRes.ok).toBe(true);
  expect(createRes.task).toMatchObject({ id: "task_new_1", title: "RFC Watch" });

  await vm.runInContext(`handleRpcMethod("fast_manage_task", { action: "pause", taskId: "task_new_1" });`, context);
  await vm.runInContext(`handleRpcMethod("fast_manage_task", { action: "delete", taskId: "task_new_1" });`, context);
  expect(rpcBodies.some((r) => r.rpc === "DH63Df")).toBe(true);
  const delCall = rpcBodies.find((r) => r.rpc === "Q4Gw3c");
  expect(delCall).toBeDefined();
  const delReq = JSON.parse(new URLSearchParams(delCall!.body).get("f.req") || "[]");
  expect(JSON.parse(delReq[0][0][1])).toEqual([null, ["task_new_1"]]);
});

it("v2.9: sets native isTemporaryChat header flag (field 8=1), falls back to canvasArtifact text instead of no-content error, and polls Remy inProgress subagent via hNvQHb", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const noListener = { addListener: () => {} };
  const capturedModelHeaders: string[] = [];
  let streamTurn = 0;
  let hnvqhbCalls = 0;

  const fetchMock = vi.fn(async (url: string, init?: { headers?: Record<string, string>; body?: string }) => {
    if (url.endsWith("/app")) {
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `{"SNlM0e":"xsrf_v29_token_ok","cfb2h":"boq_gemini-web-uiserver_20261204.01_p0"}`,
      };
    }
    if (url.includes("StreamGenerate")) {
      streamTurn += 1;
      capturedModelHeaders.push(String(init?.headers?.["x-goog-ext-525001261-jspb"] || ""));
      if (streamTurn === 1) {
        // Turn 1: text frame followed by pure placeholder chip + canvasArtifact -> must not lose text or throw no-content!
        const cand1 = ["rc_v29_1", ["Initial real body text"]];
        const cand2 = ["rc_v29_1", ["http://googleusercontent.com/immersive_entry_chip/0"]];
        const frame1 = [null, ["c_v29_1", "r_v29_1"], null, null, [cand1], "e6fa609c3fa255c0", null, null, "4 Neon"];
        const frame2 = [null, ["c_v29_1", "r_v29_1"], null, null, [cand2]];
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () =>
            `)]}'\n100\n${JSON.stringify([["wrb.fr", null, JSON.stringify(frame1)]])}\n100\n${JSON.stringify([["wrb.fr", null, JSON.stringify(frame2)]])}\n`,
        };
      }
      // Turn 2: Remy short kickoff preamble -> triggers hNvQHb inProgress check and retrieves full report!
      const candKick = [
        "rc_v29_2",
        ["已解压源码并启动并行逐模块审计，完成后将汇总输出报告。"],
      ];
      const frameKick = [null, ["c_v29_remy", "r_v29_2"], null, null, [candKick], "e6fa609c3fa255c0", null, null, "4 Neon"];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", null, JSON.stringify(frameKick)]])}\n`,
      };
    }
    if (url.includes("rpcids=hNvQHb")) {
      hnvqhbCalls += 1;
      const doneText = "完整审计报告：发现 3 个核心 P0 问题并给出最小闭环修复建议，已核实所有调用链与边界条件。".repeat(4);
      const body = [
        [[["c_v29_remy", "r_v29_2"], null, [["Audit"]], [[["rc_v29_2", [doneText]]]]]],
        null,
        null,
        ["Audit"],
        [hnvqhbCalls === 1 ? 2 : 1],
      ];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", "hNvQHb", JSON.stringify(body), null, null, null, "generic"]])}\n`,
      };
    }
    if (url.includes("rpcids=GzXR5e")) {
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", "GzXR5e", null, null, null, [], "generic"]])}\n`,
      };
    }
    return { ok: false, status: 404, type: "basic", text: async () => "" };
  });

  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    TextDecoder,
    TextEncoder,
    crypto: { randomUUID: () => "88888888-9999-aaaa-bbbb-cccccccccccc" },
    setTimeout,
    clearTimeout,
    fetch: fetchMock,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => ({ token: "placeholder".repeat(4), enabled: false }), set: async () => {} },
        session: { get: async () => ({}), set: async () => {} },
      },
      tabs: { onRemoved: noListener, onUpdated: noListener, create: vi.fn() },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });

  vm.runInContext(source, context);

  // 1) File-free temporary chat sets field 8 (index 7) = 1 in x-goog-ext-525001261-jspb and preserves real text over chip URL
  const res1 = (await vm.runInContext(
    `handleRpcMethod("fast_generate", { prompt: "Temp check", temporary: true });`,
    context,
  )) as { text: string };
  expect(res1.text).toBe("Initial real body text");
  const parsedHdr = JSON.parse(capturedModelHeaders[0]);
  expect(parsedHdr[7]).toBe(1);

  // 2) Remy kickoff preamble polls hNvQHb and returns full completed report
  const res2 = (await vm.runInContext(
    `handleRpcMethod("fast_generate", { prompt: "Audit", temporary: false, timeoutMs: 30000 });`,
    context,
  )) as { text: string };
  expect(hnvqhbCalls).toBeGreaterThanOrEqual(1);
  expect(res2.text).toContain("完整审计报告");
});

it("v2.10: parses real nQd oneof task statuses/timestamps, defaults weekly daysOfWeek, binds modelId, and updates tasks via HRoTod", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const noListener = { addListener: () => {} };
  const rpcCalls: Array<{ rpc: string; payload: unknown }> = [];

  const fetchMock = vi.fn(async (url: string, init?: { body?: string }) => {
    if (url === "https://gemini.google.com/app") {
      return {
        ok: true,
        status: 200,
        type: "basic",
        url,
        text: async () => `{"SNlM0e":"xsrf_v210_token_ok","cfb2h":"boq_gemini-web-uiserver_20261118.04_p0"}`,
      };
    }
    const body = String(init?.body || "");
    const fReqRaw = new URLSearchParams(body).get("f.req") || "[]";
    const parsedReq = JSON.parse(fReqRaw);
    const rpc = parsedReq?.[0]?.[0]?.[0] || "";
    const payload = parsedReq?.[0]?.[0]?.[1] ? JSON.parse(parsedReq[0][0][1]) : null;
    rpcCalls.push({ rpc, payload });

    if (rpc === "XPSWpd") {
      const listBody = [
        [
          [
            "task_live_active",
            [["Daily digest", null, "Digest", 1], null, [[[[9, 0, 0]], [1, 3, 5], null, 10, [1, 5], null, null, ["Asia/Shanghai"]]], ["c_conv_1", "en", null, null, null, null, null, null, "95a4c0abcba24364"]],
            [null, [], null, null, null, [1796400000, 0], [1796300000, 0]],
          ],
          [
            "task_live_paused",
            [["Weekly scan", null, "Scan", 1], null, [[[[10, 30, 0]], [2], null, null, [1, 5], null, null, ["UTC"]]], [null, "en"]],
            [null, null, null, null, [1], null, [1796300000, 0]],
          ],
        ],
        [10],
      ];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", "XPSWpd", JSON.stringify(listBody), null, null, null, "generic"]])}\n`,
      };
    }
    if (rpc === "Jba3ib") {
      const createdBody = [
        null,
        [
          "task_weekly_1",
          [["Check releases", null, "Weekly Releases", 1], null, [[[[8, 15, 0]], [4], null, 5, [1, 5], null, null, ["UTC"]]], [null, "en", null, null, null, null, null, null, "95a4c0abcba24364"]],
          [[], null, null, null, null, [1796400000, 0], [1796300000, 0]],
        ],
      ];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", "Jba3ib", JSON.stringify(createdBody), null, null, null, "generic"]])}\n`,
      };
    }
    if (rpc === "ttdQDb") {
      const confirmBody = [
        [
          "task_weekly_1",
          [["Check releases", null, "Weekly Releases", 1], null, [[[[8, 15, 0]], [4], null, 5, [1, 5], null, null, ["UTC"]]], [null, "en", null, null, null, null, null, null, "95a4c0abcba24364"]],
          [null, [], null, null, null, [1796400000, 0], [1796300000, 0]],
        ],
      ];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", "ttdQDb", JSON.stringify(confirmBody), null, null, null, "generic"]])}\n`,
      };
    }
    if (rpc === "kwDCne") {
      const getBody = [
        [
          "task_weekly_1",
          [["Check releases", null, "Weekly Releases", 1], null, [[[[8, 15, 0]], [4], null, 5, [1, 5], null, null, ["UTC"]]], [null, "en"]],
          [null, [], null, null, null, [1796400000, 0], [1796300000, 0]],
        ],
      ];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", "kwDCne", JSON.stringify(getBody), null, null, null, "generic"]])}\n`,
      };
    }
    if (rpc === "HRoTod") {
      const updatedBody = [
        null,
        [
          "task_weekly_1",
          [["Check releases v2", null, "Weekly Releases v2", null], null, [[[[10, 45, 0]], [4], null, 5, [1, 5], null, null, ["UTC"]]], [null, "en"]],
          [null, [], null, null, null, [1796403600, 0], [1796300000, 0]],
        ],
      ];
      return {
        ok: true,
        status: 200,
        type: "basic",
        text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", "HRoTod", JSON.stringify(updatedBody), null, null, null, "generic"]])}\n`,
      };
    }
    return { ok: false, status: 404, type: "basic", text: async () => "" };
  });

  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    TextDecoder,
    TextEncoder,
    Intl,
    crypto: { randomUUID: () => "99999999-aaaa-bbbb-cccc-dddddddddddd" },
    setTimeout,
    clearTimeout,
    fetch: fetchMock,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => ({ token: "placeholder".repeat(4), enabled: false, accountTier: "ultra" }), set: async () => {} },
        session: { get: async () => ({}), set: async () => {} },
      },
      tabs: { onRemoved: noListener, onUpdated: noListener, create: vi.fn() },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });

  vm.runInContext(source, context);

  // 1) List parses real oneof nQd states (active & paused), timestamps, modelId, and maxRunningTasks
  const listed = (await vm.runInContext(`handleRpcMethod("fast_list_tasks", {});`, context)) as {
    tasks: Array<{ id: string; status: string; modelId?: string; createdAt?: string; nextRunAt?: string; schedule?: { repeatCount?: number } }>;
    maxRunningTasks?: number;
  };
  expect(listed.maxRunningTasks).toBe(10);
  expect(listed.tasks[0]).toMatchObject({
    id: "task_live_active",
    status: "active",
    modelId: "95a4c0abcba24364",
    schedule: { repeatCount: 10 },
  });
  expect(listed.tasks[0].createdAt).toBeTruthy();
  expect(listed.tasks[0].nextRunAt).toBeTruthy();
  expect(listed.tasks[1]).toMatchObject({ id: "task_live_paused", status: "paused" });

  // 2) Create binds model alias 'Carbon' -> hex modelId (when accountTier='ultra'), auto-fills daysOfWeek for weekly unit, and auto-confirms via ttdQDb
  const created = (await vm.runInContext(
    `handleRpcMethod("fast_manage_task", { action: "create", prompt: "Check releases", title: "Weekly Releases", hour: 8, minute: 15, unit: "week", repeatCount: 5, model: "Carbon", timeZone: "UTC" });`,
    context,
  )) as { ok: boolean; task?: { id: string; status: string } };
  expect(created.ok).toBe(true);
  expect(created.task?.id).toBe("task_weekly_1");
  expect(created.task?.status).toBe("active");
  expect(rpcCalls.some((c) => c.rpc === "ttdQDb")).toBe(true);
  const createPayload = rpcCalls.find((c) => c.rpc === "Jba3ib")?.payload as unknown[][];
  expect((createPayload[0][2] as unknown[][])[0][1]).toHaveLength(1); // auto-filled weekday
  expect((createPayload[0][2] as unknown[][])[0][3]).toBe(5); // repeatCount
  expect((createPayload[0][3] as unknown[])[8]).toBe("95a4c0abcba24364"); // Carbon modelId

  // 3) Update sends HRoTod with merged fields and real scheduled_task.* FieldMask paths
  const updated = (await vm.runInContext(
    `handleRpcMethod("fast_manage_task", { action: "update", taskId: "task_weekly_1", prompt: "Check releases v2", title: "Weekly Releases v2", hour: 10, minute: 45 });`,
    context,
  )) as { ok: boolean; task?: { title: string; schedule?: { times?: string[] } } };
  expect(updated.ok).toBe(true);
  expect(updated.task?.title).toBe("Weekly Releases v2");
  expect(updated.task?.schedule?.times).toEqual(["10:45"]);
  const updatePayload = rpcCalls.find((c) => c.rpc === "HRoTod")?.payload as unknown[];
  expect(updatePayload[0]).toBe("task_weekly_1");
  expect(updatePayload[2]).toEqual([["scheduled_task.title", "scheduled_task.query", "schedules"]]);
});

it("preserves partial streamed text on timeout, trims inline preview when saveToFile is set, and balances authUserPool", async () => {
  const dir = await mkdtemp(path.join("test", ".gemini-opt-"));
  const store = new SessionStore(path.join(dir, "sessions.json"));
  const savePath = path.join(dir, "report.md");
  const seenAuthUsers: Array<string | undefined> = [];
  const longText = "A".repeat(4_000);

  let callNum = 0;
  const manager = new JobManager(
    {
      connectionMode: "extension",
      config: {
        appUrl: "https://gemini.google.com/app",
        quiescenceMs: 100,
        authUserPool: ["0", "1"],
      },
      fastGenerate: vi.fn(async (params: { authUser?: string; prompt: string }) => {
        seenAuthUsers.push(params.authUser);
        callNum += 1;
        if (params.prompt === "quota-hit") {
          throw new Error("QUOTA_LIMITED: HTTP 429");
        }
        if (params.prompt === "partial-timeout") {
          return {
            text: longText,
            requestedModel: "Carbon",
            reportedModel: "4 Carbon",
            conversationId: null,
            remoteConversationId: "cid_partial_1",
            authUser: params.authUser ?? "0",
            temporaryActive: true,
            partial: true,
            partialTimeoutReason: "FAST_TIMEOUT: StreamGenerate exceeded timeoutMs (420000ms).",
            url: "https://gemini.google.com/app",
          };
        }
        return {
          text: longText,
          requestedModel: "Carbon",
          reportedModel: "4 Carbon",
          conversationId: null,
          remoteConversationId: `cid_${callNum}`,
          authUser: params.authUser ?? "0",
          temporaryActive: true,
          url: "https://gemini.google.com/app",
        };
      }),
      deleteConversations: vi.fn(async (ids: string[]) => ({ deleted: ids, failed: [] })),
    } as unknown as GeminiDriver,
    store,
  );

  try {
    // 1. Partial timeout preserves text, saves full report to disk, and trims inline preview to 2500 chars
    const partialRes = await manager.submitAsk({
      prompt: "partial-timeout",
      saveToFile: savePath,
      overwriteSaveFile: true,
      wait: true,
    });
    expect(partialRes.ok).toBe(true);
    expect(partialRes.job?.status).toBe("timed_out");
    expect(partialRes.job?.response?.partial).toBe(true);
    expect(partialRes.job?.response?.timedOut).toBe(true);
    expect(partialRes.job?.response?.truncated).toBe(true);
    expect(partialRes.job?.response?.markdown.length).toBeLessThan(2_700);
    const savedOnDisk = await readFile(savePath, "utf8");
    expect(savedOnDisk).toContain(longText);

    // 2. Second one-shot balances across pool slots 0 and 1
    await manager.submitAsk({ prompt: "second-oneshot", wait: true });
    expect(new Set(seenAuthUsers.slice(0, 2))).toEqual(new Set(["0", "1"]));

    // 3. Quota limit on next slot triggers cooldown and routes BOTH following requests to healthy slot
    const hitSlotIndex = seenAuthUsers.length;
    await manager.submitAsk({ prompt: "quota-hit", wait: true }).catch(() => {});
    const failedSlot = seenAuthUsers[hitSlotIndex];
    await manager.submitAsk({ prompt: "after-quota-1", wait: true });
    await manager.submitAsk({ prompt: "after-quota-2", wait: true });
    expect(seenAuthUsers[seenAuthUsers.length - 2]).not.toBe(failedSlot);
    expect(seenAuthUsers[seenAuthUsers.length - 1]).not.toBe(failedSlot);
  } finally {
    manager.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

it("v2.12: manages custom ManagedSkills zero-tab via Scotty agent_skills ZIP + cCSu7/SMuXte/pdelZc/SL49ud and blocks predefined Gems", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const noListener = { addListener() {} };
  const rpcCalls: Array<{ rpc: string; payload: unknown }> = [];
  const uploadedZips: Array<{ headers: Record<string, string>; bytes: Uint8Array; text: string }> = [];
  const skillStore = new Map<
    string,
    { id: string; name: string; description: string; prompt: string; enabled: boolean; blobId: string; skillMd: string }
  >();
  let pendingUploadBlobId = "";
  let pendingSkillMd = "";
  let blobCounter = 0;

  const fetchMock = vi.fn(
    async (
      url: string,
      init?: {
        headers?: Record<string, string>;
        body?: URLSearchParams | string | Uint8Array;
      },
    ) => {
      if (url.endsWith("/app")) {
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () =>
            '"SNlM0e":"xsrf_gem_1" "cfb2h":"boq_gemini-web-uiserver_20261118.04_p0" "KnDnFf":"feeds/test-skills-push" "Ylro7b":"TestPctx"',
        };
      }
      if (url === "https://content-push.googleapis.com/upload/") {
        const hdrs = init?.headers || {};
        expect(hdrs["X-Tenant-Id"]).toBe("agent_skills");
        expect(hdrs["Push-ID"]).toBe("feeds/test-skills-push");
        expect(hdrs["X-Client-Pctx"]).toBe("TestPctx");
        expect(hdrs["X-Goog-Upload-Protocol"]).toBe("resumable");
        expect(hdrs["X-Goog-Upload-Command"]).toBe("start");
        blobCounter += 1;
        pendingUploadBlobId = `/contrib_service/skill_blob_${blobCounter}`;
        return {
          ok: true,
          status: 200,
          type: "basic",
          headers: new Headers({ "x-goog-upload-url": `https://content-push.googleapis.com/upload/session/${blobCounter}` }),
          text: async () => "",
        };
      }
      if (url.startsWith("https://content-push.googleapis.com/upload/session/")) {
        const rawBody = init?.body;
        const bytes = ArrayBuffer.isView(rawBody)
          ? new Uint8Array(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength)
          : new Uint8Array();
        // Verify PKZIP local file header magic bytes PK\x03\x04
        expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
        const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
        expect(text).toContain("SKILL.md");
        const fmIdx = text.indexOf("---\nname:");
        expect(fmIdx).toBeGreaterThan(0);
        const cdIdx = text.indexOf("PK\u0001\u0002", fmIdx);
        pendingSkillMd = text.slice(fmIdx, cdIdx > fmIdx ? cdIdx : undefined).trim();
        uploadedZips.push({ headers: init?.headers || {}, bytes, text });
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () => pendingUploadBlobId,
        };
      }
      const bodyText = init?.body ? String(init.body) : "";
      const fReq = new URLSearchParams(bodyText).get("f.req") || "[]";
      const outer = JSON.parse(fReq) as Array<Array<[string, string, null, string]>>;
      const entries = outer[0] || [];
      for (const [rpc, payloadStr] of entries) {
        rpcCalls.push({ rpc, payload: JSON.parse(payloadStr) });
      }
      if (url.includes("rpcids=CNgdBe")) {
        const sysBody = [null, null, [["coding-partner", ["Coding partner", "System coding helper"], null]]];
        const customBody = [null, null, []];
        const skillsBody = [
          Array.from(skillStore.values()).map((s) => [
            s.id,
            s.name,
            s.description,
            s.prompt,
            s.enabled ? 1 : 0,
            s.blobId,
            null,
            s.skillMd,
            null,
            null,
            0,
            null,
            null,
            "ver_1",
          ]),
        ];
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () =>
            `)]}'\n100\n${JSON.stringify([
              ["wrb.fr", "CNgdBe", JSON.stringify(sysBody), null, null, null, "system"],
              ["wrb.fr", "CNgdBe", JSON.stringify(customBody), null, null, null, "custom"],
              ["wrb.fr", "cCSu7", JSON.stringify(skillsBody), null, null, null, "skills"],
            ])}\n`,
        };
      }
      if (url.includes("rpcids=SMuXte")) {
        const [blobId, skillId, mode, enabledInt] = JSON.parse(entries[0][1]) as [
          string,
          string | null,
          number,
          number,
        ];
        const nameMatch = /^name:\s*(.+)$/m.exec(pendingSkillMd);
        const descMatch = /^description:\s*(.+)$/m.exec(pendingSkillMd);
        const promptBody = pendingSkillMd.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
        const parsedName = nameMatch?.[1]?.trim() || "unnamed";
        const parsedDesc = descMatch?.[1] ? JSON.parse(descMatch[1]) : "";
        const id = mode === 3 || !skillId ? `skill_custom_${skillStore.size + 1}` : skillId;
        const record = {
          id,
          name: parsedName,
          description: parsedDesc,
          prompt: promptBody,
          enabled: Boolean(enabledInt),
          blobId,
          skillMd: pendingSkillMd,
        };
        skillStore.set(id, record);
        const rawIu = [
          record.id,
          record.name,
          record.description,
          record.prompt,
          record.enabled ? 1 : 0,
          record.blobId,
          null,
          record.skillMd,
          null,
          null,
          0,
          null,
          null,
          "ver_1",
        ];
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () =>
            `)]}'\n100\n${JSON.stringify([["wrb.fr", "SMuXte", JSON.stringify([id, rawIu]), null, null, null, "generic"]])}\n`,
        };
      }
      if (url.includes("rpcids=pdelZc")) {
        const [id, enabledInt] = JSON.parse(entries[0][1]) as [string, number];
        const existing = skillStore.get(id);
        if (existing) existing.enabled = Boolean(enabledInt);
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () =>
            `)]}'\n100\n${JSON.stringify([["wrb.fr", "pdelZc", JSON.stringify([null]), null, null, null, "generic"]])}\n`,
        };
      }
      if (url.includes("rpcids=SL49ud")) {
        const [id] = JSON.parse(entries[0][1]) as [string];
        skillStore.delete(id);
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () =>
            `)]}'\n100\n${JSON.stringify([["wrb.fr", "SL49ud", "[]", null, null, null, "generic"]])}\n`,
        };
      }
      return { ok: false, status: 404, type: "basic", text: async () => "" };
    },
  );

  const context = vm.createContext({
    URL,
    URLSearchParams,
    Headers,
    AbortController,
    TextDecoder,
    TextEncoder,
    Intl,
    crypto: { randomUUID: () => "11111111-2222-3333-4444-555555555555" },
    setTimeout,
    clearTimeout,
    fetch: fetchMock,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => ({ token: "placeholder".repeat(4), enabled: false }), set: async () => {} },
        session: { get: async () => ({}), set: async () => {} },
      },
      tabs: { onRemoved: noListener, onUpdated: noListener, create: vi.fn() },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });
  vm.runInContext(source, context);

  // 1) Upsert creates ManagedSkill when missing (defaults to enabled=false)
  const created = (await vm.runInContext(
    `handleRpcMethod("fast_manage_gem", { action: "upsert", slug: "agy-code-auditor", description: "Code auditor", prompt: "Audit P0/P1/P2.", enabled: false });`,
    context,
  )) as { ok: boolean; action: string; gem?: { id: string; name: string; predefined: boolean; kind?: string; enabled?: boolean } };
  expect(created.ok).toBe(true);
  expect(created.action).toBe("created");
  expect(created.gem?.id).toBe("skill_custom_1");
  expect(created.gem?.name).toBe("agy-code-auditor");
  expect(created.gem?.kind).toBe("skill");
  expect(created.gem?.predefined).toBe(false);
  expect(created.gem?.enabled).toBe(false);
  expect(uploadedZips).toHaveLength(1);
  expect(uploadedZips[0]?.text).toContain("---\nname: agy-code-auditor");
  const createCall = rpcCalls.find((c) => c.rpc === "SMuXte")?.payload as [string, null, number, number];
  expect(createCall).toEqual(["/contrib_service/skill_blob_1", null, 3, 0]);

  // 2) Upsert with identical payload returns unchanged without uploading or calling SMuXte again
  const unchanged = (await vm.runInContext(
    `handleRpcMethod("fast_manage_gem", { action: "upsert", slug: "agy-code-auditor", description: "Code auditor", prompt: "Audit P0/P1/P2.", enabled: false });`,
    context,
  )) as { ok: boolean; action: string };
  expect(unchanged.action).toBe("unchanged");
  expect(uploadedZips).toHaveLength(1);
  expect(rpcCalls.filter((c) => c.rpc === "SMuXte")).toHaveLength(1);

  // 3) Enable & disable toggle via pdelZc without re-uploading ZIP
  const enabledRes = (await vm.runInContext(
    `handleRpcMethod("fast_manage_gem", { action: "enable", slug: "agy-code-auditor" });`,
    context,
  )) as { ok: boolean; action: string; gem?: { enabled?: boolean } };
  expect(enabledRes.action).toBe("enabled");
  expect(enabledRes.gem?.enabled).toBe(true);
  const disabledRes = (await vm.runInContext(
    `handleRpcMethod("fast_manage_gem", { action: "disable", slug: "agy-code-auditor" });`,
    context,
  )) as { ok: boolean; action: string; gem?: { enabled?: boolean } };
  expect(disabledRes.action).toBe("disabled");
  expect(disabledRes.gem?.enabled).toBe(false);
  expect(rpcCalls.filter((c) => c.rpc === "pdelZc").map((c) => c.payload)).toEqual([
    ["skill_custom_1", 1],
    ["skill_custom_1", 0],
  ]);

  // 4) Partial update merges existing description and sends SMuXte mode=2
  const updated = (await vm.runInContext(
    `handleRpcMethod("fast_manage_gem", { action: "update", gemId: "agy-code-auditor", prompt: "Audit P0/P1/P2 v2." });`,
    context,
  )) as { ok: boolean; action: string; gem?: { id: string; description?: string; prompt?: string } };
  expect(updated.action).toBe("updated");
  expect(updated.gem?.description).toBe("Code auditor");
  expect(updated.gem?.prompt).toBe("Audit P0/P1/P2 v2.");
  const updateCall = rpcCalls.filter((c) => c.rpc === "SMuXte")[1]?.payload as [string, string, number, number];
  expect(updateCall).toEqual(["/contrib_service/skill_blob_2", "skill_custom_1", 2, 0]);

  // 5) Predefined system Gem is strictly read-only for update, enable, & delete
  await expect(
    vm.runInContext(
      `handleRpcMethod("fast_manage_gem", { action: "update", gemId: "coding-partner", prompt: "hack" });`,
      context,
    ),
  ).rejects.toThrow(/GEM_PREDEFINED_READONLY/);
  await expect(
    vm.runInContext(
      `handleRpcMethod("fast_manage_gem", { action: "enable", gemId: "coding-partner" });`,
      context,
    ),
  ).rejects.toThrow(/GEM_PREDEFINED_READONLY/);
  await expect(
    vm.runInContext(
      `handleRpcMethod("fast_manage_gem", { action: "delete", gemId: "coding-partner" });`,
      context,
    ),
  ).rejects.toThrow(/GEM_PREDEFINED_READONLY/);

  // 6) Delete ManagedSkill calls SL49ud
  const deleted = (await vm.runInContext(
    `handleRpcMethod("fast_manage_gem", { action: "delete", gemId: "skill_custom_1" });`,
    context,
  )) as { ok: boolean; action: string; deletedGemId: string };
  expect(deleted.action).toBe("deleted");
  expect(deleted.deletedGemId).toBe("skill_custom_1");
  expect(rpcCalls.find((c) => c.rpc === "SL49ud")?.payload).toEqual(["skill_custom_1"]);
});

it("v2.12: retries transient cold-start Failed to fetch once in get_usage and succeeds", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const noListener = { addListener() {} };
  let attempts = 0;
  const fetchMock = vi.fn(async () => {
    attempts += 1;
    if (attempts === 1) {
      throw new TypeError("Failed to fetch");
    }
    return {
      ok: true,
      status: 200,
      type: "basic",
      text: async () =>
        JSON.stringify([
          {
            data: {
              viewer: {
                rpcs: {
                  getUsageInfo: {
                    subscriptionTier: "TIER2",
                    pools: [{ poolType: "GXU_FIVE_HOURLY", percentageUsed: 0.04 }],
                  },
                },
              },
            },
          },
        ]),
    };
  });

  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    setTimeout,
    clearTimeout,
    fetch: fetchMock,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => ({ token: "placeholder".repeat(4), enabled: false }), set: async () => {} },
        session: { get: async () => ({}), set: async () => {} },
      },
      tabs: { onRemoved: noListener, onUpdated: noListener, create: vi.fn() },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });
  vm.runInContext(source, context);

  const usage = (await vm.runInContext(`handleRpcMethod("get_usage", {});`, context)) as {
    ok: boolean;
    subscriptionTier?: string;
    windows: Array<{ percentUsed: number }>;
  };
  expect(attempts).toBe(2);
  expect(usage.ok).toBe(true);
  expect(usage.subscriptionTier).toBe("TIER2");
  expect(usage.windows[0]?.percentUsed).toBe(4);
});

it("v2.12: resolves ManagedSkill to skillSpec, predefined Gem to gemId, and routes legacy deep_research to zero-tab fast_rpc", async () => {
  const dir = await mkdtemp(path.join("test", ".gemini-v212-"));
  const store = new SessionStore(path.join(dir, "sessions.json"));
  const receivedCalls: Array<{
    feature?: string;
    gemId?: string;
    skillSpec?: { id: string; name: string; prompt: string; enabled?: boolean };
    timeoutMs?: number;
  }> = [];

  const listGems = vi.fn(async () => ({
    gems: [
      {
        id: "skill_abc_123",
        name: "agy-code-auditor",
        description: "Heterogeneous Code Auditor",
        prompt: "Audit P0/P1/P2.",
        predefined: false,
        kind: "skill" as const,
        enabled: false,
      },
      {
        id: "coding-partner",
        name: "Coding partner",
        predefined: true,
        kind: "gem" as const,
      },
    ],
  }));
  const fastGenerate = vi.fn(
    async (params: {
      feature?: string;
      gemId?: string;
      skillSpec?: { id: string; name: string; prompt: string; enabled?: boolean };
      timeoutMs?: number;
    }) => {
      receivedCalls.push({
        feature: params.feature,
        gemId: params.gemId,
        skillSpec: params.skillSpec,
        timeoutMs: params.timeoutMs,
      });
      return {
        text: "Audited result",
        sources: [{ title: "Example", url: "https://example.com", domain: "example.com" }],
        requestedModel: "Carbon",
        reportedModel: "4 Carbon",
        conversationId: null,
        remoteConversationId: "cid_v212_1",
        temporaryActive: true,
        url: "https://gemini.google.com/app",
      };
    },
  );
  const manager = new JobManager(
    {
      connectionMode: "extension",
      config: { appUrl: "https://gemini.google.com/app", quiescenceMs: 100 },
      listGems,
      fastGenerate,
      deleteConversations: vi.fn(async (ids: string[]) => ({ deleted: ids, failed: [] })),
    } as unknown as GeminiDriver,
    store,
  );

  try {
    // 1) ManagedSkill slug resolves to skillSpec (not legacy gemId)
    const res1 = await manager.submitAsk({
      prompt: "Check code",
      gemId: "agy-code-auditor",
      wait: true,
    });
    expect(res1.ok).toBe(true);
    expect(receivedCalls[0]?.gemId).toBeUndefined();
    expect(receivedCalls[0]?.skillSpec).toMatchObject({
      id: "skill_abc_123",
      name: "agy-code-auditor",
      prompt: "Audit P0/P1/P2.",
      enabled: false,
    });

    // 2) Predefined Gem resolves from cache without calling listGems again
    const res2 = await manager.submitAsk({
      prompt: "Help code",
      gemId: "Coding partner",
      wait: true,
    });
    expect(res2.ok).toBe(true);
    expect(receivedCalls[1]?.gemId).toBe("coding-partner");
    expect(receivedCalls[1]?.skillSpec).toBeUndefined();
    expect(listGems).toHaveBeenCalledTimes(1);

    // 3) Legacy deep_research routes transparently to zero-tab fastGenerate(default) with includeSources enabled
    const res3 = await manager.submitAsk({
      prompt: "Research topic",
      feature: "deep_research",
      wait: true,
    });
    expect(res3.ok).toBe(true);
    expect(res3.job?.transport).toBe("fast_rpc");
    expect(receivedCalls[2]?.feature).toBeUndefined();
    expect(res3.job?.response?.sources?.length).toBe(1);
  } finally {
    manager.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

it("v2.12: retries upsert automatically on transient cCSu7 eventual-consistency 1158 error", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const noListener = { addListener() {} };
  let listCalls = 0;
  let createCalls = 0;
  const fetchMock = vi.fn(async (rawUrl: string, init?: { body?: unknown }) => {
    const url = String(rawUrl);
    if (url === "https://gemini.google.com/app") {
      return {
        ok: true,
        status: 200,
        type: "basic",
        url,
        text: async () =>
          '"SNlM0e":"AJvZ_test_xsrf_1158:1700000000" "cfb2h":"boq_gemini-web-uiserver_20261206.01_p0" "KnDnFf":"feeds/test-push"',
      };
    }
    if (url === "https://content-push.googleapis.com/upload/") {
      return {
        ok: true,
        status: 200,
        type: "basic",
        headers: { get: (k: string) => (k.toLowerCase() === "x-goog-upload-url" ? "https://content-push.googleapis.com/upload/session/retry1" : null) },
        text: async () => "",
      };
    }
    if (url.startsWith("https://content-push.googleapis.com/upload/session/")) {
      return { ok: true, status: 200, type: "basic", text: async () => "/contrib_service/blob_1158" };
    }
    if (url.includes("/_/BardChatUi/data/batchexecute")) {
      const parsedUrl = new URL(url);
      const rpcids = parsedUrl.searchParams.get("rpcids") || "";
      if (rpcids.includes("CNgdBe")) {
        listCalls += 1;
        const skillRows =
          listCalls === 1
            ? []
            : [
                [
                  "skill_eventual_1",
                  "agy-continuity-checker",
                  "Canon checker",
                  "Check canon.",
                  0,
                  null,
                  null,
                  "---\nname: agy-continuity-checker\ndescription: \"Canon checker\"\n---\nCheck canon.\n",
                ],
              ];
        const frames = [
          ["wrb.fr", "CNgdBe", JSON.stringify([null, null, []]), null, null, null, "system"],
          ["wrb.fr", "CNgdBe", JSON.stringify([null, null, []]), null, null, null, "custom"],
          ["wrb.fr", "cCSu7", JSON.stringify([skillRows]), null, null, null, "skills"],
        ];
        return { ok: true, status: 200, type: "basic", text: async () => `)]}'\n100\n${JSON.stringify(frames)}\n` };
      }
      if (rpcids === "SMuXte") {
        createCalls += 1;
        const errFrame = [
          [
            "wrb.fr",
            "SMuXte",
            null,
            null,
            null,
            [6, null, [[["type.googleapis.com/assistant.boq.bard.application.BardErrorInfo", [1158, null, "You already have a skill with this name. (1158)"]]]]],
            "generic",
          ],
        ];
        return { ok: true, status: 200, type: "basic", text: async () => `)]}'\n100\n${JSON.stringify(errFrame)}\n` };
      }
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  });

  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    DataView,
    ArrayBuffer,
    setTimeout: (fn: () => void) => setTimeout(fn, 5),
    clearTimeout,
    fetch: fetchMock,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => ({ token: "placeholder".repeat(4), enabled: false }), set: async () => {} },
        session: { get: async () => ({}), set: async () => {} },
      },
      tabs: { onRemoved: noListener, onUpdated: noListener, create: vi.fn() },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });
  vm.runInContext(source, context);

  const res = (await vm.runInContext(
    `handleRpcMethod("fast_manage_gem", { action: "upsert", slug: "agy-continuity-checker", description: "Canon checker", prompt: "Check canon.", enabled: false });`,
    context,
  )) as { ok: boolean; action: string; gem?: { id: string } };
  expect(res.ok).toBe(true);
  expect(res.action).toBe("unchanged");
  expect(res.gem?.id).toBe("skill_eventual_1");
  expect(createCalls).toBe(1);
  expect(listCalls).toBe(2);
});

it("v2.12: injects sanitized <system_skill> on first turn only and does not re-inject on follow-up", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const noListener = { addListener() {} };
  const capturedPrompts: string[] = [];

  const buildStreamBody = (replyText: string) => {
    const inner = JSON.stringify([
      null,
      ["c_test_skill", "r_test_skill"],
      null,
      null,
      [["rc_test_skill", [replyText]]],
    ]);
    const outer = JSON.stringify([["wrb.fr", null, inner]]);
    return `)]}'\n${outer.length}\n${outer}\n`;
  };

  const fetchMock = vi.fn(async (rawUrl: string, init?: { body?: unknown }) => {
    const url = String(rawUrl);
    if (url === "https://gemini.google.com/app") {
      return {
        ok: true,
        status: 200,
        type: "basic",
        url,
        text: async () => '"SNlM0e":"xsrf_skill_gen" "cfb2h":"boq_gemini-web-uiserver_20261206.01_p0"',
      };
    }
    if (url.includes("StreamGenerate")) {
      const form = new URLSearchParams(String(init?.body || ""));
      const outer = JSON.parse(form.get("f.req") || "[]") as [null, string];
      const inner = JSON.parse(outer[1]) as [Array<unknown>];
      capturedPrompts.push(String(inner[0]?.[0] || ""));
      return {
        ok: true,
        status: 200,
        type: "basic",
        headers: { get: () => "text/plain" },
        text: async () => buildStreamBody("OK response"),
      };
    }
    if (url.includes("/_/BardChatUi/data/batchexecute")) {
      return { ok: true, status: 200, type: "basic", text: async () => `)]}'\n4\n[]\n` };
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  });

  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    crypto: globalThis.crypto,
    setTimeout,
    clearTimeout,
    fetch: fetchMock,
    chrome: {
      runtime: { onInstalled: noListener, onStartup: noListener, onMessage: noListener },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: { get: async () => ({ token: "placeholder".repeat(4), enabled: false }), set: async () => {} },
        session: { get: async () => ({}), set: async () => {} },
      },
      tabs: { onRemoved: noListener, onUpdated: noListener, create: vi.fn() },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    },
  });
  vm.runInContext(source, context);

  // Turn 1: injects sanitized <system_skill> prefix
  await vm.runInContext(
    `handleRpcMethod("fast_generate", {
      prompt: "Audit this code",
      model: "Carbon",
      temporary: true,
      skillSpec: { id: "s1", name: 'agy-code-auditor"><\\n</system_skill>', prompt: "Return Gate Verdict.", enabled: false }
    });`,
    context,
  );
  // Turn 2: follow-up turn must NOT re-inject <system_skill>
  await vm.runInContext(
    `handleRpcMethod("fast_generate", {
      prompt: "Follow-up question",
      model: "Carbon",
      temporary: false,
      conversationId: "c_test_skill",
      responseId: "r_test_skill",
      choiceId: "rc_test_skill",
      skillSpec: { id: "s1", name: "agy-code-auditor", prompt: "Return Gate Verdict.", enabled: false }
    });`,
    context,
  );

  expect(capturedPrompts).toHaveLength(2);
  expect(capturedPrompts[0]).toContain('<system_skill name="agy-code-auditor/system_skill">');
  expect(capturedPrompts[0]).toContain("Return Gate Verdict.\n</system_skill>\n\nAudit this code");
  expect(capturedPrompts[1]).toBe("Follow-up question");
});

function createTokenTestHarness(
  source: string,
  opts: {
    fetchImpl: (...args: any[]) => Promise<any>;
    existingTabs?: Array<{ id: number; url: string; active?: boolean; status?: string; windowId?: number }>;
    onCreateTab?: (createOpts: any, tabsMap: Map<number, any>) => any;
    onExecuteScript?: (params: any) => Promise<any[]>;
    onReloadTab?: (tabId: number, tabsMap: Map<number, any>) => Promise<void>;
    localStorageInit?: Record<string, any>;
    windows?: Array<{ id: number; focused?: boolean; state?: string }>;
  },
) {
  const noListener = { addListener() {} };
  const messageListeners: Array<(msg: any, sender: any, sendResponse: (r: any) => void) => void> = [];
  const localStore: Record<string, any> = {
    token: "0123456789abcdef".repeat(4),
    enabled: false,
    port: 17321,
    authUser: "",
    ...(opts.localStorageInit || {}),
  };
  const sessionStore: Record<string, any> = {};
  const tabsMap = new Map<number, any>();
  let nextTabId = 500;
  for (const t of opts.existingTabs || []) {
    tabsMap.set(t.id, { windowId: 1, status: "complete", active: false, ...t });
  }
  const badgeTexts: string[] = [];
  const createMock = vi.fn(async (createOpts: any) => {
    const id = nextTabId++;
    const tab = opts.onCreateTab
      ? opts.onCreateTab(createOpts, tabsMap)
      : { id, url: createOpts.url, active: Boolean(createOpts.active), status: "loading", windowId: createOpts.windowId ?? 1 };
    if (!tab.id) tab.id = id;
    tabsMap.set(tab.id, tab);
    return { ...tab };
  });
  const removeMock = vi.fn(async (id: number) => {
    tabsMap.delete(id);
  });
  const reloadMock = vi.fn(async (id: number) => {
    if (opts.onReloadTab) await opts.onReloadTab(id, tabsMap);
  });
  const executeScriptMock = vi.fn(async (params: any) => {
    if (opts.onExecuteScript) return opts.onExecuteScript(params);
    return [{ result: { fetched: null, wiz: null, fetchStatus: 401 } }];
  });

  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Blob,
    FormData,
    atob,
    btoa,
    crypto: globalThis.crypto,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    fetch: opts.fetchImpl,
    chrome: {
      runtime: {
        onInstalled: noListener,
        onStartup: noListener,
        onMessage: { addListener: (fn: any) => messageListeners.push(fn) },
        getURL: (p: string) => `chrome-extension://test-id/${p}`,
      },
      alarms: { create() {}, onAlarm: noListener },
      storage: {
        local: {
          get: async (keys: string[]) => {
            const out: Record<string, any> = {};
            for (const k of keys) if (k in localStore) out[k] = localStore[k];
            return out;
          },
          set: async (patch: Record<string, any>) => Object.assign(localStore, patch),
        },
        session: {
          get: async (keys: string[]) => {
            const out: Record<string, any> = {};
            for (const k of keys) if (k in sessionStore) out[k] = sessionStore[k];
            return out;
          },
          set: async (patch: Record<string, any>) => Object.assign(sessionStore, patch),
          remove: async (keys: string[]) => {
            for (const k of keys) delete sessionStore[k];
          },
        },
      },
      windows: {
        getAll: async () => opts.windows ?? [{ id: 1, focused: true, state: "normal" }],
      },
      tabs: {
        onRemoved: noListener,
        onUpdated: noListener,
        create: createMock,
        remove: removeMock,
        reload: reloadMock,
        get: async (id: number) => {
          const t = tabsMap.get(id);
          if (!t) throw new Error("No tab");
          return { ...t };
        },
        query: async (q: any) => {
          const all = Array.from(tabsMap.values());
          if (!q?.url) return all;
          const prefix = String(q.url).replace(/\*$/, "");
          return all.filter((t) => String(t.url || "").startsWith(prefix));
        },
      },
      scripting: { executeScript: executeScriptMock },
      action: {
        setBadgeText: async ({ text }: { text: string }) => {
          badgeTexts.push(text);
        },
        setBadgeBackgroundColor: async () => {},
      },
    },
  });
  vm.runInContext(source, context);

  const sendPopupMessage = (msg: any) =>
    new Promise<any>((resolve) => {
      messageListeners[0](msg, {}, resolve);
    });

  return {
    context,
    tabsMap,
    localStore,
    sessionStore,
    badgeTexts,
    createMock,
    removeMock,
    reloadMock,
    executeScriptMock,
    sendPopupMessage,
  };
}

it("v2.12 token auto-recovery: silent tab PassiveLogin heals expired batchexecute and StreamGenerate with progress stage", async () => {
  const source = await readFile("extension/background.js", "utf8");
  let sessionRefreshed = false;
  let batchAttempts = 0;
  let streamAttempts = 0;
  const freshXsrf = "FRESH_XSRF_SECRET_9999999999";

  const makeStreamBody = (answer: string) => {
    const inner = [null, ["c_rec", "r_rec"], null, null, [["rc_rec", [answer]]]];
    const frame = JSON.stringify([["wrb.fr", null, JSON.stringify(inner)]]);
    return `)]}'\n\n${frame.length}\n${frame}\n`;
  };

  const harness = createTokenTestHarness(source, {
    fetchImpl: async (url: string) => {
      if (url === "https://gemini.google.com/app") {
        if (!sessionRefreshed) {
          return { ok: false, status: 0, type: "opaqueredirect", text: async () => "" };
        }
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () => `"SNlM0e":"${freshXsrf}","cfb2h":"boq_gemini-web-uiserver_20261118.04_p0"`,
        };
      }
      if (url.includes("/_/BardChatUi/data/batchexecute")) {
        batchAttempts++;
        if (batchAttempts === 1) {
          return { ok: false, status: 0, type: "opaqueredirect", text: async () => "" };
        }
        const frame = JSON.stringify([["wrb.fr", "CNgdBe", JSON.stringify([[]]), null, null, null, "generic"]]);
        return { ok: true, status: 200, type: "basic", text: async () => `)]}'\n${frame.length}\n${frame}\n` };
      }
      if (url.includes("StreamGenerate")) {
        streamAttempts++;
        if (streamAttempts === 1) {
          sessionRefreshed = false;
          return {
            ok: false,
            status: 401,
            type: "basic",
            body: { cancel: async () => {} },
            text: async () => "Unauthorized",
          };
        }
        return {
          ok: true,
          status: 200,
          type: "basic",
          headers: { get: () => "text/plain" },
          text: async () => makeStreamBody("Recovered answer"),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
    onCreateTab: (createOpts, tabsMap) => {
      expect(createOpts.active).toBe(false);
      const tab = {
        id: 700 + tabsMap.size,
        url: "https://accounts.google.com/PassiveLogin?continue=https://gemini.google.com/app",
        active: false,
        status: "loading",
        windowId: 1,
      };
      setTimeout(() => {
        tab.url = "https://gemini.google.com/app";
        tab.status = "complete";
        sessionRefreshed = true;
      }, 60);
      return tab;
    },
  });

  // Seed stale cached token so batchexecute directly hits opaqueredirect
  vm.runInContext(
    `appTokenCache.set("0", { at: Date.now(), xsrf: "STALE_XSRF_TOKEN_000000", bl: "boq_gemini-web-uiserver_20261118.04_p0" });`,
    harness.context,
  );
  const gemsRes = await vm.runInContext(`handleRpcMethod("fast_list_gems", {})`, harness.context);
  expect(gemsRes.gems).toEqual([]);
  expect(batchAttempts).toBe(2);
  expect(harness.createMock).toHaveBeenCalledTimes(1);
  expect(harness.removeMock).toHaveBeenCalledTimes(1);

  // Now expire again during StreamGenerate and capture emitProgress("refreshing_token")
  const stages: string[] = [];
  (harness.context as any).__captureProgress = (p: any) => stages.push(p.stage);
  const genRes = await vm.runInContext(
    `fastGenerate({ prompt: "hi", model: "Neon", temporary: false }, __captureProgress)`,
    harness.context,
  );
  expect(genRes.text).toBe("Recovered answer");
  expect(streamAttempts).toBe(2);
  expect(stages).toContain("refreshing_token");
  expect(harness.createMock).toHaveBeenCalledTimes(2);
  expect(harness.removeMock).toHaveBeenCalledTimes(2);
});

it("v2.12 token recovery: uses existing matching Gemini tab via tab_fetch without creating new tab and rejects cross-slot", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const harness = createTokenTestHarness(source, {
    existingTabs: [
      { id: 101, url: "https://gemini.google.com/u/1/app", active: true, status: "complete" },
      { id: 102, url: "https://gemini.google.com/app", active: false, status: "complete" },
    ],
    fetchImpl: async (url: string) => {
      if (url.includes("/app")) {
        return { ok: false, status: 0, type: "opaqueredirect", text: async () => "" };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
    onExecuteScript: async (params: any) => {
      expect(params.target.tabId).toBe(102); // Must pick slot 0 tab, never /u/1 tab 101
      return [
        {
          result: {
            fetched: {
              xsrf: "TAB_FETCH_XSRF_1234567890",
              bl: "boq_gemini-web-uiserver_20261118.04_p0",
              skillsPushId: "feeds/tab-skills",
              clientPctx: "pctx1",
            },
            wiz: null,
            fetchStatus: 200,
          },
        },
      ];
    },
  });

  const rec = await vm.runInContext(
    `recoverSessionTokens(0, { mode: "auto", reason: "test_tab_fetch", throwOnFailure: false })`,
    harness.context,
  );
  expect(rec.ok).toBe(true);
  expect(rec.source).toBe("tab_fetch");
  expect(harness.createMock).not.toHaveBeenCalled();

  // If only /u/1 tab exists, slot 0 must NOT read /u/1 tab
  harness.tabsMap.delete(102);
  const matchingForSlot0 = await vm.runInContext(`findMatchingGeminiTabs(0)`, harness.context);
  expect(matchingForSlot0).toHaveLength(0);
});

it("v2.12 token auto-recovery: batchexecute code 7 and get_usage opaqueredirect recover and retry", async () => {
  const source = await readFile("extension/background.js", "utf8");
  let refreshed = false;
  let batchCalls = 0;
  let usageCalls = 0;

  const harness = createTokenTestHarness(source, {
    fetchImpl: async (url: string) => {
      if (url === "https://gemini.google.com/app") {
        if (!refreshed) return { ok: false, status: 0, type: "opaqueredirect", text: async () => "" };
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () => `"SNlM0e":"CODE7_FRESH_XSRF_999999","cfb2h":"boq_gemini-web-uiserver_20261118.04_p0"`,
        };
      }
      if (url.includes("/_/BardChatUi/data/batchexecute")) {
        batchCalls++;
        if (batchCalls === 1) {
          const errFrame = JSON.stringify([["wrb.fr", "CNgdBe", null, null, null, [7], "generic"]]);
          return { ok: true, status: 200, type: "basic", text: async () => `)]}'\n${errFrame.length}\n${errFrame}\n` };
        }
        const okFrame = JSON.stringify([["wrb.fr", "CNgdBe", JSON.stringify([[]]), null, null, null, "generic"]]);
        return { ok: true, status: 200, type: "basic", text: async () => `)]}'\n${okFrame.length}\n${okFrame}\n` };
      }
      if (url.includes("GEMINI_WEB_GRAPHQL")) {
        usageCalls++;
        if (usageCalls === 1) {
          refreshed = false;
          return { ok: false, status: 0, type: "opaqueredirect", text: async () => "" };
        }
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () =>
            JSON.stringify([
              {
                data: {
                  viewer: {
                    rpcs: {
                      getUsageInfo: {
                        subscriptionTier: "TIER2",
                        pools: [{ poolType: "GXU_FIVE_HOURLY", percentageUsed: 0.04 }],
                      },
                    },
                  },
                },
              },
            ]),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
    onCreateTab: (_opts, tabsMap) => {
      const tab = { id: 800 + tabsMap.size, url: "https://gemini.google.com/app", active: false, status: "complete", windowId: 1 };
      refreshed = true;
      return tab;
    },
  });

  vm.runInContext(
    `appTokenCache.set("0", { at: Date.now(), xsrf: "OLD_XSRF_FOR_CODE7_111111", bl: "boq_gemini-web-uiserver_20261118.04_p0" });`,
    harness.context,
  );
  const res = await vm.runInContext(`batchExecute(0, [{ rpcid: "CNgdBe", payload: "[]" }])`, harness.context);
  expect(res).toHaveLength(1);
  expect(batchCalls).toBe(2);

  const usage = await vm.runInContext(`fetchGeminiUsage({ forceRefresh: true })`, harness.context);
  expect(usage.ok).toBe(true);
  expect(usageCalls).toBe(2);
});

it("v2.12 token auto-recovery: uploadFastAttachment and uploadSkillZipToScotty recover on 401/403", async () => {
  const source = await readFile("extension/background.js", "utf8");
  let attCalls = 0;
  let skillStartCalls = 0;
  let refreshed = false;

  const harness = createTokenTestHarness(source, {
    fetchImpl: async (url: string, init: any) => {
      if (url === "https://gemini.google.com/app") {
        if (!refreshed) return { ok: false, status: 401, type: "basic", text: async () => "" };
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () => `"SNlM0e":"UPLOAD_FRESH_XSRF_777777","cfb2h":"boq_gemini-web-uiserver_20261118.04_p0","KnDnFf":"feeds/skills"`,
        };
      }
      if (url === "https://content-push.googleapis.com/upload/") {
        const isSkill = init?.headers?.["X-Tenant-Id"] === "agent_skills";
        if (!isSkill) {
          attCalls++;
          if (attCalls === 1) return { ok: false, status: 401, type: "basic", text: async () => "" };
          return { ok: true, status: 200, type: "basic", text: async () => "/contrib_service/att_123" };
        }
        skillStartCalls++;
        if (skillStartCalls === 1) return { ok: false, status: 403, type: "basic", text: async () => "" };
        return {
          ok: true,
          status: 200,
          type: "basic",
          headers: { get: (k: string) => (k.toLowerCase() === "x-goog-upload-url" ? "https://content-push.googleapis.com/fin" : null) },
          text: async () => "",
        };
      }
      if (url === "https://content-push.googleapis.com/fin") {
        return { ok: true, status: 200, type: "basic", text: async () => "blob_skill_ok" };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
    onCreateTab: (_opts, tabsMap) => {
      refreshed = true;
      return { id: 850 + tabsMap.size, url: "https://gemini.google.com/app", active: false, status: "complete", windowId: 1 };
    },
  });

  const att = await vm.runInContext(
    `uploadFastAttachment(0, { name: "a.txt", mimeType: "text/plain", base64: btoa("hello") }, 10000)`,
    harness.context,
  );
  expect(att.uploadPath).toBe("/contrib_service/att_123");
  expect(attCalls).toBe(2);

  refreshed = false;
  const blobId = await vm.runInContext(
    `uploadSkillZipToScotty(0, "test-skill", new Uint8Array([80, 75, 3, 4]))`,
    harness.context,
  );
  expect(blobId).toBe("blob_skill_ok");
  expect(skillStartCalls).toBe(2);
});

it("v2.12 token recovery: coalesces concurrent recoveries, cools down after ServiceLogin, and manual refresh bypasses cooldown", async () => {
  const source = await readFile("extension/background.js", "utf8");
  let allowSuccess = false;
  const harness = createTokenTestHarness(source, {
    fetchImpl: async (url: string) => {
      if (url === "https://gemini.google.com/app") {
        if (!allowSuccess) return { ok: false, status: 0, type: "opaqueredirect", text: async () => "" };
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () => `"SNlM0e":"MANUAL_BYPASS_XSRF_888888","cfb2h":"boq_gemini-web-uiserver_20261118.04_p0"`,
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
    onCreateTab: (_opts, tabsMap) => ({
      id: 900 + tabsMap.size,
      url: "https://accounts.google.com/v3/signin/identifier",
      active: false,
      status: "complete",
      windowId: 1,
    }),
  });

  // Concurrent auto recoveries must coalesce to a single tabs.create
  const [r1, r2] = await Promise.all([
    vm.runInContext(`recoverSessionTokens(0, { mode: "auto", reason: "c1", throwOnFailure: false })`, harness.context),
    vm.runInContext(`recoverSessionTokens(0, { mode: "auto", reason: "c2", throwOnFailure: false })`, harness.context),
  ]);
  expect(r1.ok).toBe(false);
  expect(r2.ok).toBe(false);
  expect(r1.status).toBe("needs_login");
  expect(harness.createMock).toHaveBeenCalledTimes(1);
  expect(harness.badgeTexts).toContain("!");

  // Within 60s cooldown, second auto recovery must NOT open another tab
  const r3 = await vm.runInContext(
    `recoverSessionTokens(0, { mode: "auto", reason: "c3", throwOnFailure: false })`,
    harness.context,
  );
  expect(r3.ok).toBe(false);
  expect(harness.createMock).toHaveBeenCalledTimes(1);

  // Manual popup refresh bypasses cooldown and succeeds once signed in
  allowSuccess = true;
  const manualRes = await harness.sendPopupMessage({ type: "popup_refresh_token", verifyUsage: false });
  expect(manualRes.ok).toBe(true);
  expect(manualRes.tokenStatus.status).toBe("valid");
});

it("v2.12 popup messages: masks XSRF, supports switchAuthUser and reloadPreferredTab without closing user tab", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const fullXsrf0 = "SUPER_SECRET_XSRF_SLOT0_XYZ";
  const fullXsrf1 = "SUPER_SECRET_XSRF_SLOT1_ABC";

  const harness = createTokenTestHarness(source, {
    existingTabs: [
      { id: 301, url: "https://gemini.google.com/u/1/app", active: true, status: "complete" },
    ],
    fetchImpl: async (url: string) => {
      if (url === "https://gemini.google.com/u/1/app") {
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () => `"SNlM0e":"${fullXsrf1}","cfb2h":"boq_gemini-web-uiserver_20261118.04_p0"`,
        };
      }
      if (url === "https://gemini.google.com/app") {
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () => `"SNlM0e":"${fullXsrf0}","cfb2h":"boq_gemini-web-uiserver_20261118.04_p0"`,
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  // Initial popup_get_state detects active /u/1 tab mismatch with default slot 0
  const state1 = await harness.sendPopupMessage({ type: "popup_get_state" });
  expect(state1.activeTabContext.isGeminiPage).toBe(true);
  expect(state1.activeTabContext.authSlot).toBe(1);
  expect(state1.activeTabContext.slotMismatch).toBe(true);

  // Switch slot to 1 and refresh; verify response masks full XSRF
  const switchRes = await harness.sendPopupMessage({
    type: "popup_refresh_token",
    switchAuthUser: "1",
    authUser: "1",
    preferredTabId: 301,
    verifyUsage: false,
  });
  expect(switchRes.ok).toBe(true);
  expect(switchRes.authSlot).toBe(1);
  expect(harness.localStore.authUser).toBe("1");
  expect(switchRes.tokenStatus.tokenPreview).toBe("SUPER_...");
  expect(JSON.stringify(switchRes)).not.toContain(fullXsrf1);

  // RPC refresh_tokens also masks full XSRF
  const rpcRes = await vm.runInContext(
    `handleRpcMethod("refresh_tokens", { authUser: "1", verifyUsage: false })`,
    harness.context,
  );
  expect(rpcRes.ok).toBe(true);
  expect(JSON.stringify(rpcRes)).not.toContain(fullXsrf1);

  // reloadPreferredTab reloads user tab 301 and NEVER closes it
  const reloadRes = await harness.sendPopupMessage({
    type: "popup_refresh_token",
    authUser: "1",
    preferredTabId: 301,
    reloadPreferredTab: true,
    verifyUsage: false,
  });
  expect(reloadRes.ok).toBe(true);
  expect(reloadRes.source).toBe("page_reload");
  expect(harness.reloadMock).toHaveBeenCalledWith(301);
  expect(harness.removeMock).not.toHaveBeenCalledWith(301);
});

it("v2.12 WS 4003 & orphan sweep: reloads changed local-config.json and protects activeAuthRefreshTabIds", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const rotatedToken = "fedcba9876543210".repeat(4);
  const harness = createTokenTestHarness(source, {
    localStorageInit: {
      token: "0123456789abcdef".repeat(4),
      managedTabIds: [601, 602],
    },
    existingTabs: [
      { id: 601, url: "https://gemini.google.com/app", active: false, status: "complete" },
      { id: 602, url: "https://gemini.google.com/app", active: false, status: "complete" },
    ],
    fetchImpl: async (url: string) => {
      if (url.endsWith("local-config.json")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ enabled: true, port: 17321, token: rotatedToken, authUser: "" }),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  // reloadBundledLocalConfigIfChanged updates storage when token rotates
  const r1 = await vm.runInContext(`reloadBundledLocalConfigIfChanged()`, harness.context);
  expect(r1.updated).toBe(true);
  expect(harness.localStore.token).toBe(rotatedToken);
  const r2 = await vm.runInContext(`reloadBundledLocalConfigIfChanged()`, harness.context);
  expect(r2.updated).toBe(false);

  // Protect tab 601 in activeAuthRefreshTabIds; sweepOrphanManagedTabs must only remove 602
  vm.runInContext(`activeAuthRefreshTabIds.add(601);`, harness.context);
  await vm.runInContext(`sweepOrphanManagedTabs()`, harness.context);
  expect(harness.removeMock).not.toHaveBeenCalledWith(601);
  expect(harness.removeMock).toHaveBeenCalledWith(602);
});

it("v2.12 popup UI smoke: required token controls exist in popup.html and popup.js parses cleanly with EN/ZH i18n keys", async () => {
  const html = await readFile("extension/popup.html", "utf8");
  const js = await readFile("extension/popup.js", "utf8");

  for (const id of [
    "refresh-token-btn",
    "reload-sync-btn",
    "switch-slot-refresh-btn",
    "token-pill",
    "token-meta",
    "page-context",
    "token-slot-badge",
    "token-feedback",
  ]) {
    expect(html).toContain(`id="${id}"`);
  }

  // Verify popup.js syntax compiles cleanly
  expect(() => new vm.Script(js, { filename: "extension/popup.js" })).not.toThrow();

  // Verify EN and ZH dictionaries have matching top-level keys
  const probeCtx = vm.createContext({
    navigator: { language: "en" },
    document: {
      documentElement: { lang: "en" },
      getElementById: () => ({
        addEventListener() {},
        classList: { add() {} },
        style: {},
      }),
      querySelectorAll: () => [],
    },
    chrome: {
      storage: { local: { get: async () => ({}), set: async () => {} } },
      runtime: { sendMessage: async () => null, getURL: (p: string) => p },
    },
  });
  vm.runInContext(js, probeCtx);
  const keyDiff = vm.runInContext(
    `(() => {
      const en = Object.keys(I18N.en).sort();
      const zh = Object.keys(I18N.zh).sort();
      return {
        missingInZh: en.filter((k) => !zh.includes(k)),
        missingInEn: zh.filter((k) => !en.includes(k)),
      };
    })()`,
    probeCtx,
  );
  expect(keyDiff.missingInZh).toEqual([]);
  expect(keyDiff.missingInEn).toEqual([]);
});

it("v2.13 Pro tier: maps Carbon/omitted to Neon, handles ViewerRpcs.getUserStatus gracefully, and syncs authUser + accountTier on local-config reload", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const seenHeaders: string[] = [];
  const harness = createTokenTestHarness(source, {
    localStorageInit: {
      token: "0123456789abcdef".repeat(4),
      enabled: false,
      port: 17321,
      authUser: "0",
      accountTier: "ultra",
    },
    fetchImpl: async (url: string, init?: { headers?: Record<string, string> }) => {
      if (url.endsWith("local-config.json")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            enabled: true,
            port: 17321,
            token: "0123456789abcdef".repeat(4),
            authUser: "3",
            accountTier: "pro",
          }),
        };
      }
      if (url.endsWith("/u/3/app")) {
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () => `{"SNlM0e":"xsrf_pro_u3_123456","cfb2h":"boq_gemini-web-uiserver_20261208.07_p0"}`,
        };
      }
      if (url.includes("GEMINI_WEB_GRAPHQL")) {
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () => `)]}'\n${JSON.stringify([{ errors: [{ message: "field does not exist: ViewerRpcs.getUserStatus" }] }])}`,
        };
      }
      if (url.includes("StreamGenerate")) {
        seenHeaders.push(String(init?.headers?.["x-goog-ext-525001261-jspb"] || ""));
        const inner = [null, ["c_pro_1", "r_pro_1"], null, null, [["rc_pro_1", ["PRO_NEON_OK"]]], "e6fa609c3fa255c0", null, null, "4 Neon"];
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", null, JSON.stringify(inner)]])}\n`,
        };
      }
      if (url.includes("rpcids=GzXR5e")) {
        return { ok: true, status: 200, type: "basic", text: async () => `)]}'\n100\n${JSON.stringify([["wrb.fr", "GzXR5e", null, null, null, [], "generic"]])}\n` };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  // 1) reloadBundledLocalConfigIfChanged syncs authUser ("0" -> "3") and accountTier ("ultra" -> "pro")
  const reloadRes = await vm.runInContext(`reloadBundledLocalConfigIfChanged()`, harness.context);
  expect(reloadRes).toMatchObject({ updated: true, authUser: "3", accountTier: "pro" });
  expect(harness.localStore.authUser).toBe("3");
  expect(harness.localStore.accountTier).toBe("pro");

  // 2) get_usage gracefully handles ViewerRpcs.getUserStatus schema mismatch with fallback subscriptionTier="PRO"
  const usageRes = await vm.runInContext(`handleRpcMethod("get_usage", { forceRefresh: true })`, harness.context);
  expect(usageRes).toMatchObject({
    ok: true,
    usageUnsupported: true,
    subscriptionTier: "PRO",
    windows: [],
  });

  // 3) In Pro tier, both omitted model and explicit model="Carbon" route to Neon (e6fa609c3fa255c0, mode 3)
  await vm.runInContext(`handleRpcMethod("fast_generate", { prompt: "Test default", temporary: true })`, harness.context);
  await vm.runInContext(`handleRpcMethod("fast_generate", { prompt: "Test carbon fallback", model: "Carbon", temporary: true })`, harness.context);
  expect(seenHeaders).toHaveLength(2);
  for (const h of seenHeaders) {
    expect(h).toContain("e6fa609c3fa255c0");
    expect(h).toContain(",3,2,");
  }
});

it("v2.13 local skill catalog fallback: resolves agy-* skill when cloud listGems returns empty", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "gemini-local-skill-"));
  const catalogPath = path.join(dir, "agy-gems.json");
  const prevCatalogEnv = process.env.GEMINI_MCP_SKILLS_CATALOG;
  await writeFile(
    catalogPath,
    JSON.stringify({
      schemaVersion: "1.0",
      gems: [
        {
          slug: "agy-local-architect",
          name: "AGY Local Architect & Patch Drafter",
          enabled: false,
          recommendedModel: "Neon",
          description: "Local architect skill.",
          prompt: "Draft surgical patches.",
        },
      ],
    }),
    "utf8",
  );
  process.env.GEMINI_MCP_SKILLS_CATALOG = catalogPath;

  const store = new SessionStore(path.join(dir, "sessions.json"));
  await store.load();
  const receivedCalls: Array<{
    gemId?: string;
    skillSpec?: { id: string; name: string; prompt: string; enabled?: boolean };
  }> = [];
  const listGems = vi.fn(async () => ({ gems: [] }));
  const fastGenerate = vi.fn(
    async (params: {
      gemId?: string;
      skillSpec?: { id: string; name: string; prompt: string; enabled?: boolean };
    }) => {
      receivedCalls.push({ gemId: params.gemId, skillSpec: params.skillSpec });
      return {
        text: "LOCAL_SKILL_OK",
        sources: [],
        requestedModel: "Neon",
        reportedModel: "4 Neon",
        conversationId: null,
        remoteConversationId: "cid_local_1",
        temporaryActive: true,
        url: "https://gemini.google.com/u/3/app",
      };
    },
  );
  const manager = new JobManager(
    {
      connectionMode: "extension",
      config: { appUrl: "https://gemini.google.com/u/3/app", quiescenceMs: 100 },
      listGems,
      fastGenerate,
      deleteConversations: vi.fn(async (ids: string[]) => ({ deleted: ids, failed: [] })),
    } as unknown as GeminiDriver,
    store,
  );

  try {
    const res = await manager.submitAsk({
      prompt: "Plan refactor",
      gemId: "agy-local-architect",
      wait: true,
    });
    expect(res.ok).toBe(true);
    expect(receivedCalls[0]?.gemId).toBeUndefined();
    expect(receivedCalls[0]?.skillSpec).toEqual({
      id: "local:agy-local-architect",
      name: "agy-local-architect",
      description: "Local architect skill.",
      prompt: "Draft surgical patches.",
      enabled: false,
    });
  } finally {
    if (prevCatalogEnv === undefined) {
      delete process.env.GEMINI_MCP_SKILLS_CATALOG;
    } else {
      process.env.GEMINI_MCP_SKILLS_CATALOG = prevCatalogEnv;
    }
    manager.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

it("v2.13 auth recovery resilience: Tier1 timeout cascades to Tier2/3, loading gemini_ready tab probes early, and popup_save_settings preserves accountTier", async () => {
  const source = await readFile("extension/background.js", "utf8");
  let silentTabOpened = false;
  const harness = createTokenTestHarness(source, {
    localStorageInit: {
      token: "0123456789abcdef".repeat(4),
      enabled: true,
      port: 17321,
      authUser: "3",
      accountTier: "ultra",
    },
    fetchImpl: async (url: string) => {
      if (url.endsWith("/u/3/app")) {
        if (!silentTabOpened) {
          const timeoutErr = new Error("FAST_TIMEOUT: Gemini /app bootstrap timed out.");
          (timeoutErr as Error & { authCode?: string }).authCode = "TIMEOUT";
          throw timeoutErr;
        }
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () => `"SNlM0e":"ULTRA_RECOVERED_XSRF_123456","cfb2h":"boq_gemini-web-uiserver_20261211.03_p0"`,
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
    onCreateTab: (_opts, tabsMap) => {
      // Simulate Vivaldi keeping tab.status="loading" after URL settles on /u/3/app
      const tab = { id: 950 + tabsMap.size, url: "https://gemini.google.com/u/3/app", active: false, status: "loading", windowId: 1 };
      setTimeout(() => {
        silentTabOpened = true;
      }, 300);
      return tab;
    },
  });

  // 1) popup_save_settings updates/preserves accountTier instead of silently dropping it
  const saveRes = await harness.sendPopupMessage({
    type: "popup_save_settings",
    enabled: true,
    port: 17321,
    authUser: "3",
    accountTier: "ultra",
    token: "",
  });
  expect(saveRes.ok).toBe(true);
  expect(harness.localStore.accountTier).toBe("ultra");

  const stateRes = await harness.sendPopupMessage({ type: "popup_get_state" });
  expect(stateRes.settings.accountTier).toBe("ultra");

  // 2) Tier1 TIMEOUT must cascade to silent tab, and probe even while tab.status remains "loading"
  const rec = await vm.runInContext(
    `recoverSessionTokens(3, { mode: "auto", reason: "tier1_timeout_test", throwOnFailure: false })`,
    harness.context,
  );
  expect(rec.ok).toBe(true);
  expect(rec.source).toBe("silent_tab");
  expect(harness.createMock).toHaveBeenCalledTimes(1);
});

it("routes create_image via standard fast_rpc (no legacy inner[49]=14) and recognizes Helium alias", async () => {
  const source = await readFile("extension/background.js", "utf8");
  const seenStreams: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
  const makeStreamResp = (text: string, modelLabel: string) => {
    const inner = JSON.stringify([
      ["c_imgtest123", "r_imgtest123"],
      null,
      null,
      null,
      [["rc_imgtest123", [text], null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, [modelLabel]]],
    ]);
    const frame = `)]}'\n\n${JSON.stringify([["wrb.fr", null, inner]])}\n`;
    return {
      ok: true,
      status: 200,
      type: "basic",
      headers: { get: () => "text/plain" },
      body: {
        getReader: () => {
          let done = false;
          return {
            read: async () => {
              if (done) return { done: true, value: undefined };
              done = true;
              return { done: false, value: new TextEncoder().encode(frame) };
            },
            cancel: async () => {},
          };
        },
      },
      text: async () => frame,
    };
  };

  const harness = createTokenTestHarness(source, {
    localStorageInit: { token: "0123456789abcdef".repeat(4), enabled: false, port: 17321, accountTier: "pro" },
    fetchImpl: async (url: string, init?: { headers?: Record<string, string>; body?: string }) => {
      if (url.endsWith("/app")) {
        return {
          ok: true,
          status: 200,
          type: "basic",
          text: async () => `"SNlM0e":"TEST_XSRF_TOKEN_12345","cfb2h":"boq_gemini-web-uiserver_20261218.13_p0"`,
        };
      }
      if (url.includes("StreamGenerate")) {
        seenStreams.push({
          url,
          headers: init?.headers ?? {},
          body: String(init?.body ?? ""),
        });
        return makeStreamResp("OK", seenStreams.length === 1 ? "Nano Banana 3" : "Helium");
      }
      if (url.includes("rpcids=otAQ7b")) {
        const body = JSON.stringify([
          ["wrb.fr", "otAQ7b", JSON.stringify([null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, [
            ["1122334455667788", "Helium", "Everyday help", null, null, null, null, null, null, null, null, "Helium"],
            ["e6fa609c3fa255c0", "Neon", "Deeper analysis", null, null, null, null, null, null, null, null, "Neon"],
          ]])],
        ]);
        return { ok: true, status: 200, type: "basic", text: async () => `)]}'\n\n${body}\n` };
      }
      if (url.includes("rpcids=GzXR5e")) {
        return { ok: true, status: 200, type: "basic", text: async () => `)]}'\n\n[]\n` };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  // 1) Bare prompt with create_image uses remy (40), NOT legacy 14, and prefixes "Generate an image: "
  await vm.runInContext(
    `handleRpcMethod("fast_generate", { prompt: "A minimalist red circle", feature: "create_image", model: "Neon", temporary: true })`,
    harness.context,
  );
  const firstParams = new URLSearchParams(seenStreams[0]!.body);
  const firstInner = JSON.parse(JSON.parse(firstParams.get("f.req")!)[1]) as unknown[];
  expect(firstInner[49]).toBe(40);
  expect((firstInner[0] as unknown[])[0]).toBe("Generate an image: A minimalist red circle");
  expect(seenStreams[0]!.headers["x-goog-ext-525001261-jspb"]).not.toContain("[4,33,22,5,6,8,16,19,20,38]");

  // 2) Explicit verb prompt is left unmodified
  await vm.runInContext(
    `handleRpcMethod("fast_generate", { prompt: "Draw a tiny blue square", feature: "create_image", model: "Neon", temporary: true })`,
    harness.context,
  );
  const secondParams = new URLSearchParams(seenStreams[1]!.body);
  const secondInner = JSON.parse(JSON.parse(secondParams.get("f.req")!)[1]) as unknown[];
  expect(secondInner[49]).toBe(40);
  expect((secondInner[0] as unknown[])[0]).toBe("Draw a tiny blue square");

  // 3) otAQ7b refreshes Helium hex ID and resolveFastModelConfig accepts Helium
  await vm.runInContext(`handleRpcMethod("fast_list_models", { forceRefresh: true })`, harness.context);
  await vm.runInContext(
    `handleRpcMethod("fast_generate", { prompt: "Reply OK", model: "Helium", temporary: true })`,
    harness.context,
  );
  expect(seenStreams[2]!.headers["x-goog-ext-525001261-jspb"]).toContain("1122334455667788");
  expect(seenStreams[2]!.headers["x-goog-ext-525001261-jspb"]).toContain(",1,2,");
});
