const I18N = {
  en: {
    langSwitch: "中文",
    checking: "Checking...",
    connected: "Connected",
    actionRequired: "Action Required",
    disconnected: "Disconnected",
    importBtn: "Import bridge.json",
    autoLoadBtn: "Load Local Config",
    enableBridge: "Enable Local Bridge",
    portLabel: "Local Port (127.0.0.1)",
    authUserLabel: "Account Slot (/u/N, optional)",
    authUserPlaceholder: "Blank for default /app",
    accountTierLabel: "Subscription Tier",
    tokenLabel: "Pairing Token (or paste full bridge.json)",
    tokenPlaceholder: "Paste token or full JSON",
    tokenConfigured: (preview) => `Configured (${preview}), leave blank to keep`,
    saveBtn: "Save & Connect",
    reconnectBtn: "Reconnect",
    jumpBtn: "Open Isolated Tab",
    resetBtn: "Reset Tab",
    readyMsg: "Bridge ready — MCP agents can call Gemini zero-tab.",
    missingTokenErr: "Config JSON is missing a valid 'token' field.",
    saveFailedErr: "Failed to save settings.",
    missingLocalConfigErr: (status) =>
      `Bundled local-config.json not found (HTTP ${status}). Run 'npm run setup' or import bridge.json.`,
    importingMsg: "Importing config...",
    importedMsg: (port) => `Imported config (port ${port}), connecting...`,
    loadingLocalMsg: "Loading local config...",
    loadedLocalMsg: (port) => `Loaded local config (port ${port}), connecting...`,
    autoLoadingMsg: "Auto-loading local pairing config...",
    savingMsg: "Saving and connecting...",
    reconnectingMsg: "Reconnecting...",
    resettingTabMsg: "Resetting isolated tab...",
    tabActive: (id, label) => `Isolated tab #${id}: ${label}`,
    tabNone: "Isolated tab: none (zero-tab RPC active; DOM tab opens only when needed)",
    sessionTokenTitle: "Gemini Session Token",
    refreshTokenBtn: "Refresh Token",
    refreshingTokenBtn: "Refreshing...",
    reloadSyncBtn: "Reload Page & Sync",
    openGeminiBtn: "Open Gemini",
    tokenValid: "Valid",
    tokenExpired: "Expired",
    tokenRefreshing: "Refreshing",
    tokenNeedsLogin: "Login Required",
    tokenNeedsVerify: "Verify Required",
    tokenUnknown: "Not Cached",
    tokenError: "Refresh Error",
    tokenMetaEmpty: "No cached session token yet. Click Refresh Token or run any task to fetch automatically.",
    tokenMetaLine: (preview, updated, remaining, source, autoCount) => {
      const parts = [];
      if (preview) parts.push(`Token ${preview}`);
      if (updated) parts.push(`updated ${updated}`);
      if (remaining) parts.push(remaining);
      if (source) parts.push(`via ${source}`);
      if (autoCount > 0) parts.push(`auto x${autoCount}`);
      return parts.join(" · ");
    },
    tokenUsageLine: (tier, windowsCount) =>
      `Quota verified${tier ? ` (${tier})` : ""}${windowsCount > 0 ? ` · ${windowsCount} window(s)` : ""}`,
    tokenExpiresIn: (dur) => `expires in ${dur}`,
    tokenAlreadyExpired: "expired",
    justNow: "just now",
    agoSeconds: (s) => `${s}s ago`,
    agoMinutes: (m) => `${m}m ago`,
    agoHours: (h) => `${h}h ago`,
    durSeconds: (s) => `${s}s`,
    durMinutes: (m) => `${m}m`,
    pageOnGemini: (slotLabel) => `Active tab: Gemini App (${slotLabel}) — ready for one-click sync`,
    pageOnGoogleLogin: "Active tab: Google Sign-in page — finish login, then click Refresh Token",
    pageNotGemini: "Active tab is not Gemini App — Refresh Token will silently renew in background",
    slotMismatchMsg: (tabSlot, cfgSlot) =>
      `Current Gemini tab is ${tabSlot}, but bridge is configured for ${cfgSlot}.`,
    switchSlotBtn: (tabSlot) => `Switch to ${tabSlot} & Refresh`,
    refreshingMsg: "Refreshing Gemini session token...",
    reloadingSyncMsg: "Reloading current Gemini tab and syncing token...",
    switchingSlotMsg: (slotLabel) => `Switching to ${slotLabel} and refreshing token...`,
    refreshSuccessMsg: (preview, source, ms) =>
      `Token updated (${preview || "ok"} · ${source} · ${ms}ms)`,
    refreshSuccessWithPairing: (preview, source, ms) =>
      `Pairing reloaded & token updated (${preview || "ok"} · ${source} · ${ms}ms)`,
    refreshFailedMsg: (err) => `Refresh failed: ${err}`,
    loginNeededReadyHint: "Bridge connected, but Google session needs sign-in in browser.",
    sourceLabels: {
      direct_fetch: "zero-tab",
      manual_direct: "direct",
      tab_fetch: "active tab",
      silent_tab: "silent tab",
      page_reload: "page reload",
      auto_tab_capture: "auto capture",
      cache_reused: "cache",
    },
  },
  zh: {
    langSwitch: "EN",
    checking: "检查中...",
    connected: "已连接",
    actionRequired: "需人工处理",
    disconnected: "未连接",
    importBtn: "一键导入 bridge.json",
    autoLoadBtn: "读取本地配置",
    enableBridge: "启用本地桥接",
    portLabel: "本地端口 (127.0.0.1)",
    authUserLabel: "账号槽位 (/u/N，可选)",
    authUserPlaceholder: "留空默认 /app",
    accountTierLabel: "账号档位",
    tokenLabel: "配对 Token（也支持直接粘贴整段 bridge.json）",
    tokenPlaceholder: "粘贴 Token 或整段 JSON",
    tokenConfigured: (preview) => `已配置 (${preview})，留空则保持不变`,
    saveBtn: "保存并连接",
    reconnectBtn: "重连",
    jumpBtn: "切到隔离标签页",
    resetBtn: "重置标签页",
    readyMsg: "桥接已就绪，MCP Agent 可直接零标签页调用",
    missingTokenErr: "配置 JSON 中缺少有效的 token 字段",
    saveFailedErr: "保存配置失败",
    missingLocalConfigErr: (status) =>
      `未找到扩展内置 local-config.json (HTTP ${status})，请运行 npm run setup 或导入 bridge.json`,
    importingMsg: "正在导入配置...",
    importedMsg: (port) => `已导入配置（端口 ${port}），正在连接...`,
    loadingLocalMsg: "正在读取本地配置...",
    loadedLocalMsg: (port) => `已自动读取本地配置（端口 ${port}），正在连接...`,
    autoLoadingMsg: "正在自动加载本地配对配置...",
    savingMsg: "正在保存并连接...",
    reconnectingMsg: "正在重连...",
    resettingTabMsg: "正在重置隔离标签页...",
    tabActive: (id, label) => `专属隔离标签页 #${id}：${label}`,
    tabNone: "专属隔离标签页：未创建（常规调用全程零标签页，仅需时自动创建于折叠组）",
    sessionTokenTitle: "Gemini 会话 Token",
    refreshTokenBtn: "一键更新 Token",
    refreshingTokenBtn: "更新中...",
    reloadSyncBtn: "重载当前页并同步",
    openGeminiBtn: "打开 Gemini",
    tokenValid: "有效",
    tokenExpired: "已过期",
    tokenRefreshing: "刷新中",
    tokenNeedsLogin: "需重新登录",
    tokenNeedsVerify: "需人机验证",
    tokenUnknown: "未缓存",
    tokenError: "刷新异常",
    tokenMetaEmpty: "尚未缓存会话 Token，点击「一键更新 Token」或运行任意任务将自动获取",
    tokenMetaLine: (preview, updated, remaining, source, autoCount) => {
      const parts = [];
      if (preview) parts.push(`Token ${preview}`);
      if (updated) parts.push(`${updated}更新`);
      if (remaining) parts.push(remaining);
      if (source) parts.push(`来源:${source}`);
      if (autoCount > 0) parts.push(`自动续期${autoCount}次`);
      return parts.join(" · ");
    },
    tokenUsageLine: (tier, windowsCount) =>
      `配额已验真${tier ? ` (${tier})` : ""}${windowsCount > 0 ? ` · ${windowsCount}个窗口` : ""}`,
    tokenExpiresIn: (dur) => `${dur}后过期`,
    tokenAlreadyExpired: "已过期",
    justNow: "刚刚",
    agoSeconds: (s) => `${s}秒前`,
    agoMinutes: (m) => `${m}分钟前`,
    agoHours: (h) => `${h}小时前`,
    durSeconds: (s) => `${s}秒`,
    durMinutes: (m) => `${m}分钟`,
    pageOnGemini: (slotLabel) => `当前页：Gemini App (${slotLabel})，可直接一键同步 Token`,
    pageOnGoogleLogin: "当前页：Google 登录页 — 完成登录后点击「一键更新 Token」",
    pageNotGemini: "当前页非 Gemini App — 点「一键更新 Token」将在后台静默续期",
    slotMismatchMsg: (tabSlot, cfgSlot) =>
      `当前 Gemini 标签页是 ${tabSlot}，而桥接配置为 ${cfgSlot}。`,
    switchSlotBtn: (tabSlot) => `切到 ${tabSlot} 并更新`,
    refreshingMsg: "正在更新 Gemini 会话 Token...",
    reloadingSyncMsg: "正在重载当前 Gemini 页面并同步 Token...",
    switchingSlotMsg: (slotLabel) => `正在切换到 ${slotLabel} 并更新 Token...`,
    refreshSuccessMsg: (preview, source, ms) =>
      `Token 已更新（${preview || "有效"} · ${source} · ${ms}ms）`,
    refreshSuccessWithPairing: (preview, source, ms) =>
      `已同步本地配对并更新 Token（${preview || "有效"} · ${source} · ${ms}ms）`,
    refreshFailedMsg: (err) => `更新失败：${err}`,
    loginNeededReadyHint: "桥接已连，但 Google 会话需在浏览器中重新登录",
    sourceLabels: {
      direct_fetch: "零标签页直连",
      manual_direct: "直连刷新",
      tab_fetch: "当前页提取",
      silent_tab: "静默后台续期",
      page_reload: "重载页面同步",
      auto_tab_capture: "页面自动捕获",
      cache_reused: "缓存复用",
    },
  },
};

const statusPill = document.getElementById("status-pill");
const langBtn = document.getElementById("lang-btn");
const enabledEl = document.getElementById("enabled");
const portEl = document.getElementById("port");
const authUserEl = document.getElementById("auth-user");
const accountTierEl = document.getElementById("account-tier");
const tokenEl = document.getElementById("token");
const tabInfoEl = document.getElementById("tab-info");
const feedbackEl = document.getElementById("feedback");
const importFileEl = document.getElementById("import-file");

const tokenSlotBadgeEl = document.getElementById("token-slot-badge");
const tokenPillEl = document.getElementById("token-pill");
const tokenMetaEl = document.getElementById("token-meta");
const pageContextEl = document.getElementById("page-context");
const slotMismatchRowEl = document.getElementById("slot-mismatch-row");
const slotMismatchTextEl = document.getElementById("slot-mismatch-text");
const switchSlotRefreshBtn = document.getElementById("switch-slot-refresh-btn");
const refreshTokenBtn = document.getElementById("refresh-token-btn");
const reloadSyncBtn = document.getElementById("reload-sync-btn");
const tokenFeedbackEl = document.getElementById("token-feedback");

let currentLang = navigator.language?.toLowerCase().startsWith("zh") ? "zh" : "en";
let autoLoadAttempted = false;
let latestState = null;
let tokenActionBusy = false;

function formatRelativeAgo(ts, dict) {
  if (!ts || !Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 10) return dict.justNow;
  if (diffSec < 60) return dict.agoSeconds(diffSec);
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return dict.agoMinutes(diffMin);
  return dict.agoHours(Math.floor(diffMin / 60));
}

function formatRemainingDuration(ms, dict) {
  if (!Number.isFinite(ms) || ms <= 0) return dict.tokenAlreadyExpired;
  const sec = Math.ceil(ms / 1000);
  if (sec < 60) return dict.tokenExpiresIn(dict.durSeconds(sec));
  return dict.tokenExpiresIn(dict.durMinutes(Math.ceil(sec / 60)));
}

function formatSourceLabel(source, dict) {
  if (!source) return "";
  return dict.sourceLabels?.[source] || source;
}

function setTokenButtonsBusy(busy) {
  tokenActionBusy = busy;
  refreshTokenBtn.disabled = busy;
  reloadSyncBtn.disabled = busy;
  switchSlotRefreshBtn.disabled = busy;
  const dict = t();
  refreshTokenBtn.textContent = busy ? dict.refreshingTokenBtn : dict.refreshTokenBtn;
}

function setTokenFeedback(text, tone = "") {
  tokenFeedbackEl.className = tone ? `msg ${tone}` : "msg";
  tokenFeedbackEl.textContent = text || "";
}

function renderTokenSection(state) {
  const dict = t();
  const ts = state.tokenStatus || {};
  const ctx = state.activeTabContext || {};

  tokenSlotBadgeEl.textContent = ts.slotLabel || (state.settings.authUser ? `/u/${state.settings.authUser}` : "/app");

  tokenPillEl.className = "pill";
  const status = ts.status || "unknown";
  if (status === "valid") {
    tokenPillEl.textContent = dict.tokenValid;
    tokenPillEl.classList.add("ok");
  } else if (status === "refreshing") {
    tokenPillEl.textContent = dict.tokenRefreshing;
    tokenPillEl.classList.add("warn");
  } else if (status === "needs_login") {
    tokenPillEl.textContent = dict.tokenNeedsLogin;
    tokenPillEl.classList.add("err");
  } else if (status === "needs_human_verification") {
    tokenPillEl.textContent = dict.tokenNeedsVerify;
    tokenPillEl.classList.add("warn");
  } else if (status === "expired") {
    tokenPillEl.textContent = dict.tokenExpired;
    tokenPillEl.classList.add("warn");
  } else if (status === "error") {
    tokenPillEl.textContent = dict.tokenError;
    tokenPillEl.classList.add("err");
  } else {
    tokenPillEl.textContent = dict.tokenUnknown;
  }

  const lines = [];
  if (ts.tokenPreview || ts.updatedAt) {
    const updatedStr = formatRelativeAgo(ts.updatedAt, dict);
    const remStr = ts.hasToken ? formatRemainingDuration(ts.remainingMs, dict) : "";
    const srcStr = formatSourceLabel(ts.source, dict);
    lines.push(dict.tokenMetaLine(ts.tokenPreview, updatedStr, remStr, srcStr, ts.autoRefreshCount || 0));
  } else {
    lines.push(dict.tokenMetaEmpty);
  }
  if (ts.usageSummary) {
    lines.push(dict.tokenUsageLine(ts.usageSummary.subscriptionTier, ts.usageSummary.windows?.length || 0));
  }
  if (ts.lastError && status !== "valid") {
    lines.push(ts.lastError.replace(/^NEEDS_LOGIN:\s*/i, ""));
  }
  tokenMetaEl.textContent = lines.join(" | ");

  pageContextEl.className = "context-note";
  if (ctx.isGeminiPage) {
    pageContextEl.textContent = dict.pageOnGemini(ctx.slotLabel || "/app");
    pageContextEl.classList.add(ctx.slotMismatch ? "warn" : "ok");
    reloadSyncBtn.textContent = dict.reloadSyncBtn;
  } else if (ctx.isGoogleLoginPage) {
    pageContextEl.textContent = dict.pageOnGoogleLogin;
    pageContextEl.classList.add("warn");
    reloadSyncBtn.textContent = dict.openGeminiBtn;
  } else {
    pageContextEl.textContent = dict.pageNotGemini;
    reloadSyncBtn.textContent = dict.openGeminiBtn;
  }

  if (ctx.isGeminiPage && ctx.slotMismatch) {
    slotMismatchRowEl.style.display = "flex";
    slotMismatchTextEl.textContent = dict.slotMismatchMsg(
      ctx.slotLabel || "/app",
      ts.slotLabel || "/app",
    );
    switchSlotRefreshBtn.textContent = dict.switchSlotBtn(ctx.slotLabel || "/app");
  } else {
    slotMismatchRowEl.style.display = "none";
  }
}

function t() {
  return I18N[currentLang] || I18N.en;
}

function applyStaticLabels() {
  const dict = t();
  document.documentElement.lang = currentLang === "zh" ? "zh-CN" : "en";
  langBtn.textContent = dict.langSwitch;
  for (const el of document.querySelectorAll("[data-i18n]")) {
    const key = el.getAttribute("data-i18n");
    if (key && typeof dict[key] === "string") {
      el.textContent = dict[key];
    }
  }
  authUserEl.placeholder = dict.authUserPlaceholder;
  if (!tokenEl.value) {
    tokenEl.placeholder = dict.tokenPlaceholder;
  }
}

async function initLanguage() {
  try {
    const stored = await chrome.storage.local.get(["uiLang"]);
    if (stored?.uiLang === "en" || stored?.uiLang === "zh") {
      currentLang = stored.uiLang;
    }
  } catch {
    // ignore storage errors
  }
  applyStaticLabels();
}

langBtn.addEventListener("click", async () => {
  currentLang = currentLang === "zh" ? "en" : "zh";
  await chrome.storage.local.set({ uiLang: currentLang }).catch(() => {});
  applyStaticLabels();
  await refresh();
});

async function applyParsedConfig(parsed) {
  const dict = t();
  if (!parsed || typeof parsed !== "object" || typeof parsed.token !== "string" || !parsed.token.trim()) {
    throw new Error(dict.missingTokenErr);
  }
  const port =
    Number.isInteger(parsed.port) && parsed.port >= 1024 && parsed.port <= 65535
      ? parsed.port
      : 17321;
  const authUser = typeof parsed.authUser === "string" ? parsed.authUser.trim() : "";
  const accountTier = typeof parsed.accountTier === "string" ? parsed.accountTier.trim().toLowerCase() : undefined;

  const res = await chrome.runtime.sendMessage({
    type: "popup_save_settings",
    enabled: true,
    port,
    authUser,
    ...(accountTier ? { accountTier } : {}),
    token: parsed.token.trim(),
  });
  if (!res?.ok) {
    throw new Error(res?.error || dict.saveFailedErr);
  }
  return { port };
}

async function loadLocalConfigFromExtension() {
  const resp = await fetch(chrome.runtime.getURL("local-config.json"), { cache: "no-store" });
  if (!resp.ok) {
    throw new Error(t().missingLocalConfigErr(resp.status));
  }
  const parsed = await resp.json();
  return applyParsedConfig(parsed);
}

document.getElementById("import-btn").addEventListener("click", () => {
  importFileEl.value = "";
  importFileEl.click();
});

importFileEl.addEventListener("change", async () => {
  const file = importFileEl.files?.[0];
  if (!file) return;
  feedbackEl.textContent = t().importingMsg;
  try {
    const parsed = JSON.parse(await file.text());
    const { port } = await applyParsedConfig(parsed);
    feedbackEl.textContent = t().importedMsg(port);
    setTimeout(refresh, 400);
  } catch (err) {
    feedbackEl.textContent = err instanceof Error ? err.message : String(err);
  }
});

document.getElementById("auto-load-btn").addEventListener("click", async () => {
  feedbackEl.textContent = t().loadingLocalMsg;
  try {
    const { port } = await loadLocalConfigFromExtension();
    feedbackEl.textContent = t().loadedLocalMsg(port);
    setTimeout(refresh, 400);
  } catch (err) {
    feedbackEl.textContent = err instanceof Error ? err.message : String(err);
  }
});

async function refresh() {
  const dict = t();
  const state = await chrome.runtime.sendMessage({ type: "popup_get_state" });
  if (!state) return;

  // Auto-load local-config.json on first open when token is not yet configured
  if (!state.settings.hasToken && !autoLoadAttempted) {
    autoLoadAttempted = true;
    feedbackEl.textContent = dict.autoLoadingMsg;
    try {
      await loadLocalConfigFromExtension();
      setTimeout(refresh, 400);
      return;
    } catch (err) {
      feedbackEl.textContent = err instanceof Error ? err.message : String(err);
    }
  }

  latestState = state;
  enabledEl.checked = Boolean(state.settings.enabled);
  portEl.value = String(state.settings.port || 17321);
  authUserEl.value = state.settings.authUser || "";
  if (accountTierEl && state.settings.accountTier) {
    accountTierEl.value = state.settings.accountTier;
  }
  if (state.settings.hasToken && !tokenEl.value) {
    tokenEl.placeholder = dict.tokenConfigured(state.settings.tokenPreview);
  } else if (!tokenEl.value) {
    tokenEl.placeholder = dict.tokenPlaceholder;
  }

  const tokenNeedsAction =
    state.tokenStatus?.status === "needs_login" ||
    state.tokenStatus?.status === "needs_human_verification";

  statusPill.className = "pill";
  if (state.connected && tokenNeedsAction) {
    statusPill.textContent = dict.actionRequired;
    statusPill.classList.add("warn");
    feedbackEl.textContent = dict.loginNeededReadyHint;
  } else if (state.connected) {
    statusPill.textContent = dict.connected;
    statusPill.classList.add("ok");
    feedbackEl.textContent = dict.readyMsg;
  } else if (state.status === "gate_warning" || state.status === "login_warning") {
    statusPill.textContent = dict.actionRequired;
    statusPill.classList.add("warn");
  } else {
    statusPill.textContent = dict.disconnected;
    statusPill.classList.add("err");
  }

  if (state.error && !state.connected) {
    feedbackEl.textContent = state.error;
  }

  renderTokenSection(state);

  if (state.managedTab) {
    tabInfoEl.textContent = dict.tabActive(
      state.managedTab.id,
      state.managedTab.title || state.managedTab.url,
    );
  } else {
    tabInfoEl.textContent = dict.tabNone;
  }
}

async function runPopupTokenRefresh(payload, progressText) {
  if (tokenActionBusy) return;
  const dict = t();
  setTokenButtonsBusy(true);
  setTokenFeedback(progressText);
  try {
    const res = await chrome.runtime.sendMessage({
      type: "popup_refresh_token",
      verifyUsage: true,
      ...payload,
    });
    if (res?.ok) {
      const preview = res.tokenStatus?.tokenPreview || "";
      const src = formatSourceLabel(res.source, dict);
      const ms = Number.isFinite(res.elapsedMs) ? res.elapsedMs : 0;
      const msg = res.pairingReloaded
        ? dict.refreshSuccessWithPairing(preview, src, ms)
        : dict.refreshSuccessMsg(preview, src, ms);
      setTokenFeedback(msg, "ok");
    } else {
      const rawErr = (res?.error || "Unknown error").replace(/^NEEDS_LOGIN:\s*/i, "");
      setTokenFeedback(dict.refreshFailedMsg(rawErr), "err");
    }
  } catch (err) {
    setTokenFeedback(dict.refreshFailedMsg(err instanceof Error ? err.message : String(err)), "err");
  } finally {
    setTokenButtonsBusy(false);
    await refresh();
  }
}

refreshTokenBtn.addEventListener("click", async () => {
  const ctx = latestState?.activeTabContext;
  const preferredTabId = ctx?.isGeminiPage && Number.isInteger(ctx.tabId) ? ctx.tabId : null;
  await runPopupTokenRefresh(
    {
      authUser: String(authUserEl.value || "").trim(),
      preferredTabId,
      reloadPreferredTab: false,
    },
    t().refreshingMsg,
  );
});

reloadSyncBtn.addEventListener("click", async () => {
  if (tokenActionBusy) return;
  const ctx = latestState?.activeTabContext;
  if (ctx?.isGeminiPage && Number.isInteger(ctx.tabId)) {
    const authUser = ctx.authSlot > 0 ? String(ctx.authSlot) : "";
    await runPopupTokenRefresh(
      {
        authUser,
        preferredTabId: ctx.tabId,
        reloadPreferredTab: true,
      },
      t().reloadingSyncMsg,
    );
  } else {
    const authUser = String(authUserEl.value || "").trim();
    await chrome.runtime.sendMessage({
      type: "popup_jump_tab",
      ...(authUser ? { authUser } : {}),
    });
    window.close();
  }
});

switchSlotRefreshBtn.addEventListener("click", async () => {
  const ctx = latestState?.activeTabContext;
  if (!ctx?.isGeminiPage || !Number.isInteger(ctx.authSlot)) return;
  const nextSlot = ctx.authSlot > 0 ? String(ctx.authSlot) : "0";
  authUserEl.value = ctx.authSlot > 0 ? String(ctx.authSlot) : "";
  await runPopupTokenRefresh(
    {
      switchAuthUser: nextSlot,
      authUser: nextSlot,
      preferredTabId: Number.isInteger(ctx.tabId) ? ctx.tabId : null,
      reloadPreferredTab: false,
    },
    t().switchingSlotMsg(ctx.slotLabel || "/app"),
  );
});

document.getElementById("save-btn").addEventListener("click", async () => {
  feedbackEl.textContent = t().savingMsg;
  try {
    const rawToken = tokenEl.value.trim();
    if (rawToken.startsWith("{")) {
      const parsed = JSON.parse(rawToken);
      await applyParsedConfig(parsed);
    } else {
      const port = Number.parseInt(String(portEl.value || "").trim(), 10);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        throw new Error("Invalid port (expected integer 1024..65535).");
      }
      const authUser = String(authUserEl.value || "").trim();
      if (authUser && !/^\d+$/.test(authUser)) {
        throw new Error("Invalid Account Slot (expected a non-negative integer like 0 or 1).");
      }
      const res = await chrome.runtime.sendMessage({
        type: "popup_save_settings",
        enabled: enabledEl.checked,
        port,
        authUser,
        ...(accountTierEl?.value ? { accountTier: accountTierEl.value } : {}),
        token: rawToken,
      });
      if (!res?.ok) {
        throw new Error(res?.error || t().saveFailedErr);
      }
    }
    tokenEl.value = "";
    setTimeout(refresh, 400);
  } catch (err) {
    feedbackEl.textContent = err instanceof Error ? err.message : String(err);
  }
});

document.getElementById("reconnect-btn").addEventListener("click", async () => {
  feedbackEl.textContent = t().reconnectingMsg;
  await chrome.runtime.sendMessage({ type: "popup_reconnect" });
  setTimeout(refresh, 400);
});

document.getElementById("jump-btn").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "popup_jump_tab" });
  window.close();
});

document.getElementById("reset-btn").addEventListener("click", async () => {
  feedbackEl.textContent = t().resettingTabMsg;
  await chrome.runtime.sendMessage({ type: "popup_reset_tab" });
  setTimeout(refresh, 400);
});

void initLanguage().then(() => refresh());
