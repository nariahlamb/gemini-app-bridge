// Gemini App MCP Bridge — Content Script DOM Engine
// Vanilla ES2022, zero dependencies, runs inside https://gemini.google.com/*
// Also exposes `window.__geminiMcpContentApi` for automated Playwright verification.

(() => {
  if (window.__geminiMcpContentInitialized) return;
  window.__geminiMcpContentInitialized = true;

  const SELECTORS = {
    humanVerification: [
      'iframe[src*="recaptcha"]',
      'iframe[src*="hcaptcha"]',
      'iframe[title*="recaptcha" i]',
      "#captcha-form",
      'form[action*="/sorry/"]',
      '[data-test-id="human-verification"]',
    ],
    signInTriggers: [
      'a[href*="accounts.google.com/ServiceLogin"]',
      'a[href*="accounts.google.com/v3/signin"]',
      'a[data-action="sign in" i]',
      'button[aria-label*="Sign in" i]',
      'a[aria-label*="Sign in" i]',
    ],
    authenticatedAccount: [
      'a[aria-label*="Google Account" i]',
      'a[aria-label*="Google 账号" i]',
      'button[aria-label*="Google Account" i]',
      "img.gb_O",
      '[data-test-id="account-button"]',
    ],
    composer: [
      'div[data-test-id="prompt-input"][data-lexical-editor="true"]',
      'div[data-lexical-editor="true"][contenteditable="true"]',
      'rich-textarea div.ql-editor[contenteditable="true"]',
      'rich-textarea [contenteditable="true"]',
      'div[role="textbox"][contenteditable="true"]',
      'textarea[aria-label*="prompt" i]',
    ],
    sendButton: [
      'button[data-test-id="send-button"]:not([disabled]):not([aria-disabled="true"])',
      'button[data-testid="send-button"]:not([disabled]):not([aria-disabled="true"])',
      'gem-icon-button.send-button.submit button:not([disabled]):not([aria-disabled="true"])',
      'gem-icon-button.send-button:not(.stop) button:not([disabled]):not([aria-disabled="true"])',
      'button.send-button:not([disabled]):not([aria-disabled="true"])',
      'button[aria-label*="Send message" i]:not([disabled]):not([aria-disabled="true"])',
      'button[aria-label*="Send" i]:not([disabled]):not([aria-disabled="true"])',
      'button[aria-label*="Submit" i]:not([disabled]):not([aria-disabled="true"])',
      'button[aria-label*="发送" i]:not([disabled]):not([aria-disabled="true"])',
      'button:has([fonticon="send"]):not([disabled]):not([aria-disabled="true"])',
      'button:has([data-mat-icon-name="send"]):not([disabled]):not([aria-disabled="true"])',
      '.send-button-container button:not(.speech_dictation_mic_button):not([disabled]):not([aria-disabled="true"])',
    ],
    stopButton: [
      'button[data-test-id="stop-button"]',
      'button[data-testid="stop-button"]',
      "gem-icon-button.send-button.stop button",
      'button[aria-label*="Stop generating" i]',
      'button[aria-label*="Stop response" i]',
      'input-area-v2 button[aria-label*="Stop" i]',
      'input-container button[aria-label*="Stop" i]',
      'button[aria-label*="Stop" i]:has([data-mat-icon-name="stop"])',
      "button.stop-button",
      'button:has([fonticon="stop"])',
      'button:has(.stop-icon)',
      '.send-button-container button:has([data-mat-icon-name="stop"])',
      'button[aria-label*="停止" i]',
    ],
    userQuery: [
      "user-query",
      'section[data-test-id="user-query"]',
      '[data-test-id="user-query"]',
      ".user-query-container",
    ],
    modelResponse: [
      "model-response",
      'section[data-test-id="model-response"]',
      '[data-test-id="model-response"]',
      ".model-response-container",
    ],
    responseContent: [
      "deep-research-report .markdown",
      "deep-research-report",
      "message-content .markdown",
      "message-content",
      '[data-model-response-turn-id] .markdown',
      '[data-model-response-turn-id]',
      ".model-response-text",
      ".response-content",
    ],
    responseThoughts: [
      "model-thoughts",
      "thinking-process",
      ".thoughts-container",
      '[data-test-id="model-thoughts"]',
    ],
    responseActions: [
      "message-actions",
      'button[aria-label*="Copy" i]',
      'button[aria-label*="复制" i]',
      '[data-test-id="copy-button"]',
    ],
    responseBusy: [
      "mat-progress-bar",
      '[aria-busy="true"]',
      ".response-pending",
      ".thinking-indicator",
      "deep-research-progress",
      '[data-test-id="generating-indicator"]',
    ],
    researchPlanButton: [
      '[data-test-id="start-research-button"]',
      '[data-test-id*="confirm-plan" i]',
      'button[aria-label*="Start research" i]',
      'button[aria-label*="开始研究" i]',
    ],
    canvasPanel: [
      "immersive-panel:not(deep-research-immersive-panel)",
      "canvas-panel",
      "code-immersive-panel",
      '[data-test-id="canvas-panel"]',
    ],
    errorBanner: [
      ".mat-mdc-snack-bar-label",
      '[role="alert"]',
      '[data-test-id="error-banner"]',
      ".error-message-banner",
    ],
    modelSwitcherTrigger: [
      '[data-test-id="bard-mode-menu-button"]',
      "bard-mode-switcher button",
      "input-area-v2 button.input-area-switch",
      'button[aria-label*="mode picker" i]',
      'button[aria-label*="模式选择器" i]',
      'input-area-v2 button[aria-label*="currently " i]',
      'input-area-v2 button[aria-haspopup="menu"][aria-label*="mode" i]',
      'input-area-v2 button[aria-haspopup="menu"][aria-label*="model" i]',
      'button[aria-haspopup="menu"][aria-label*="Switch model" i]',
    ],
    modelMenuOverlay: [
      ".cdk-overlay-container .mode-menu-panel",
      ".mode-menu-panel",
      'gem-popover:has([data-test-id^="bard-mode-option-"])',
      'gem-popover:has([role="menuitemradio"])',
      '.cdk-overlay-container [role="menu"]',
      '.cdk-overlay-container [role="listbox"]',
      '.popover-menu [role="menu"]',
      ".cdk-overlay-container .mat-mdc-menu-panel",
      ".mat-mdc-menu-panel",
    ],
    modelMenuItem: [
      '[data-test-id^="bard-mode-option-"]',
      '[role="menuitemradio"]',
      '[role="option"]',
      "button.bard-mode-list-button",
      'gem-menu-item[role="menuitemradio"]',
      '.mode-menu-panel [role="menuitem"]',
      '[role="menuitem"]:has([data-test-id="model-name"], .mode-title, .model-title)',
    ],
    sidebarToggle: [
      '[data-test-id="side-nav-menu-button"]',
      "chat-app-side-nav-menu-button button",
      'button[aria-label*="Main menu" i]',
      'button[aria-label*="主菜单" i]',
      'button[aria-label*="Menu" i]',
    ],
    newChatButton: [
      '[data-test-id="new-chat-button"]',
      'button[aria-label*="New chat" i]',
      'a[aria-label*="New chat" i]',
      'button[aria-label*="发起新对话" i]',
      'button[aria-label*="新对话" i]',
    ],
    tempChatButton: [
      '[data-test-id="temp-chat-button"]',
      'button[aria-label*="Temporary chat" i]',
      'button[aria-label*="临时对话" i]',
      'bard-sidenav button:has([data-mat-icon-name*="incognito" i])',
    ],
    tempChatBanner: [
      ".chat-history.temporary-chat",
      '[data-test-id*="temp-chat-banner" i]',
      '[data-test-id="temporary-chat-indicator"]',
      ".temp-chat-header",
    ],
    toolsDrawerButton: [
      'button[aria-label*="Upload & tools" i]',
      'button[aria-label*="上传和工具" i]',
      "simplified-input-menu button",
      '[data-test-id="toolbox-button"]',
      'button[aria-label*="Tools" i]',
      'button[aria-label*="工具" i]',
    ],
    conversationItem: [
      'conversations-list [data-test-id="conversation"]',
      'gem-nav-list-item[data-test-id="conversation"]',
      'gem-nav-list-item[data-conversation-id]',
      'bard-sidenav [data-test-id="conversation"]',
      'conversations-list a[href*="/app/"]',
      'bard-sidenav a[href*="/app/"]',
      '[data-test-id="conversation-item"]',
    ],
    conversationTitle: [".conversation-title", '[data-test-id="conversation-title"]', "h1.conversation-title"],
    uploadTrigger: [
      'button[aria-label*="Upload & tools" i]',
      'button[aria-label*="上传和工具" i]',
      "simplified-input-menu button",
      'button[aria-label*="Open upload file menu" i]',
      'button[aria-label*="Add files" i]',
      'button[aria-label*="Upload files" i]',
      'button[aria-label*="上传" i]',
      'button[aria-label*="添加文件" i]',
      'uploader button',
      'xap-deferred-uploader button',
      'input-area-v2 button:has([data-mat-icon-name="add"])',
      'input-area-v2 button:has([data-mat-icon-name="add_2"])',
    ],
    uploadLocalMenuItem: [
      '[data-test-id="local-images-files-uploader-button"]',
      '[data-test-id*="local-images-files" i]',
      '[data-test-id*="file-uploader" i]',
      'button[aria-label*="Upload files" i]',
      'button[aria-label*="上传文件" i]',
    ],
    uploadFileInput: [
      'input[data-gemini-mcp-captured-input="1"]',
      'uploader > input[type="file"]',
      'input-container input[type="file"]',
      'uploader input[type="file"]',
      'xap-deferred-uploader input[type="file"]',
      '#composer-area input[type="file"]',
      'form input[type="file"]',
      'input[type="file"]',
    ],
    uploadPreview: [
      "uploader-file-preview",
      ".attachment-preview-wrapper > *",
      ".file-preview",
      '[data-test-id="file-preview"]',
      "cancel-upload-button",
      'uploader-file-preview button[aria-label^="close " i]',
      '.file-preview-container button[aria-label^="close " i]',
      'button[data-test-id="cancel-button"][aria-label*="Remove" i]',
      'button[aria-label*="Remove file" i]',
      'button[aria-label*="移除文件" i]',
      'xap-deferred-uploader [aria-label*="Remove" i]',
      'uploader [aria-label*="Remove" i]',
      'input-area-v2 [aria-label*="Remove file" i]',
      'input-area-v2 [aria-label*="移除" i]',
    ],
    uploadSpinner: [
      "uploader-file-preview mat-progress-spinner",
      "uploader-file-preview .loading-spinner",
      "uploader-file-preview [role='progressbar']",
      "uploader-file-preview [aria-busy='true']",
      "uploader-file-preview-container mat-progress-spinner",
      ".file-preview-container mat-progress-spinner",
      ".file-preview-container .loading-spinner",
      '[data-test-id="upload-spinner"]',
    ],
  };

  const MIC_OR_STOP_RE =
    /\b(stop|microphone|voice|dictate|live|audio|speech)\b|停止|麦克风|语音|实时/i;
  const NON_COMPOSER_SEND_CHROME_SELECTOR = [
    '[role="dialog"]',
    '[role="menu"]',
    '[role="listbox"]',
    "nav",
    "aside",
    "user-query",
    "model-response",
    'section[data-test-id="user-query"]',
    'section[data-test-id="model-response"]',
    '[data-test-id="user-query"]',
    '[data-test-id="model-response"]',
  ].join(", ");
  const COMPOSER_ROOT_SELECTOR =
    '.input-area, .input-area-container, .text-input-field, form, input-container, input-area-v2, #composer-area, [data-test-id="composer"]';
  const ICON_ELEMENT_SELECTOR =
    "mat-icon, .mat-icon, .material-icons, .material-symbols-outlined, .material-symbols-rounded, .google-symbols, [fonticon], [data-mat-icon-name], [svgicon]";
  const NON_SEND_ICON_NAMES = new Set([
    "mic",
    "graphic_eq",
    "stop",
    "stop_circle",
    "add",
    "attach_file",
    "tune",
    "close",
    "menu",
  ]);
  const QUOTA_RE =
    /reached your limit|usage limit|quota|rate limit|too many requests|upgrade to continue|try again later|已达.*上限|额度已用完|配额/i;
  const VERIFICATION_URL_RE =
    /google\.com\/sorry|\/challenge\/|\/recaptcha\/|accounts\.google\.com\/v3\/signin\/challenge/i;
  const LOGIN_HOST_RE = /^(accounts|workspace)\.google\.com$/i;

  const FEATURE_PATTERNS = {
    deep_research: /deep\s*research|深度研究/i,
    create_image: /\b(create\s*images?|imagen|image\s*generation)\b|生成图片|图片/i,
    canvas: /\bcanvas\b|画布/i,
  };
  const ACTIVE_FEATURE_CONTROLS = [
    '[data-test-id="deselect-drawer-item-gem-button"] button',
    'button[data-test-id="deselect-drawer-item-gem-button"]',
    'button[aria-label^="Deselect " i]',
    'button[aria-label^="取消选择" i]',
    'toolbox-drawer button[aria-pressed="true"]',
    ".selected-tool-chip button",
    '[data-test-id="selected-tool-chip"] button',
    '[data-test-id="deselect-drawer-item-gem-button"]',
  ];
  const FEATURE_MENU_OVERLAYS =
    'gem-popover, .cdk-overlay-container [role="menu"], .cdk-overlay-container .mat-mdc-menu-panel, .popover-menu';
  const FEATURE_MENU_ITEMS =
    'gem-menu-item, [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], button';

  // --- Scoped MutationObserver for Chrome Background-Tab Throttling Immunity ---
  let lastDomMutationPerfMs = performance.now();
  let observerInstalled = false;

  function ensureMutationObserver() {
    const root = document.body || document.documentElement;
    if (observerInstalled || !root) return;
    observerInstalled = true;
    lastDomMutationPerfMs = performance.now();
    const observer = new MutationObserver((records) => {
      const hasRelevantMutation =
        !Array.isArray(records) ||
        records.length === 0 ||
        records.some((r) => {
          const target = r?.target;
          const el = target && target.nodeType === 1 ? target : target?.parentElement;
          return !(typeof el?.closest === "function" && el.closest("bard-sidenav, input-area-v2, gem-popover"));
        });
      if (hasRelevantMutation) {
        lastDomMutationPerfMs = performance.now();
      }
    });
    observer.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["aria-busy", "aria-disabled", "disabled", "class", "aria-checked", "aria-expanded"],
    });
  }

  function isVisible(el) {
    if (!el || !el.isConnected || el.getClientRects().length === 0) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function queryFirstVisible(selectors, root = document, accept = () => true) {
    for (const sel of selectors) {
      try {
        const list = root.querySelectorAll(sel);
        for (const el of list) {
          if (isVisible(el) && accept(el)) return el;
        }
      } catch {
        // ignore unsupported pseudo-selectors like :has if any
      }
    }
    return null;
  }

  function hasAnyVisible(selectors, root = document) {
    return queryFirstVisible(selectors, root) !== null;
  }

  function readTurnElements(selectors) {
    const selector = selectors.join(", ");
    return Array.from(document.querySelectorAll(selector))
      .filter((el) => !el.parentElement?.closest(selector));
  }

  function isBackgrounded() {
    try {
      return Boolean(document.hidden || typeof document.hasFocus !== "function" || !document.hasFocus());
    } catch {
      return true;
    }
  }

  let lastAnimNudgePerfMs = -1000;

  function finishHiddenDomAnimations(force = false) {
    if (!isBackgrounded() || typeof document.getAnimations !== "function") return;
    const now = performance.now();
    if (!force && now - lastAnimNudgePerfMs < 200) return;
    lastAnimNudgePerfMs = now;
    try {
      for (const anim of document.getAnimations()) {
        if (!anim || anim.playState === "finished" || anim.playState === "idle") continue;
        const timing =
          anim.effect && typeof anim.effect.getComputedTiming === "function"
            ? anim.effect.getComputedTiming()
            : null;
        if (!timing) continue;
        const iterations = timing.iterations;
        const duration = Number(timing.duration);
        if (
          iterations !== Infinity &&
          Number.isFinite(iterations) &&
          Number.isFinite(duration) &&
          duration >= 0 &&
          duration <= 5000
        ) {
          try {
            anim.finish();
          } catch {
            // ignore non-finishable animations
          }
        }
      }
      if (!hasAnyVisible(SELECTORS.stopButton) && typeof AnimationEvent !== "undefined") {
        document.querySelectorAll("model-response .animating").forEach((el) => {
          el.dispatchEvent(new AnimationEvent("animationend", { bubbles: true }));
        });
      }
    } catch {
      // ignore transient animation errors
    }
  }

  function dispatchCrossWorldEvent(name) {
    if (typeof CustomEvent === "undefined") return;
    if (typeof document !== "undefined" && typeof document.dispatchEvent === "function") {
      document.dispatchEvent(new CustomEvent(name));
      return;
    }
    if (typeof window?.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent(name));
    }
  }

  function nudgeHiddenTimeline(forceAnim = false) {
    if (!isBackgrounded()) return;
    finishHiddenDomAnimations(forceAnim);
    dispatchCrossWorldEvent("__gemini_mcp_tick");
  }

  function unthrottledSleep(ms) {
    if (
      isBackgrounded() &&
      typeof chrome !== "undefined" &&
      chrome.runtime &&
      typeof chrome.runtime.sendMessage === "function"
    ) {
      return new Promise((resolve) => {
        try {
          chrome.runtime.sendMessage({ type: "sw_sleep", ms }, () => {
            void chrome.runtime?.lastError;
            resolve();
          });
        } catch {
          setTimeout(resolve, ms);
        }
      });
    }
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * MutationObserver + Service-Worker-unthrottled UI wait so hidden/occluded
   * background tabs react in milliseconds even after 5+ minutes of occlusion.
   */
  async function waitForUi(read, timeoutMs) {
    nudgeHiddenTimeline();
    const immediate = read();
    if (immediate) return immediate;
    if (timeoutMs <= 0) return null;

    const deadline = Date.now() + timeoutMs;
    return new Promise((resolve) => {
      let settled = false;
      let obs = null;

      const finish = (val) => {
        if (settled) return;
        settled = true;
        if (obs) obs.disconnect();
        resolve(val);
      };

      let checkQueued = false;
      const check = (allowNudge = false) => {
        if (settled) return;
        if (allowNudge) nudgeHiddenTimeline();
        try {
          const val = read();
          if (val) finish(val);
        } catch {
          // ignore transient DOM read errors
        }
      };

      const onMutation = () => {
        if (settled || checkQueued) return;
        checkQueued = true;
        Promise.resolve().then(() => {
          checkQueued = false;
          // Never nudge animations from MutationObserver (prevents animation-finish -> mutation storm)
          check(false);
        });
      };

      const root = document.body || document.documentElement;
      if (root && typeof MutationObserver !== "undefined") {
        obs = new MutationObserver(onMutation);
        obs.observe(root, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: ["aria-busy", "aria-disabled", "disabled", "class", "aria-checked", "aria-expanded"],
        });
      }

      void (async () => {
        while (!settled && Date.now() < deadline) {
          const remaining = deadline - Date.now();
          await unthrottledSleep(Math.min(120, Math.max(20, remaining)));
          check(true);
        }
        if (!settled) {
          let finalVal = null;
          try {
            finalVal = read();
          } catch {
            finalVal = null;
          }
          finish(finalVal || null);
        }
      })();
    });
  }

  function hasSignInTextTrigger() {
    if (hasAnyVisible(SELECTORS.signInTriggers)) return true;
    const buttons = document.querySelectorAll("a, button");
    for (const el of buttons) {
      // Check text BEFORE isVisible() so we never force getComputedStyle/getBoundingClientRect on hundreds of links!
      const t = (el.textContent || "").trim();
      if (!/^(Sign in|登录)$/i.test(t)) continue;
      if (isVisible(el)) return true;
    }
    return false;
  }

  function extractConversationIdFromUrl(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      const appMatch = parsed.pathname.match(/(?:\/u\/\d+)?\/app\/([a-zA-Z0-9_-]{3,})/);
      if (appMatch) return appMatch[1];
      const gemMatch = parsed.pathname.match(/(?:\/u\/\d+)?\/gem\/[^/]+\/([a-zA-Z0-9_-]{3,})/);
      if (gemMatch) return gemMatch[1];
      return null;
    } catch {
      return null;
    }
  }

  function cleanTitle(raw) {
    const cleaned = (raw || "")
      .replace(/\s*[-–|]\s*Google Gemini$/i, "")
      .replace(/^Google Gemini$/i, "")
      .replace(/^Gemini$/i, "")
      .trim();
    return cleaned || null;
  }

  function normalizeText(s) {
    return (s || "")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/\u00a0/g, " ")
      .trim();
  }

  function findVisibleBannerText() {
    for (const sel of SELECTORS.errorBanner) {
      const els = document.querySelectorAll(sel);
      for (const el of els) {
        if (isVisible(el)) {
          const text = (el.textContent || "").replace(/\s+/g, " ").trim();
          if (text) return text;
        }
      }
    }
    return null;
  }

  function findResearchPlanButton(last) {
    if (last === undefined) {
      last = readTurnElements(SELECTORS.modelResponse).at(-1) || null;
    }
    const scopes = [];
    if (last) {
      scopes.push(last);
      if (last.parentElement && typeof last.parentElement.querySelectorAll === "function") {
        scopes.push(last.parentElement);
      }
    }
    if (typeof document !== "undefined" && typeof document.querySelectorAll === "function") {
      scopes.push(document);
    }
    const widgetSelectors = [
      ...SELECTORS.researchPlanButton,
      'deep-research-confirmation-widget [data-test-id="confirm-button"]',
      'deep-research-confirmation-widget button[data-test-id*="confirm" i]',
    ];
    for (const scope of scopes) {
      const direct = queryFirstVisible(widgetSelectors, scope);
      if (direct && !direct.disabled && direct.getAttribute("aria-disabled") !== "true") {
        return direct;
      }
      const btnQuery =
        scope === document
          ? "deep-research-confirmation-widget button, model-response button, response-container button"
          : "button, deep-research-confirmation-widget button";
      const buttons = scope.querySelectorAll(btnQuery);
      for (const btn of buttons) {
        if (!isVisible(btn) || btn.disabled || btn.getAttribute("aria-disabled") === "true") continue;
        const label = [
          btn.getAttribute?.("aria-label") || "",
          btn.innerText || "",
          btn.textContent || "",
        ]
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        if (
          label.length <= 64 &&
          /(?:\bstart\s+research\b|\bconfirm\s+plan\b|开始研究|确认研究计划)/i.test(label)
        ) {
          return btn;
        }
      }
    }
    return null;
  }

  function isTempChatActive() {
    if (hasAnyVisible(SELECTORS.tempChatBanner)) return true;
    const btn = queryFirstVisible(SELECTORS.tempChatButton);
    if (!btn) return false;
    return (
      btn.getAttribute("aria-label")?.trim().toLowerCase() === "turn off temporary chat" ||
      btn.getAttribute("aria-pressed") === "true" ||
      btn.classList.contains("selected") ||
      btn.classList.contains("active")
    );
  }

  function getLastResponseTextLength(last) {
    if (!last) return 0;
    for (const sel of SELECTORS.responseContent) {
      const found = last.querySelector(sel);
      if (found) {
        return (found.textContent || "").trim().length;
      }
    }
    return (last.textContent || "").trim().length;
  }

  function getLastResponseBusy(last, stopVisible) {
    if (!last) return false;
    if (hasAnyVisible(["deep-research-progress", "mat-progress-bar", '[data-test-id="generating-indicator"]'], last)) {
      return true;
    }
    const textLen = getLastResponseTextLength(last);
    const quietMs = performance.now() - lastDomMutationPerfMs;
    // In hidden/occluded background windows, Blink pauses CSS token fade-in (.first-token.animating),
    // which keeps message-content[aria-busy="true"] set even after Stop disappears and text is static.
    if (isBackgrounded() && !stopVisible && textLen > 0 && quietMs >= 1500) {
      return false;
    }
    if (hasAnyVisible(SELECTORS.responseBusy, last)) return true;
    if (textLen === 0 && hasAnyVisible(["chat-loading-animation"], last)) {
      return true;
    }
    return false;
  }

  function inspectSession(streamState) {
    const url = window.location.href;
    const conversationId = extractConversationIdFromUrl(url);
    let host = "";
    try {
      host = new URL(url).hostname;
    } catch {
      host = "";
    }

    if (VERIFICATION_URL_RE.test(url) || hasAnyVisible(SELECTORS.humanVerification)) {
      return {
        status: "needs_human_verification",
        url,
        conversationId,
        title: null,
        currentModel: null,
        actionRequired:
          "Human verification (CAPTCHA / 2FA) detected in Gemini tab. Complete it manually, then call gemini_wait_for_ready.",
      };
    }

    const composerVisible = hasAnyVisible(SELECTORS.composer);
    const accountVisible = hasAnyVisible(SELECTORS.authenticatedAccount);
    const signInVisible =
      LOGIN_HOST_RE.test(host) || (!accountVisible && !composerVisible && hasSignInTextTrigger());

    if (LOGIN_HOST_RE.test(host) || (signInVisible && !accountVisible)) {
      return {
        status: "needs_login",
        url,
        conversationId,
        title: null,
        currentModel: null,
        actionRequired:
          "Please sign in to your Google account in the Gemini tab, then call gemini_wait_for_ready.",
      };
    }

    const modelTrigger = findModelSwitcherTrigger();
    const currentModel = modelTrigger ? (modelTrigger.textContent || "").replace(/\s+/g, " ").trim() || null : null;
    const titleEl = queryFirstVisible(SELECTORS.conversationTitle);
    const title = titleEl
      ? (titleEl.textContent || "").replace(/\s+/g, " ").trim() || null
      : cleanTitle(document.title);

    const { researchPlanVisible, stopVisible, busyVisible, bannerText: banner } =
      streamState || readStreamState();

    let status;
    let actionRequired;
    if (researchPlanVisible) {
      status = "awaiting_research_plan";
      actionRequired =
        "Gemini Deep Research proposed a research plan. Call gemini_poll with action='confirm_research_plan' to start.";
    } else if (stopVisible || busyVisible) {
      status = "generating";
    } else if (banner && QUOTA_RE.test(banner)) {
      status = "quota_limited";
      actionRequired = `Gemini reported a quota or rate limit: "${banner}". Consider switching to a lighter model (e.g. Fast).`;
    } else if (composerVisible) {
      status = "ready";
    } else {
      status = "error";
      actionRequired = "Gemini composer was not found on the current page.";
    }

    return {
      status,
      url,
      conversationId,
      title,
      currentModel,
      temporaryActive: isTempChatActive(),
      ...(actionRequired ? { actionRequired } : {}),
    };
  }

  function readStreamState() {
    const responses = readTurnElements(SELECTORS.modelResponse);
    const last = responses[responses.length - 1] || null;
    const stopVisible = hasAnyVisible(SELECTORS.stopButton);
    return {
      last,
      responseCount: responses.length,
      stopVisible,
      busyVisible: getLastResponseBusy(last, stopVisible),
      researchPlanVisible: findResearchPlanButton(last) !== null,
      bannerText: findVisibleBannerText(),
    };
  }

  function probeStream(streamState = readStreamState()) {
    const { last, bannerText, ...state } = streamState;
    let lastHtml = "";
    let hasImmersiveArtifact = false;
    if (last) {
      let contentEl = last;
      for (const sel of SELECTORS.responseContent) {
        const found = last.querySelector(sel);
        if (found) {
          contentEl = found;
          break;
        }
      }
      lastHtml = contentEl.innerHTML;
      if (!lastHtml.trim() && typeof last.querySelector === "function") {
        const drNode = last.querySelector(
          "immersive-entry-chip, deep-research-immersive-entry-point, deep-research-entry-chip",
        );
        if (drNode) {
          hasImmersiveArtifact = true;
          lastHtml = drNode.innerHTML || drNode.textContent || "immersive";
        }
      }
    }
    if (!lastHtml.trim() && findImmersiveReportPanel()) {
      hasImmersiveArtifact = true;
      lastHtml = "immersive_panel";
    }

    // FNV-1a over the UTF-16 code units of the HTML string.
    let hash = 0x811c9dc5;
    for (let index = 0; index < lastHtml.length; index++) {
      hash = Math.imul(hash ^ lastHtml.charCodeAt(index), 0x01000193);
    }
    return {
      ...state,
      userCount: readTurnElements(SELECTORS.userQuery).length,
      actionBarVisible: last ? hasAnyVisible(SELECTORS.responseActions, last) : false,
      lastHtmlLength: lastHtml.length,
      lastHtmlHash: (hash >>> 0).toString(16).padStart(8, "0"),
      lastHtmlNonEmpty: hasImmersiveArtifact || lastHtml.trim().length > 0,
      bannerText,
      quotaLimited: Boolean(bannerText && QUOTA_RE.test(bannerText)),
      quietElapsedMs: Math.max(0, Math.round(performance.now() - lastDomMutationPerfMs)),
    };
  }

  function unwrapGoogleRedirect(rawHref) {
    try {
      const parsed = new URL(rawHref, window.location.href);
      if (
        (parsed.hostname === "www.google.com" || parsed.hostname === "google.com") &&
        parsed.pathname === "/url"
      ) {
        const q = parsed.searchParams.get("q") || parsed.searchParams.get("url");
        if (q && /^https?:\/\//i.test(q)) return q;
      }
      return parsed.toString();
    } catch {
      return rawHref;
    }
  }

  function extractSources(root, extraRoot = null) {
    const seen = new Set();
    const sources = [];
    const pushAnchor = (a) => {
      const href = unwrapGoogleRedirect(a.getAttribute("href") || "");
      if (!/^https?:\/\//i.test(href)) return;
      let domain = "";
      try {
        domain = new URL(href).hostname;
      } catch {
        return;
      }
      if (
        domain === "gemini.google.com" ||
        domain === "support.google.com" ||
        domain === "accounts.google.com" ||
        domain === "myaccount.google.com"
      ) {
        return;
      }
      if (seen.has(href)) return;
      seen.add(href);
      const title =
        (a.getAttribute("aria-label") || a.getAttribute("title") || a.textContent || "")
          .replace(/\s+/g, " ")
          .trim() || domain;
      sources.push({ title, url: href, domain });
    };

    const roots = extraRoot ? [root, extraRoot] : [root];
    for (const r of roots) {
      if (!r || typeof r.querySelectorAll !== "function") continue;
      const sourceContainers = r.querySelectorAll(
        "sources-carousel, source-footnote, .citation-container, grounding-sources, deep-research-sources, [data-test-id='sources-list']",
      );
      for (const container of sourceContainers) {
        container.querySelectorAll("a[href]").forEach(pushAnchor);
      }
    }
    if (extraRoot && typeof extraRoot.querySelectorAll === "function") {
      extraRoot.querySelectorAll("a[href]").forEach(pushAnchor);
    }
    return sources;
  }

  function extractCanvasFromDocument() {
    const panel = queryFirstVisible(SELECTORS.canvasPanel);
    if (!panel) return undefined;
    const titleEl = panel.querySelector("h1, h2, .canvas-title, [data-test-id='canvas-title']");
    const codeEl = panel.querySelector("pre code, code-editor, .cm-content");
    const contentEl = codeEl || panel.querySelector(".markdown, .canvas-content") || panel;
    const content = (contentEl.textContent || "").trim();
    if (!content) return undefined;
    let language;
    if (codeEl) {
      const cls = codeEl.getAttribute("class") || "";
      const m = cls.match(/language-([a-zA-Z0-9_+#.-]+)/);
      if (m) language = m[1].toLowerCase();
    }
    return {
      title: (titleEl?.textContent || "").replace(/\s+/g, " ").trim() || "Canvas",
      content,
      ...(language ? { language } : {}),
    };
  }

  const MAX_TOTAL_IMAGE_BASE64_CHARS = 10 * 1024 * 1024; // Keep well below 16 MiB WS bridge cap

  async function extractImagesFromResponse(root) {
    const imgs = Array.from(
      root.querySelectorAll("generated-image img, single-image img, message-content img, img[data-test-id='generated-image']"),
    );
    const results = [];
    const seen = new Set();
    let totalBase64Chars = 0;

    function pushImageWithBudget(entry) {
      if (entry.base64) {
        if (totalBase64Chars + entry.base64.length > MAX_TOTAL_IMAGE_BASE64_CHARS) {
          results.push({
            url: entry.url,
            alt: entry.alt,
            width: entry.width,
            height: entry.height,
            extractionError: "exceeds_bridge_payload_limit",
          });
          return;
        }
        totalBase64Chars += entry.base64.length;
      }
      results.push(entry);
    }

    for (const img of imgs) {
      const src = img.currentSrc || img.src || "";
      if (!src || seen.has(src)) continue;
      const isExplicitGenerated = Boolean(
        img.closest("generated-image, single-image") ||
          img.getAttribute("data-test-id") === "generated-image",
      );
      const attrW = Number.parseInt(img.getAttribute("width") || "0", 10) || 0;
      const attrH = Number.parseInt(img.getAttribute("height") || "0", 10) || 0;
      const width = img.naturalWidth || img.width || attrW;
      const height = img.naturalHeight || img.height || attrH;
      if (!isExplicitGenerated && (width < 64 || height < 64)) continue;
      seen.add(src);

      const alt = (img.getAttribute("alt") || "").trim() || undefined;
      if (
        !src.startsWith("data:image/") &&
        (img.complete === false || (img.naturalWidth === 0 && attrW === 0))
      ) {
        results.push({
          url: src,
          alt,
          width,
          height,
          extractionError: "image_not_loaded",
        });
        continue;
      }

      // Strategy 1: data: URL already inline
      if (src.startsWith("data:image/")) {
        const commaIdx = src.indexOf(",");
        const mimeMatch = src.slice(0, commaIdx).match(/^data:(image\/[a-zA-Z0-9.+-]+);base64$/);
        if (mimeMatch && commaIdx > 0) {
          pushImageWithBudget({
            url: src.slice(0, 64),
            alt,
            width,
            height,
            mimeType: mimeMatch[1],
            base64: src.slice(commaIdx + 1),
          });
          continue;
        }
      }

      // Strategy 2: same-origin or blob: fetch
      let extracted = false;
      try {
        const parsed = new URL(src, window.location.href);
        if (parsed.protocol === "blob:" || parsed.origin === window.location.origin) {
          const resp = await fetch(src);
          if (resp.ok) {
            const blob = await resp.blob();
            if (blob.size > Math.floor(MAX_TOTAL_IMAGE_BASE64_CHARS * 0.75)) {
              results.push({
                url: src,
                alt,
                width,
                height,
                extractionError: "exceeds_bridge_payload_limit",
              });
              continue;
            }
            const dataUrl = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result));
              reader.onerror = () => reject(new Error("FileReader failed"));
              reader.readAsDataURL(blob);
            });
            const commaIdx = dataUrl.indexOf(",");
            pushImageWithBudget({
              url: src,
              alt,
              width,
              height,
              mimeType: blob.type || "image/png",
              base64: dataUrl.slice(commaIdx + 1),
            });
            extracted = true;
          }
        }
      } catch {
        // fall through to canvas
      }
      if (extracted) continue;

      // Strategy 3: Canvas drawImage (works when CORS allows or image is untainted)
      try {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL("image/png");
          const commaIdx = dataUrl.indexOf(",");
          pushImageWithBudget({
            url: src,
            alt,
            width,
            height,
            mimeType: "image/png",
            base64: dataUrl.slice(commaIdx + 1),
          });
          extracted = true;
        }
      } catch {
        // Cross-origin tainted canvas
      }

      if (!extracted) {
        results.push({
          url: src,
          alt,
          width,
          height,
          extractionError: "cors_restricted",
        });
      }
    }

    return results;
  }

  function findImmersiveReportPanel() {
    if (typeof document.querySelector !== "function") return null;
    const panelSelectors = [
      "deep-research-immersive-panel",
      "immersive-panel",
      "immersive-editor",
      "extended-response-panel",
      "[data-test-id*='immersive-panel' i]",
      "[data-test-id*='deep-research-panel' i]",
    ];
    for (const sel of panelSelectors) {
      const candidates = typeof document.querySelectorAll === "function"
        ? Array.from(document.querySelectorAll(sel))
        : [document.querySelector(sel)].filter(Boolean);
      for (const p of candidates) {
        if (typeof p.closest === "function" && p.closest("infinite-scroller, bard-sidenav, side-navigation-content")) {
          continue;
        }
        if ((p.textContent || "").trim().length > 80) return p;
        if (p.shadowRoot && (p.shadowRoot.textContent || "").trim().length > 80) {
          return p.shadowRoot.querySelector(".markdown, .immersive-panel-content, article, div") || p;
        }
      }
    }
    if (document.querySelector(".immersives-mode, .immersives-open") && typeof document.querySelectorAll === "function") {
      const outsideBlocks = Array.from(
        document.querySelectorAll(".markdown, .ProseMirror, .ql-editor, .immersive-panel-content, article"),
      ).filter(
        (el) =>
          !(typeof el.closest === "function" &&
            el.closest("infinite-scroller, bard-sidenav, side-navigation-content, input-area-v2, #composer-area")) &&
          (el.textContent || "").trim().length > 120,
      );
      if (outsideBlocks.length > 0) {
        outsideBlocks.sort((a, b) => (b.textContent || "").trim().length - (a.textContent || "").trim().length);
        return outsideBlocks[0];
      }
      for (const el of document.querySelectorAll("*")) {
        if (
          el.shadowRoot &&
          !(typeof el.closest === "function" && el.closest("infinite-scroller, bard-sidenav")) &&
          (el.shadowRoot.textContent || "").trim().length > 120
        ) {
          const inner = el.shadowRoot.querySelector(".markdown, .ProseMirror, article, div");
          if (inner && (inner.textContent || "").trim().length > 120) return inner;
        }
      }
      for (const frame of document.querySelectorAll("iframe")) {
        if (typeof frame.closest === "function" && frame.closest("infinite-scroller, bard-sidenav")) continue;
        const src = frame.getAttribute("src") || "";
        if (/recaptcha|hcaptcha|accounts\.google/i.test(src)) continue;
        try {
          const docBody = frame.contentDocument?.body;
          if (docBody && (docBody.textContent || "").trim().length > 120) return docBody;
        } catch {
          // Cross-origin iframe
        }
      }
    }
    return null;
  }

  async function extractRawTurn(responseIndex, includeThoughts, extractImages) {
    const nodes = readTurnElements(SELECTORS.modelResponse);
    const root = nodes[responseIndex];
    if (!root) {
      return {
        cleanedHtml: "",
        plainText: "",
        codeBlocks: [],
        sources: [],
        images: [],
      };
    }

    const drEntrySelector =
      "immersive-entry-chip, deep-research-immersive-entry-point, deep-research-entry-chip";
    const isDrCompletionText = /completed your research|已完成.*研究/i.test(root.textContent || "");
    const hasDrContext =
      isDrCompletionText ||
      nodes.some(
        (n) =>
          typeof n.querySelector === "function" &&
          n.querySelector(`${drEntrySelector}, deep-research-confirmation-widget`),
      ) ||
      Boolean(
        typeof document.querySelector === "function" &&
          document.querySelector(".immersives-mode, .immersives-open"),
      );
    if (responseIndex === nodes.length - 1 && hasDrContext && !root.querySelector?.(drEntrySelector)) {
      await waitForUi(
        () => Boolean(root.querySelector?.(drEntrySelector) || findImmersiveReportPanel()),
        4000,
      );
    }
    const drTurns = nodes.filter(
      (n) => typeof n.querySelector === "function" && n.querySelector(drEntrySelector),
    );
    const hasDrEntry =
      typeof root.querySelector === "function" && Boolean(root.querySelector(drEntrySelector));
    const isLatestDrTurn =
      (hasDrEntry && drTurns[drTurns.length - 1] === root) ||
      (responseIndex === nodes.length - 1 && (isDrCompletionText || (hasDrContext && Boolean(findImmersiveReportPanel()))));

    let drPanel = null;
    if (isLatestDrTurn && typeof document.querySelector === "function") {
      drPanel = findImmersiveReportPanel();
      if (!drPanel) {
        const drOpenSelectors = [
          'deep-research-immersive-entry-point [data-test-id="open-button"]',
          '[data-test-id="open-button"]',
          "immersive-entry-chip gem-processing-card .container",
          "immersive-entry-chip gem-processing-card",
          "immersive-entry-chip button",
          'immersive-entry-chip [role="button"]',
          "immersive-entry-chip [jslog]",
          "immersive-entry-chip .container",
          "immersive-entry-chip div",
          "deep-research-immersive-entry-point button",
          "deep-research-entry-chip button",
        ];
        let openBtn = null;
        for (const sel of drOpenSelectors) {
          const candidate = root.querySelector(sel);
          if (candidate && !candidate.disabled) {
            openBtn = candidate;
            break;
          }
        }
        const processingCard =
          openBtn?.tagName === "GEM-PROCESSING-CARD"
            ? openBtn
            : typeof openBtn?.closest === "function"
              ? openBtn.closest("gem-processing-card")
              : null;
        const alreadySelected = Boolean(processingCard?.classList?.contains?.("selected"));
        if (!alreadySelected && openBtn) {
          openBtn.click();
          nudgeHiddenTimeline();
        }
        drPanel = await waitForUi(findImmersiveReportPanel, 4500);
        if (!drPanel && alreadySelected && openBtn) {
          openBtn.click();
          nudgeHiddenTimeline();
          drPanel = await waitForUi(findImmersiveReportPanel, 3500);
        }
      }
    }

    // Expand collapsed Gemini 4 model-thoughts before cloning when includeThoughts is requested
    const expandedThoughtBtns = [];
    if (includeThoughts && typeof root.querySelectorAll === "function") {
      const thoughtBtns = root.querySelectorAll(
        'model-thoughts button[data-test-id="thoughts-header-button"], model-thoughts button[aria-expanded="false"], [data-test-id="model-thoughts"] button[aria-expanded="false"]',
      );
      for (const btn of thoughtBtns) {
        if (!isVisible(btn)) continue;
        const ariaExpanded = btn.getAttribute("aria-expanded");
        const label = `${btn.getAttribute("aria-label") || ""} ${btn.textContent || ""}`;
        const thoughtHost =
          typeof btn.closest === "function"
            ? btn.closest("model-thoughts, [data-test-id='model-thoughts']")
            : null;
        const hostText = (thoughtHost?.textContent || "").replace(/\s+/g, " ").trim();
        const isCollapsed =
          ariaExpanded === "false" ||
          /show\s*thinking|显示思路|展开思路/i.test(label) ||
          hostText.length <= label.replace(/\s+/g, " ").trim().length + 4;
        if (isCollapsed) {
          btn.click();
          nudgeHiddenTimeline();
          expandedThoughtBtns.push(btn);
        }
      }
      if (expandedThoughtBtns.length > 0) {
        await waitForUi(() =>
          expandedThoughtBtns.every((btn) => {
            const thoughtHost =
              typeof btn.closest === "function"
                ? btn.closest("model-thoughts, [data-test-id='model-thoughts']")
                : null;
            const hostText = (thoughtHost?.textContent || "").replace(/\s+/g, " ").trim();
            const btnLabel = (btn.textContent || "").replace(/\s+/g, " ").trim();
            return (
              btn.getAttribute("aria-expanded") === "true" ||
              /hide\s*thinking|隐藏思路|收起思路/i.test(btn.getAttribute("aria-label") || "") ||
              hostText.length > btnLabel.length + 20
            );
          }),
        1500);
      }
    }

    const sources = extractSources(root, drPanel);
    const images = extractImages ? await extractImagesFromResponse(root) : [];
    const canvas =
      responseIndex === nodes.length - 1 && !hasDrEntry ? extractCanvasFromDocument() : undefined;

    const clone = root.cloneNode(true);
    if (expandedThoughtBtns.length > 0) {
      for (const btn of expandedThoughtBtns) {
        if (isVisible(btn)) btn.click();
      }
      nudgeHiddenTimeline();
    }

    let thoughts;
    const thoughtPieces = [];
    for (const sel of SELECTORS.responseThoughts) {
      clone.querySelectorAll(sel).forEach((el) => {
        if (includeThoughts) {
          const thoughtClone = el.cloneNode(true);
          thoughtClone
            .querySelectorAll('button, mat-icon, [data-test-id="thoughts-header-button"], .thoughts-header')
            .forEach((n) => n.remove());
          const t = (thoughtClone.textContent || "").trim();
          if (t) thoughtPieces.push(t);
        }
        el.remove();
      });
    }
    if (includeThoughts && thoughtPieces.length > 0) {
      thoughts = thoughtPieces.join("\n\n");
    }

    let contentRoot = clone;
    if (drPanel && (drPanel.textContent || "").trim().length > 0) {
      const panelClone = drPanel.cloneNode(true);
      const mdCandidates = Array.from(
        panelClone.querySelectorAll(
          ".markdown, .ProseMirror, .ql-editor, message-content, .immersive-panel-content, article",
        ),
      );
      mdCandidates.sort(
        (a, b) => (b.textContent || "").trim().length - (a.textContent || "").trim().length,
      );
      contentRoot = mdCandidates[0] || panelClone;
    } else {
      for (const sel of SELECTORS.responseContent) {
        const found = clone.querySelector(sel);
        if (found) {
          contentRoot = found;
          break;
        }
      }
    }

    const stripSelectors = [
      "message-actions",
      "toolbar",
      "immersive-panel-header",
      "immersive-entry-chip",
      "deep-research-immersive-entry-point",
      "deep-research-entry-chip",
      "button",
      "mat-icon",
      ".code-block-decoration button",
      ".citation-container",
      "source-footnote",
      "sources-carousel",
      "grounding-sources",
      "deep-research-sources",
      ".response-footer",
      ".tts-button",
    ];
    for (const sel of stripSelectors) {
      contentRoot.querySelectorAll(sel).forEach((el) => {
        if (!el.closest("pre")) el.remove();
      });
    }

    const codeBlocks = [];
    const customBlocks = Array.from(
      contentRoot.querySelectorAll("code-block, .code-block"),
    ).filter((el) => !el.parentElement?.closest("code-block, .code-block"));
    for (const block of customBlocks) {
      const langEl =
        block.querySelector(".code-block-decoration span") ||
        block.querySelector("[data-test-id='code-language']") ||
        block.querySelector(".language-label");
      const codeEl = block.querySelector("pre code") || block.querySelector("pre");
      if (!codeEl) continue;

      let language = (langEl?.textContent || "").trim().toLowerCase();
      if (!language) {
        const cls = codeEl.getAttribute("class") || "";
        const m = cls.match(/language-([a-zA-Z0-9_+#.-]+)/);
        if (m) language = m[1].toLowerCase();
      }
      const code = (codeEl.textContent || "").replace(/\r\n/g, "\n").replace(/\n$/, "");
      codeBlocks.push({ language, code });

      const pre = document.createElement("pre");
      const codeTag = document.createElement("code");
      if (language) codeTag.className = `language-${language}`;
      codeTag.textContent = code;
      pre.appendChild(codeTag);
      block.replaceWith(pre);
    }

    if (customBlocks.length === 0) {
      contentRoot.querySelectorAll("pre code").forEach((codeEl) => {
        const cls = codeEl.getAttribute("class") || "";
        const m = cls.match(/language-([a-zA-Z0-9_+#.-]+)/);
        const language = m ? m[1].toLowerCase() : "";
        const code = (codeEl.textContent || "").replace(/\r\n/g, "\n").replace(/\n$/, "");
        codeBlocks.push({ language, code });
      });
    }

    const plainText = (contentRoot.innerText || contentRoot.textContent || "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    return {
      cleanedHtml: contentRoot.innerHTML,
      plainText,
      ...(thoughts ? { thoughts } : {}),
      codeBlocks,
      sources,
      ...(canvas ? { canvas } : {}),
      images,
    };
  }

  function extractCleanQueryText(node) {
    const clone = node.cloneNode(true);
    clone
      .querySelectorAll(".cdk-visually-hidden, .screen-reader-user-query-label")
      .forEach((n) => n.remove());
    return (clone.innerText || clone.textContent || "").trim();
  }

  function readUserQueryText(el) {
    const contentNode = el.querySelector(
      'div[data-testid="user-prompt-content"], div[data-testid="user-prompt-bubble"], div.query-content, user-query-content, .query-text',
    );
    if (contentNode) {
      const text = extractCleanQueryText(contentNode);
      if (text) return text;
    }
    return extractCleanQueryText(el);
  }

  async function extractRawConversation(lastNTurns, includeThoughts) {
    const users = readTurnElements(SELECTORS.userQuery).map(readUserQueryText);
    const respCount = readTurnElements(SELECTORS.modelResponse).length;
    const total = Math.max(users.length, respCount);
    const startIdx = Math.max(0, total - lastNTurns);
    const turns = [];

    for (let i = startIdx; i < total; i++) {
      const raw =
        i < respCount
          ? await extractRawTurn(i, includeThoughts, false)
          : { cleanedHtml: "", plainText: "", codeBlocks: [], sources: [], images: [] };
      turns.push({
        index: i,
        userText: users[i] || "",
        raw,
      });
    }
    return turns;
  }

  function isSidebarVisiblyOpen() {
    return hasAnyVisible([
      ...SELECTORS.conversationItem,
      ...SELECTORS.tempChatButton,
      ".mat-drawer-backdrop.mat-drawer-shown",
    ]);
  }

  function extractSidebarConversationInfo(el, baseOrigin) {
    const anchor = el.tagName === "A" ? el : el.querySelector("a[href]");
    let rawHref = anchor?.getAttribute("href") || el.getAttribute("data-conversation-id") || "";
    if (!rawHref && typeof el.querySelector === "function") {
      const childWithAttr = el.querySelector("[data-conversation-id]");
      if (childWithAttr) rawHref = childWithAttr.getAttribute("data-conversation-id") || "";
    }
    if (!rawHref) {
      const jslogs = [el.getAttribute("jslog") || ""];
      if (typeof el.querySelectorAll === "function") {
        el.querySelectorAll("[jslog]").forEach((n) => jslogs.push(n.getAttribute("jslog") || ""));
      }
      for (const jl of jslogs) {
        const m = jl.match(/\["c_([a-zA-Z0-9_-]{3,})"/);
        if (m) {
          rawHref = m[1];
          break;
        }
      }
    }
    let id = "";
    let resolvedUrl = "";
    if (rawHref.startsWith("http://") || rawHref.startsWith("https://")) {
      resolvedUrl = rawHref;
      id = extractConversationIdFromUrl(rawHref) || rawHref;
    } else if (rawHref.startsWith("/")) {
      resolvedUrl = `${baseOrigin}${rawHref}`;
      id = extractConversationIdFromUrl(resolvedUrl) || rawHref;
    } else if (rawHref) {
      id = rawHref.replace(/^c_/, "");
      const pathname = window.location.pathname || "";
      const authPrefixMatch = pathname.match(/^\/u\/\d+/);
      const prefix = authPrefixMatch ? authPrefixMatch[0] : "";
      resolvedUrl = `${baseOrigin}${prefix}/app/${id}`;
    }
    return id ? { id, url: resolvedUrl } : null;
  }

  function ensureSidebarOpen() {
    const items = document.querySelectorAll(SELECTORS.conversationItem.join(", "));
    for (const el of items) {
      if (isVisible(el)) return { open: true, toggled: false };
    }
    const toggle = queryFirstVisible(SELECTORS.sidebarToggle);
    if (toggle) {
      toggle.click();
      nudgeHiddenTimeline();
      return { open: true, toggled: true };
    }
    return { open: false, toggled: false };
  }

  async function startNewChat({ temporary, appUrl, permitNavigation, afterNavigation }) {
    const hasFreshComposer = () =>
      !extractConversationIdFromUrl(window.location.href) &&
      !document.querySelector([...SELECTORS.userQuery, ...SELECTORS.modelResponse].join(", ")) &&
      hasAnyVisible(SELECTORS.composer);
    const findTempButton = () => queryFirstVisible(SELECTORS.tempChatButton);
    let toggledSidebar = false;
    const openSidebar = () => {
      if (toggledSidebar) return true;
      const { open, toggled } = ensureSidebarOpen();
      toggledSidebar = toggled;
      return open;
    };

    try {
      const reuseFreshComposer = temporary && hasFreshComposer() && !isTempChatActive();
      if (!afterNavigation && !reuseFreshComposer) {
        const findNewChat = () => queryFirstVisible(SELECTORS.newChatButton);
        let newChatBtn = findNewChat();
        if (!newChatBtn && openSidebar()) {
          newChatBtn = await waitForUi(findNewChat, 2000);
        }
        if (newChatBtn) {
          newChatBtn.click();
          nudgeHiddenTimeline();
        } else if (!temporary && !isTempChatActive() && appUrl && !permitNavigation) {
          window.location.href = appUrl;
          return { temporaryActive: false };
        }
      }

      if (!temporary && isTempChatActive() &&
        !await waitForUi(() => !isTempChatActive(), 120)) {
        if (!findTempButton()) openSidebar();
        const tempBtn = await waitForUi(() => !isTempChatActive() || findTempButton(), 2000);
        if (tempBtn && tempBtn !== true) {
          tempBtn.click();
          nudgeHiddenTimeline();
        }
      }

      if (!await waitForUi(() => hasFreshComposer() && (temporary || !isTempChatActive()), 2500)) {
        if (permitNavigation && !afterNavigation) {
          return { freshChatNavigationRequired: true };
        }
        throw new Error("Gemini did not confirm a fresh chat.");
      }

      // If reusing /app when a prior aborted upload left stale preview chips or dirty <uploader> state,
      // request a clean reload when navigation is permitted so UploaderComponent resets cleanly.
      if (typeof document.querySelectorAll === "function") {
        const hasStalePreview = Boolean(
          document.querySelector("uploader-file-preview, .attachment-preview-wrapper > *, [data-test-id='file-preview']"),
        );
        if (hasStalePreview && permitNavigation && !afterNavigation) {
          return { freshChatNavigationRequired: true };
        }
        const staleRemoveBtns = document.querySelectorAll(
          'uploader-file-preview button[aria-label^="close " i], .file-preview-container button[aria-label^="close " i], button[aria-label*="Remove file" i]',
        );
        staleRemoveBtns.forEach((btn) => {
          if (typeof btn.click === "function") btn.click();
        });
      }

      if (!temporary) return { temporaryActive: false };

      if (!isTempChatActive() && !findTempButton()) openSidebar();
      const tempBtn = await waitForUi(() => isTempChatActive() || findTempButton(), 4000);
      if (!tempBtn) {
        throw new Error(
          "TEMP_CHAT_UNAVAILABLE: Temporary Chat button was not found on this Gemini App account/UI. Retry with isolation='session' if you want a tracked isolated session instead.",
        );
      }
      if (tempBtn !== true) {
        tempBtn.click();
        nudgeHiddenTimeline();
        await waitForUi(() => hasAnyVisible(SELECTORS.tempChatBanner), 2500);
        if (window.location?.hostname === "gemini.google.com") {
          await unthrottledSleep(750);
        }
      }
      if (!await waitForUi(() => isTempChatActive() && hasFreshComposer(), 5000)) {
        throw new Error(
          "TEMP_CHAT_UNAVAILABLE: Clicked Temporary Chat button, but Temporary Chat mode did not activate.",
        );
      }
      return { temporaryActive: true };
    } finally {
      if ((toggledSidebar && isSidebarVisiblyOpen()) || hasAnyVisible([".mat-drawer-backdrop.mat-drawer-shown"])) {
        queryFirstVisible(SELECTORS.sidebarToggle)?.click();
        nudgeHiddenTimeline();
      }
    }
  }

  async function listConversations(limit, query) {
    const { toggled } = ensureSidebarOpen();
    try {
      await waitForUi(() => queryFirstVisible(SELECTORS.conversationItem), 1500);
      const currentId = extractConversationIdFromUrl(window.location.href);
      const baseOrigin = window.location.origin || new URL(window.location.href).origin;
      const elements = Array.from(document.querySelectorAll(SELECTORS.conversationItem.join(", ")));
      const seen = new Set();
      const results = [];

      for (const el of elements) {
        if (!isVisible(el)) continue;
        const info = extractSidebarConversationInfo(el, baseOrigin);
        if (!info || seen.has(info.id)) continue;
        seen.add(info.id);

        const titleNode =
          typeof el.querySelector === "function"
            ? el.querySelector(".conversation-title, [data-test-id='conversation-title']")
            : null;
        const title =
          ((titleNode || el).textContent || "").replace(/\s+/g, " ").trim() || "(Untitled)";
        const pinned =
          el.getAttribute("data-pinned") === "true" ||
          Boolean(
            typeof el.querySelector === "function" &&
              el.querySelector('[data-mat-icon-name="push_pin"], [aria-label*="Pinned" i]'),
          );
        const active =
          (currentId !== null && info.id === currentId) ||
          el.getAttribute("aria-current") === "page" ||
          el.classList.contains("selected") ||
          el.classList.contains("active");

        results.push({ id: info.id, title, url: info.url, pinned, active });
      }

      const filter = (query || "").trim().toLowerCase();
      const filtered = filter
        ? results.filter(
            (item) =>
              item.title.toLowerCase().includes(filter) || item.id.toLowerCase().includes(filter),
          )
        : results;
      return filtered.slice(0, limit);
    } finally {
      if ((toggled && isSidebarVisiblyOpen()) || hasAnyVisible([".mat-drawer-backdrop.mat-drawer-shown"])) {
        queryFirstVisible(SELECTORS.sidebarToggle)?.click();
        nudgeHiddenTimeline();
      }
    }
  }

  async function clickConversationLink(targetId) {
    if (!targetId) return { navigated: false };
    const normalizedTarget = String(targetId).replace(/^c_/, "");
    const { toggled } = ensureSidebarOpen();
    try {
      await waitForUi(() => queryFirstVisible(SELECTORS.conversationItem), 1500);
      const baseOrigin = window.location.origin || new URL(window.location.href).origin;
      const elements = Array.from(document.querySelectorAll(SELECTORS.conversationItem.join(", ")));
      for (const el of elements) {
        if (!isVisible(el)) continue;
        const info = extractSidebarConversationInfo(el, baseOrigin);
        if (!info || info.id !== normalizedTarget) continue;
        const clickable =
          typeof el.matches === "function" && el.matches('a, button, [role="button"]')
            ? el
            : (typeof el.querySelector === "function" &&
                el.querySelector('a, button, [role="button"]')) ||
              el;
        clickable.click();
        nudgeHiddenTimeline();
        const navigated = Boolean(
          await waitForUi(
            () =>
              extractConversationIdFromUrl(window.location.href) === normalizedTarget &&
              hasAnyVisible([...SELECTORS.userQuery, ...SELECTORS.modelResponse, ...SELECTORS.composer]),
            4000,
          ),
        );
        return { navigated };
      }
      return { navigated: false };
    } finally {
      if ((toggled && isSidebarVisiblyOpen()) || hasAnyVisible([".mat-drawer-backdrop.mat-drawer-shown"])) {
        queryFirstVisible(SELECTORS.sidebarToggle)?.click();
        nudgeHiddenTimeline();
      }
    }
  }

  function readIndexedModelOptions(overlay) {
    const items = Array.from(overlay.querySelectorAll(SELECTORS.modelMenuItem.join(", ")));
    const options = [];
    items.forEach((el, domIndex) => {
      if (!isVisible(el)) return;
      const lines = (el.textContent || "")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) return;

      const titleEl =
        el.querySelector("[data-test-id='model-name']") ||
        el.querySelector(".mode-title, .model-title, strong, h3");
      const descEl =
        el.querySelector("[data-test-id='model-description']") ||
        el.querySelector(".mode-description, .model-description, small");

      const label = (titleEl?.textContent || lines[0]).replace(/\s+/g, " ").trim();
      const description =
        descEl?.textContent?.replace(/\s+/g, " ").trim() ||
        (lines.length > 1 ? lines.slice(1).join(" ") : undefined);

      const selected =
        el.getAttribute("aria-checked") === "true" ||
        el.getAttribute("aria-selected") === "true" ||
        el.classList.contains("is-selected") ||
        el.classList.contains("selected") ||
        Boolean(el.querySelector('[data-mat-icon-name="check"], [data-test-id="selected-icon"]'));

      const disabled =
        el.getAttribute("aria-disabled") === "true" ||
        el.disabled === true ||
        el.classList.contains("disabled");

      options.push({ domIndex, el, label, ...(description ? { description } : {}), selected, disabled });
    });
    return options;
  }

  function findModelSwitcherTrigger() {
    return queryFirstVisible(SELECTORS.modelSwitcherTrigger, document, (el) =>
      !(typeof el.closest === "function" &&
        el.closest("bard-sidenav, conversations-list, side-navigation-content")),
    );
  }

  async function openModelOverlay() {
    let trigger = await waitForUi(findModelSwitcherTrigger, 22000);
    if (!trigger) {
      throw new Error("Model switcher button was not found on the current Gemini page.");
    }
    const hasModelOptions = (menu) => Boolean(menu && readIndexedModelOptions(menu).length > 0);
    const readControlledMenu = () => {
      const id = trigger.getAttribute("aria-controls");
      const menu = id && document.getElementById(id);
      return hasModelOptions(menu) ? menu : null;
    };
    const readMenu = () => {
      const controlled = readControlledMenu();
      if (controlled) return controlled;
      for (const sel of SELECTORS.modelMenuOverlay) {
        for (const el of document.querySelectorAll(sel)) {
          if (hasModelOptions(el)) return el;
        }
      }
      return null;
    };
    const openMenu = readControlledMenu() ||
      (trigger.getAttribute("aria-expanded") === "true" || trigger.classList.contains("pressed")
        ? readMenu()
        : null);
    if (openMenu) return { trigger, overlay: openMenu };
    trigger.click();
    nudgeHiddenTimeline();
    let overlay = await waitForUi(readMenu, 2000);
    if (!overlay) {
      trigger = findModelSwitcherTrigger() || trigger;
      trigger.click();
      nudgeHiddenTimeline();
      overlay = await waitForUi(readMenu, 2500);
    }
    if (overlay) return { trigger, overlay };
    throw new Error("Model switcher menu overlay did not open.");
  }

  function closeOverlayEscape() {
    const backdrop =
      typeof document.querySelector === "function"
        ? document.querySelector(".cdk-overlay-backdrop.cdk-overlay-backdrop-showing")
        : null;
    if (backdrop && typeof backdrop.click === "function") {
      backdrop.click();
    }
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    document.body?.dispatchEvent?.(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  }

  async function closeModelOverlay(trigger, overlay) {
    const isMenuStillOpen = () =>
      Boolean(
        (overlay && (isVisible(overlay) || readIndexedModelOptions(overlay).length > 0)) ||
          (typeof document.querySelector === "function" &&
            document.querySelector(".cdk-overlay-backdrop.cdk-overlay-backdrop-showing")),
      );
    if (!isMenuStillOpen()) return;
    closeOverlayEscape();
    nudgeHiddenTimeline();
    if (await waitForUi(() => !isMenuStillOpen(), 600)) return;
    if (trigger && (trigger.getAttribute("aria-expanded") === "true" || trigger.classList.contains("pressed") || isMenuStillOpen())) {
      trigger.click();
      nudgeHiddenTimeline();
      await waitForUi(() => !isMenuStillOpen(), 800);
    }
    if (isMenuStillOpen()) {
      closeOverlayEscape();
      nudgeHiddenTimeline();
      await waitForUi(() => !isMenuStillOpen(), 500);
    }
  }

  async function listModels() {
    const { trigger, overlay } = await openModelOverlay();
    try {
      const triggerLabel = (trigger.textContent || "").replace(/\s+/g, " ").trim();
      const indexed = readIndexedModelOptions(overlay);
      const models = indexed.map(({ label, description, selected, disabled }) => ({
        label,
        ...(description ? { description } : {}),
        selected,
        disabled,
      }));
      const selectedFromMenu = models.find((m) => m.selected)?.label || null;
      return { currentModel: selectedFromMenu || triggerLabel || null, models };
    } finally {
      await closeModelOverlay(trigger, overlay);
    }
  }

  const MODEL_ALIASES = {
    "gemini-4-carbon": ["carbon", "code & complex work"],
    "4-carbon": ["carbon", "code & complex work"],
    "4 carbon": ["carbon", "code & complex work"],
    "gemini-4-argon": ["carbon", "argon", "code & complex work"],
    "4-argon": ["carbon", "argon", "code & complex work"],
    "4 argon": ["carbon", "argon", "code & complex work"],
    argon: ["carbon", "argon", "code & complex work"],
    "gemini-4-neon": ["neon", "deeper analysis"],
    "4-neon": ["neon", "deeper analysis"],
    "4 neon": ["neon", "deeper analysis"],
    "gemini-3.1-pro": ["neon", "deeper analysis", "pro"],
    "3.1-pro": ["neon", "deeper analysis", "pro"],
    "gemini-4-hydrogen": ["hydrogen", "everyday help"],
    "4-hydrogen": ["hydrogen", "everyday help"],
    "4 hydrogen": ["hydrogen", "everyday help"],
    "gemini-3.6-flash": ["hydrogen", "everyday help", "fast"],
    "gemini-auto": ["auto"],
  };

  function resolveModelQueryCandidates(requestedModel) {
    const raw = (requestedModel || "").trim().toLowerCase();
    if (!raw) return [];
    const stripped = raw.replace(/-(?:thinking(?:-(?:high|medium|low))?|high|medium|low|xhigh)$/i, "");
    const aliasTerms = MODEL_ALIASES[raw] || MODEL_ALIASES[stripped] || [];
    return Array.from(new Set([raw, ...(stripped !== raw ? [stripped] : []), ...aliasTerms]));
  }

  async function selectModel(requestedModel) {
    const query = (requestedModel || "").trim().toLowerCase();
    if (!query) throw new Error("Model name must be non-empty.");
    const queryCandidates = resolveModelQueryCandidates(requestedModel);
    const { trigger, overlay } = await openModelOverlay();
    const previousModel = (trigger.textContent || "").replace(/\s+/g, " ").trim() || null;
    const options = readIndexedModelOptions(overlay);

    const exact = options.filter((o) => o.label.toLowerCase() === query);
    const directPartial =
      exact.length > 0
        ? exact
        : options.filter(
            (o) =>
              o.label.toLowerCase().includes(query) ||
              (o.description && o.description.toLowerCase().includes(query)),
          );
    const matches =
      directPartial.length > 0
        ? directPartial
        : options.filter((o) => {
            const hay = `${o.label} ${o.description || ""}`.toLowerCase();
            return queryCandidates.some((c) => hay.includes(c));
          });

    if (matches.length === 0) {
      await closeModelOverlay(trigger, overlay);
      throw new Error(
        `Model "${requestedModel}" not found. Available models: ${options.map((o) => o.label).join(", ") || "(none)"}`,
      );
    }
    if (matches.length > 1) {
      await closeModelOverlay(trigger, overlay);
      throw new Error(
        `Model "${requestedModel}" matched multiple options (${matches.map((m) => m.label).join(", ")}).`,
      );
    }

    const match = matches[0];
    if (match.disabled) {
      await closeModelOverlay(trigger, overlay);
      throw new Error(`Model "${match.label}" is currently disabled/unavailable in Gemini App.`);
    }
    if (match.selected) {
      match.el.click();
      nudgeHiddenTimeline();
      await waitForUi(() => !isVisible(overlay) && readIndexedModelOptions(overlay).length === 0, 500);
      await closeModelOverlay(trigger, overlay);
      return { previousModel, selectedModel: match.label };
    }

    match.el.click();
    nudgeHiddenTimeline();

    const expectedLower = match.label.toLowerCase();
    const triggerMatchesSelection = () => {
      const rawText = (trigger.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
      const strippedText = rawText.replace(/^gemini\s*/, "").trim();
      const ariaLabel = (trigger.getAttribute("aria-label") || "").toLowerCase();
      const ariaCurrent = ariaLabel.includes("currently ")
        ? ariaLabel.split("currently ").pop()?.trim() || ""
        : "";
      for (const candidate of [rawText, strippedText, ariaCurrent]) {
        if (
          candidate.length >= 2 &&
          (candidate === expectedLower ||
            candidate.includes(expectedLower) ||
            expectedLower.includes(candidate))
        ) {
          return true;
        }
      }
      return false;
    };

    let confirmed = Boolean(await waitForUi(triggerMatchesSelection, 2500));
    if (!confirmed) {
      const { trigger: verifyTrigger, overlay: verifyOverlay } = await openModelOverlay();
      try {
        confirmed = readIndexedModelOptions(verifyOverlay).some(
          (opt) => opt.label.toLowerCase() === expectedLower && opt.selected,
        );
      } finally {
        await closeModelOverlay(verifyTrigger, verifyOverlay);
      }
    }
    if (!confirmed) {
      throw new Error(`Clicked model "${match.label}", but Gemini App did not confirm the selection.`);
    }
    // Wait briefly for Angular CDK to auto-close the menu after item click so we never click trigger twice and re-open it!
    await waitForUi(() => !isVisible(overlay) && readIndexedModelOptions(overlay).length === 0, 500);
    await closeModelOverlay(trigger, overlay);
    return { previousModel, selectedModel: match.label };
  }

  function readActiveFeatureControls() {
    const controls = [];
    for (const selector of ACTIVE_FEATURE_CONTROLS) {
      for (const el of document.querySelectorAll(selector)) {
        if (isVisible(el) && !controls.some((control) => el.contains(control))) {
          controls.push(el);
        }
      }
    }
    return controls;
  }

  function featureControlLabel(el) {
    return normalizeText((el.getAttribute("aria-label") || "") + " " + (el.textContent || ""));
  }

  function readVisibleFeatureMenuItems() {
    const seen = new Set();
    const items = [];
    for (const overlay of document.querySelectorAll(FEATURE_MENU_OVERLAYS)) {
      for (const item of overlay.querySelectorAll(FEATURE_MENU_ITEMS)) {
        if (!seen.has(item) && isVisible(item)) {
          seen.add(item);
          items.push(item);
        }
      }
    }
    return items;
  }

  async function setFeature(feature) {
    const activeControls = readActiveFeatureControls();
    const isDefault = !feature || feature === "default";
    const pattern = FEATURE_PATTERNS[feature];
    if (!isDefault && !pattern) {
      throw new Error(`Unsupported feature "${feature}".`);
    }
    const matchesFeature = (el) => pattern.test(featureControlLabel(el));
    if (!isDefault && activeControls.some(matchesFeature)) {
      return { feature, activated: true };
    }
    for (const control of activeControls) {
      if (isVisible(control)) {
        control.click();
        nudgeHiddenTimeline();
      }
    }
    if (isDefault) return { feature: "default", activated: true };
    if (activeControls.length > 0) await unthrottledSleep(120);

    const directBtns = Array.from(
      document.querySelectorAll("toolbox-drawer button, [data-test-id='feature-chip'], button[data-feature], #composer-area button"),
    );
    const direct = directBtns.find((btn) =>
      isVisible(btn) && !activeControls.includes(btn) && matchesFeature(btn),
    );
    if (direct) {
      if (direct.getAttribute("aria-pressed") !== "true") {
        direct.click();
        nudgeHiddenTimeline();
        await unthrottledSleep(120);
      }
      return { feature, activated: true };
    }

    const toolsBtn = queryFirstVisible(SELECTORS.toolsDrawerButton);
    if (toolsBtn) {
      toolsBtn.click();
      nudgeHiddenTimeline();
      const match = await waitForUi(() => {
        const items = readVisibleFeatureMenuItems();
        const featureItem = items.find(matchesFeature);
        if (featureItem) return { item: featureItem, submenu: false };
        const more = items.find((el) => /\bmore\s*tools\b|更多工具/i.test(featureControlLabel(el)));
        return more ? { item: more, submenu: true } : null;
      }, 2500);
      let item = match?.item;
      if (match?.submenu) {
        match.item.click();
        nudgeHiddenTimeline();
        item = await waitForUi(() => readVisibleFeatureMenuItems().find(matchesFeature), 2500);
      }
      if (item) {
        item.click();
        nudgeHiddenTimeline();
        await unthrottledSleep(150);
        return { feature, activated: true };
      }
    }

    closeOverlayEscape();
    throw new Error(
      `Feature "${feature}" control was not found on the current Gemini page.`,
    );
  }

  function base64ToUint8Array(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  async function uploadFiles(preparedFiles) {
    if (!Array.isArray(preparedFiles) || preparedFiles.length === 0) return { uploaded: 0 };

    const isLiveGeminiHost = window.location?.hostname === "gemini.google.com";
    const fileBytes = preparedFiles.map((f) => ({
      name: f.name,
      mimeType: f.mimeType || "application/octet-stream",
      bytes: base64ToUint8Array(f.base64),
    }));
    const makeDataTransfer = () => {
      const dt = new DataTransfer();
      for (const f of fileBytes) {
        dt.items.add(new File([f.bytes], f.name, { type: f.mimeType }));
      }
      return dt;
    };

    const imageBatch = preparedFiles.every(f => f.mimeType?.toLowerCase().startsWith("image/"));
    if (imageBatch && isLiveGeminiHost && document.readyState) {
      dispatchCrossWorldEvent("__gemini_mcp_image_begin");
      await waitForUi(() => document.readyState === "complete" && findModelSwitcherTrigger(), 7000);
      await unthrottledSleep(900);
    }
    const readUploadPreviews = () => {
      const live = imageBatch && queryFirstVisible(SELECTORS.composer);
      const scope = live && (live.closest?.(".text-input-field") || live.closest?.("#composer-area") || live.closest?.("input-area-v2") || live.closest?.("input-container"));
      const container = scope || document;
      const raw = Array.from(container.querySelectorAll(SELECTORS.uploadPreview.join(", ")));
      if (imageBatch) {
        // Gemini groups several tiles in one wrapper. Count distinct cards,
        // then use one remove button per image when the cards have no names.
        const cards = Array.from(container.querySelectorAll('uploader-file-preview, .file-preview, [data-test-id="file-preview"], .file-preview-container, .attachment-preview-wrapper > *'));
        const leaves = cards.filter(el => !cards.some(other => other !== el && el.contains(other)));
        const remove = Array.from(container.querySelectorAll('button[aria-label*="移除附件"], button[aria-label*="Remove attachment" i], [role="button"][aria-label*="移除附件"], [role="button"][aria-label*="Remove attachment" i]'));
        if (remove.length > leaves.length) return remove.map(el => ({el, label: el.getAttribute("aria-label") || ""}));
        if (leaves.length) raw.splice(0, raw.length, ...leaves);
      }
      const topLevel = raw.filter(
        (el, _, arr) => !arr.some((other) => other !== el && typeof other.contains === "function" && other.contains(el)),
      );
      return topLevel.map((el) => {
        const parts = [
          el.getAttribute("aria-label") || "",
          el.getAttribute("title") || "",
          el.textContent || "",
        ];
        if (typeof el.querySelectorAll === "function") {
          el.querySelectorAll("[aria-label], [title]").forEach((child) => {
            parts.push(child.getAttribute("aria-label") || "", child.getAttribute("title") || "");
          });
        }
        return { el, label: parts.join(" ").replace(/\s+/g, " ").trim() };
      });
    };

    const countCompletedScottyUploads = () => {
      if (typeof performance?.getEntriesByType !== "function") return 0;
      return performance
        .getEntriesByType("resource")
        .filter((r) => typeof r.name === "string" && r.name.includes("google.com/upload/") && r.name.includes("upload_id="))
        .length;
    };
    if (isLiveGeminiHost && typeof performance?.clearResourceTimings === "function") {
      try {
        performance.clearResourceTimings();
      } catch {
        // ignore
      }
    }
    const initialScottyUploads = isLiveGeminiHost ? countCompletedScottyUploads() : 0;
    const initialPreviewCount = readUploadPreviews().length;
    const expectedNames = preparedFiles.map((f) => f.name.toLowerCase());
    const initialBanner = imageBatch ? findVisibleBannerText() : null;
    const hasUploadError = () => {
      const banner = findVisibleBannerText();
      return Boolean(banner && (banner !== initialBanner || /failed|error|失败|错误/i.test(banner)));
    };
    const arePreviewsConfirmed = () => {
      const current = readUploadPreviews();
      if (imageBatch) {
        if (initialPreviewCount || current.length !== expectedNames.length) return false;
        for (const {el} of current) {
          const thumb = el.querySelector?.('img[loading="lazy"]');
          if (thumb && thumb.loading === "lazy") thumb.loading = "eager";
        }
        const pending = [...expectedNames];
        for (const {el, label} of current) {
          const text = label.toLowerCase();
          const index = pending.findIndex(n => text.includes(n) ||
            (n.length > 20 && text.includes(n.slice(0, 16)) && !/\.(?:jpe?g|webp|png|gif|avif|bmp)\b/i.test(text)));
          if (index >= 0) { pending.splice(index, 1); continue; }
          // Reject mismatched named files; an anonymous tile needs positive UI evidence.
          if (/\.(?:jpe?g|webp|png|gif|avif|bmp|pdf|txt)\b/i.test(text)) return false;
          if (!/(?:移除附件|移除文件|编辑图片|remove (?:attachment|file)|edit image)/i.test(text) &&
              !el.querySelector?.('img[src^="blob:"], img[src^="data:image/"]')) return false;
        }
        return true;
      }
      if (current.length < initialPreviewCount + expectedNames.length) return false;
      const joined = current.map((p) => p.label.toLowerCase()).join(" | ");
      return expectedNames.every((n) => {
        const stem = n.replace(/\.[^.]+$/, "");
        return (
          joined.includes(n) ||
          (stem.length >= 2 && joined.includes(stem)) ||
          (n.length > 20 && joined.includes(n.slice(0, 16)))
        );
      });
    };

    const assignToInput = (input) => {
      try {
        input.value = "";
      } catch {
        // ignore
      }
      input.files = makeDataTransfer().files;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      if (input.getAttribute("data-gemini-mcp-temp-attached") === "1") {
        input.removeAttribute("data-gemini-mcp-temp-attached");
        input.removeAttribute("data-gemini-mcp-captured-input");
        input.remove();
      }
    };

    const allMedia = preparedFiles.every(
      (f) =>
        /^(image|video)\//i.test(f.mimeType || "") ||
        /\.(png|jpe?g|gif|webp|bmp|svg|mp4|webm|mov)$/i.test(f.name || ""),
    );
    const pickBestFileInput = () => {
      const captured = document.querySelector?.('input[data-gemini-mcp-captured-input="1"]');
      if (captured) return captured;
      const directUploaderInputs = Array.from(
        document.querySelectorAll('uploader > input[type="file"]'),
      );
      if (directUploaderInputs.length > 0) {
        if (allMedia) {
          const mediaMatches = directUploaderInputs.filter((i) => /image|video/i.test(i.getAttribute("accept") || ""));
          return mediaMatches[mediaMatches.length - 1] || directUploaderInputs[directUploaderInputs.length - 1];
        }
        const docMatches = directUploaderInputs.filter(
          (i) => !/^(image\/\*,\s*video\/\*|image\/\*)$/i.test((i.getAttribute("accept") || "").trim()),
        );
        return docMatches[docMatches.length - 1] || directUploaderInputs[directUploaderInputs.length - 1];
      }
      for (const sel of SELECTORS.uploadFileInput) {
        const candidates = Array.from(document.querySelectorAll(sel));
        const nonDead = candidates.find(
          (i) => !(typeof i.closest === "function" && i.closest("images-files-uploader")),
        );
        if (nonDead) return nonDead;
        if (!isLiveGeminiHost && candidates[0]) return candidates[0];
      }
      return null;
    };

    const isToolsMenuOpen = () => {
      const candidates = document.querySelectorAll(
        'gem-popover menu, gem-popover gem-menu-item, gem-popover [role="menuitem"], gem-popover [role="menuitemcheckbox"], .cdk-overlay-container [role="menuitem"], .cdk-overlay-container [role="menuitemcheckbox"]',
      );
      for (const el of candidates) {
        if (!isVisible(el)) continue;
        if (
          el.getAttribute("role") === "menuitemradio" ||
          (typeof el.querySelector === "function" &&
            el.querySelector('[role="menuitemradio"], [data-test-id^="bard-mode-option-"]'))
        ) {
          continue;
        }
        return true;
      }
      return false;
    };

    const closeOpenToolsMenu = (btn) => {
      if (isToolsMenuOpen()) {
        (btn || queryFirstVisible(SELECTORS.toolsDrawerButton))?.click();
      } else {
        closeOverlayEscape();
      }
      nudgeHiddenTimeline();
    };

    const root = document.documentElement;
    const hasMainHook = root?.getAttribute("data-gemini-mcp-hook-ready") === "1";
    const triggerMainUpload = (mode) => {
      if (!hasMainHook || !root) return false;
      root.removeAttribute("data-gemini-mcp-upload-ok");
      root.setAttribute("data-gemini-mcp-upload-mode", mode);
      // Document capture handles the command. Do not bubble to an older
      // window listener or retry if the first handler consumed the mode.
      const evtInit = { bubbles: false, composed: true };
      root.dispatchEvent?.(new CustomEvent("__gemini_mcp_upload_files", evtInit));
      if (root.getAttribute("data-gemini-mcp-upload-mode") === mode) {
        window.dispatchEvent(new CustomEvent("__gemini_mcp_upload_files"));
      }
      return Boolean(root.getAttribute("data-gemini-mcp-upload-ok"));
    };

    // Gemini 4 lazily mounts the active composer's <uploader> inside <simplified-input-menu> only while
    // Upload & tools is open. Always open it on upload (even if stale <uploader> inputs from a prior SPA
    // route still exist in the DOM) so we attach to the live composer's UploaderComponent!
    let openedToolsBtn = null;
    const editor = imageBatch && queryFirstVisible(SELECTORS.composer);
    const activeArea = editor && editor.closest?.("input-area-v2, input-container, #composer-area");
    const imageEditor = activeArea && typeof ClipboardEvent === "function" && editor;
    if (!imageEditor && document.querySelector?.("simplified-input-menu")) {
      const toolsBtn = queryFirstVisible(SELECTORS.toolsDrawerButton);
      if (toolsBtn) {
        openedToolsBtn = toolsBtn;
        const prevInputCount = document.querySelectorAll('uploader > input[type="file"]').length;
        if (!isToolsMenuOpen()) {
          toolsBtn.click();
          nudgeHiddenTimeline();
        }
        const mounted = await waitForUi(
          () =>
            document.querySelectorAll('uploader > input[type="file"]').length > prevInputCount ||
            (isToolsMenuOpen() && document.querySelectorAll('uploader > input[type="file"]').length > 0),
          1500,
        );
        if (!mounted && !isToolsMenuOpen()) {
          toolsBtn.click();
          nudgeHiddenTimeline();
          await waitForUi(
            () => document.querySelectorAll('uploader > input[type="file"]').length > 0,
            2000,
          );
        }
      }
    }

    try {
      if (imageBatch && initialPreviewCount) throw new Error("Existing image previews in composer; refusing to mix attachments.");
      let attached = false;
      // Once a batch is dispatched, a missing filename or a slow thumbnail is
      // not evidence that the upload failed. Never replay it on another input.
      const canSend = () => !(imageBatch && attached) && !arePreviewsConfirmed();
      if (imageEditor) {
        placeSelectionInEditor(imageEditor, false);
        await nextUnthrottledTick();
        const handled = !imageEditor.dispatchEvent(new ClipboardEvent("paste", {
          clipboardData: makeDataTransfer(), bubbles: true, cancelable: true, composed: true,
        }));
        attached = handled || Boolean(await waitForUi(() => readUploadPreviews().length ||
          document.querySelector(SELECTORS.uploadSpinner.join(", ")) ||
          countCompletedScottyUploads() > initialScottyUploads, 1500));
      }
      if (!attached && hasMainHook) {
        // Primary live path: construct File & DataTransfer directly in MAIN world (bypassing Blink Isolated World boundary)
        if (triggerMainUpload("input")) {
          attached = true;
          await waitForUi(arePreviewsConfirmed, 3500);
        }
        if (canSend() && triggerMainUpload("drop")) {
          attached = true;
          await waitForUi(arePreviewsConfirmed, 3500);
        }
      }

      const directInput = canSend() ? pickBestFileInput() : null;
      if (directInput) {
        assignToInput(directInput);
        attached = true;
        await waitForUi(arePreviewsConfirmed, isLiveGeminiHost ? 4000 : 600);
      }

      // Strategy 2: Silently click Gemini's "+" upload trigger + "Upload files" while
      // MAIN-world page-awake.js intercepts HTMLInputElement.prototype.click (zero OS dialog!)
      if (canSend() && hasMainHook) {
        const trigger = queryFirstVisible(SELECTORS.uploadTrigger);
        if (trigger) {
          root.setAttribute("data-gemini-mcp-intercept-file", "1");
          try {
            if (!isToolsMenuOpen()) {
              openedToolsBtn = openedToolsBtn || trigger;
              trigger.click();
              nudgeHiddenTimeline();
              await unthrottledSleep(180);
            }

            let localItem = queryFirstVisible(SELECTORS.uploadLocalMenuItem);
            if (!localItem) {
              const menuCandidates = Array.from(
                document.querySelectorAll(
                  'gem-popover gem-menu-item, gem-popover [role="menuitem"], gem-popover button, ' +
                  '.cdk-overlay-container gem-menu-item, .cdk-overlay-container [role="menuitem"], ' +
                  '.cdk-overlay-container button, menu button',
                ),
              );
              localItem =
                menuCandidates.find(
                  (el) =>
                    isVisible(el) &&
                    /upload\s*files?|local|上传文件|本地文件/i.test(
                      `${el.getAttribute("aria-label") || ""} ${el.textContent || ""}`,
                    ),
                ) || null;
            }
            if (localItem) {
              localItem.click();
              nudgeHiddenTimeline();
              await unthrottledSleep(180);
            }

            const captured = await waitForUi(() => pickBestFileInput(), 1500);
            if (captured) {
              if (!triggerMainUpload("input")) {
                assignToInput(captured);
              }
              attached = true;
              await waitForUi(arePreviewsConfirmed, isLiveGeminiHost ? 4500 : 600);
            }
          } finally {
            root.removeAttribute("data-gemini-mcp-intercept-file");
          }
        }
      }

      // Strategy 3: Clipboard paste + fresh-DataTransfer drag-and-drop fallback
      if (canSend()) {
        const composer = queryFirstVisible(SELECTORS.composer);
        if (composer && typeof ClipboardEvent !== "undefined") {
          composer.dispatchEvent(
            new ClipboardEvent("paste", {
              clipboardData: makeDataTransfer(),
              bubbles: true,
              cancelable: true,
            }),
          );
          attached = true;
          await waitForUi(arePreviewsConfirmed, isLiveGeminiHost ? 2000 : 300);
        }
      }

      if (canSend() && typeof DragEvent !== "undefined") {
        if (!triggerMainUpload("drop")) {
          const dropTarget =
            document.querySelector?.("[xapfileselectordropzone]") ||
            document.querySelector?.(".text-input-field") ||
            document.querySelector?.("xap-deferred-uploader") ||
            document.querySelector?.("uploader") ||
            document.querySelector?.("input-area-v2") ||
            queryFirstVisible(SELECTORS.composer);
          if (dropTarget) {
            for (const evtName of ["dragenter", "dragover"]) {
              dropTarget.dispatchEvent(
                new DragEvent(evtName, {
                  dataTransfer: makeDataTransfer(),
                  bubbles: true,
                  cancelable: true,
                }),
              );
            }
            await nextUnthrottledTick();
            dropTarget.dispatchEvent(
              new DragEvent("drop", {
                dataTransfer: makeDataTransfer(),
                bubbles: true,
                cancelable: true,
              }),
            );
            attached = true;
          }
        } else {
          attached = true;
        }
      }

      if (!attached) {
        throw new Error("Could not find file input or composer drop target for upload.");
      }

      if (imageBatch && openedToolsBtn && isToolsMenuOpen()) {
        closeOpenToolsMenu(openedToolsBtn);
        await waitForUi(() => !isToolsMenuOpen(), 1500);
      }
      // Image tiles may be anonymous. Allow time for rendering, not another upload.
      const confirmed = Boolean(await waitForUi(arePreviewsConfirmed, imageBatch ? 15000 : isLiveGeminiHost ? 6000 : 4000));
      if (!confirmed) {
        const seenLabels = readUploadPreviews().map((p) => p.label).join(";") || "none";
        const fileInputCount = document.querySelectorAll?.('input[type="file"]')?.length ?? 0;
        const scottyDelta = isLiveGeminiHost ? countCompletedScottyUploads() - initialScottyUploads : 0;
        const banner = findVisibleBannerText() || "none";
        throw new Error(
          `Timed out waiting for uploaded file preview(s): ${expectedNames.join(", ")} ` +
          `[initial=${initialPreviewCount}, count=${readUploadPreviews().length}, seen=${seenLabels}, inputs=${fileInputCount}, scotty=${scottyDelta}, hook=${hasMainHook ? 1 : 0}, banner=${banner}]`,
        );
      }

      // Wait for upload spinners (<mat-progress-spinner class="loading-spinner"> has 0x0 custom-element box,
      // so check DOM presence!) and Scotty upload / gem-attachment-icon BEFORE closing Upload & tools!
      const uploadSpinnerSelector = SELECTORS.uploadSpinner.join(", ");
      const isUploadStillInProgress = () =>
        Boolean(document.querySelector?.(uploadSpinnerSelector)) ||
        hasAnyVisible(SELECTORS.uploadSpinner);

      if (isLiveGeminiHost) {
        await waitForUi(
          () =>
            !isUploadStillInProgress() &&
            (countCompletedScottyUploads() >= initialScottyUploads + preparedFiles.length ||
              Boolean(
                document.querySelector?.(
                  "uploader-file-preview .gem-attachment-icon, .file-preview-container .gem-attachment-icon",
                ),
              )),
          20000,
        );
        if (imageBatch) dispatchCrossWorldEvent("__gemini_mcp_image_refresh");
        await unthrottledSleep(imageBatch ? 1200 : 250);
      }
      const spinDeadline = Date.now() + (imageBatch ? 5000 : 25000);
      while (Date.now() < spinDeadline) {
        nudgeHiddenTimeline();
        if (!isUploadStillInProgress()) {
          if (isLiveGeminiHost) await unthrottledSleep(150);
          if (imageBatch && (!arePreviewsConfirmed() || isUploadStillInProgress() || hasUploadError())) {
            throw new Error("Image previews changed or upload failed before submission; refusing to submit.");
          }
          return { uploaded: preparedFiles.length };
        }
        await unthrottledSleep(150);
      }
      throw new Error("Timed out waiting for file upload spinner(s) to finish.");
    } finally {
      triggerMainUpload("clear");
      if (openedToolsBtn && isToolsMenuOpen()) {
        closeOpenToolsMenu(openedToolsBtn);
      }
    }
  }

  function placeSelectionInEditor(composer, selectAll) {
    if (typeof composer.focus === "function") composer.focus();
    if (typeof window.getSelection !== "function" || typeof document.createRange !== "function") return;
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    if (selectAll) {
      range.selectNodeContents(composer);
    } else {
      const targetNode = composer.querySelector("p") || composer;
      range.selectNodeContents(targetNode);
      range.collapse(false);
    }
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function isLexicalEditor(el) {
    return Boolean(
      el &&
        (el.getAttribute?.("data-lexical-editor") === "true" ||
          el.closest?.('[data-lexical-editor="true"]')),
    );
  }

  function hasNonSendIconMetadata(el) {
    if (typeof el.querySelectorAll === "function") {
      for (const icon of el.querySelectorAll(ICON_ELEMENT_SELECTOR)) {
        for (const attr of ["fonticon", "data-mat-icon-name", "svgicon"]) {
          const val = (icon.getAttribute?.(attr) || "").trim().toLowerCase();
          if (val && NON_SEND_ICON_NAMES.has(val)) return true;
        }
        if (
          icon.matches?.(
            "mat-icon, .mat-icon, .material-icons, .material-symbols-outlined, .material-symbols-rounded, .google-symbols",
          )
        ) {
          const text = (icon.textContent || "").trim().toLowerCase();
          if (text && NON_SEND_ICON_NAMES.has(text)) return true;
        }
      }
    }
    if (
      typeof el.querySelector === "function" &&
      el.querySelector(
        '.stop-icon, [data-mat-icon-name="mic"], [data-mat-icon-name="graphic_eq"], [data-mat-icon-name="stop"], [data-mat-icon-name="stop_circle"], [fonticon="mic"], [fonticon="graphic_eq"], [fonticon="stop"], [fonticon="stop_circle"], [fonticon="add"], [fonticon="attach_file"], [fonticon="tune"], [fonticon="close"], [fonticon="menu"]',
      )
    ) {
      return true;
    }
    return false;
  }

  function isCandidateSendButton(el) {
    if (!isVisible(el)) return false;
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return false;
    if (el.classList.contains("speech_dictation_mic_button")) return false;
    if (typeof el.closest === "function" && el.closest(NON_COMPOSER_SEND_CHROME_SELECTOR)) return false;
    const label = [
      el.getAttribute("aria-label"),
      el.getAttribute("mattooltip"),
      el.getAttribute("title"),
      el.getAttribute("data-test-id"),
      el.getAttribute("data-testid"),
    ]
      .filter(Boolean)
      .join(" ");
    if (MIC_OR_STOP_RE.test(label)) return false;
    if (hasNonSendIconMetadata(el)) return false;
    return true;
  }

  function findSendButtonInScope(scope) {
    return scope ? queryFirstVisible(SELECTORS.sendButton, scope, isCandidateSendButton) : null;
  }

  function resolveComposerScope(composerEl) {
    if (!composerEl) return null;
    let node = composerEl.parentElement;
    let fallbackScope = null;
    for (
      let depth = 0;
      node && depth < 8 && node !== document.body && node !== document.documentElement;
      depth++, node = node.parentElement
    ) {
      if (typeof node.matches === "function" && node.matches('main, [role="main"]')) break;
      if (typeof node.matches === "function" && node.matches(NON_COMPOSER_SEND_CHROME_SELECTOR)) break;
      const isKnownRoot = typeof node.matches === "function" && node.matches(COMPOSER_ROOT_SELECTOR);
      const hasBtn =
        depth < 4 &&
        typeof node.querySelector === "function" &&
        Boolean(node.querySelector("button") || findSendButtonInScope(node));
      if (!isKnownRoot && !hasBtn) continue;
      if (!fallbackScope) fallbackScope = node;
      if (findSendButtonInScope(node)) return node;
    }
    return fallbackScope;
  }

  function findSendButton() {
    const activeComposer = queryFirstVisible(SELECTORS.composer);
    if (activeComposer) {
      const scope = resolveComposerScope(activeComposer);
      const scopedBtn = findSendButtonInScope(scope);
      if (scopedBtn) return scopedBtn;
    }
    return queryFirstVisible(SELECTORS.sendButton, document, isCandidateSendButton);
  }

  function nextUnthrottledTick() {
    return new Promise((resolve) => {
      if (typeof MessageChannel !== "undefined") {
        const mc = new MessageChannel();
        mc.port1.onmessage = () => resolve();
        mc.port2.postMessage(null);
      } else {
        Promise.resolve().then(resolve);
      }
    });
  }

  async function submitPrompt(prompt) {
    const gate = inspectSession();
    if (
      gate.status === "needs_login" ||
      gate.status === "needs_human_verification" ||
      gate.status === "quota_limited"
    ) {
      return { gateSnapshot: gate };
    }

    const beforeProbe = probeStream();

    let composer = await waitForUi(() => queryFirstVisible(SELECTORS.composer), 10000);
    if (!composer) {
      throw new Error("Could not find visible Gemini prompt composer.");
    }

    const isLiveGeminiHost = window.location?.hostname === "gemini.google.com";
    if (isLiveGeminiHost) {
      // Dismiss any lingering CDK menu/drawer backdrop before interacting with Quill
      if (typeof document.querySelector === "function" && document.querySelector(".cdk-overlay-backdrop.cdk-overlay-backdrop-showing")) {
        closeOverlayEscape();
        await nextUnthrottledTick();
      }
      // Wait for Gemini's session/model controller (`_.bw()`) to hydrate on cold background tabs
      // so neither Send click nor Quill Enter handler drops the submission.
      await waitForUi(() => Boolean(findModelSwitcherTrigger()), 18000);
      if (beforeProbe.userCount === 0 && beforeProbe.responseCount === 0 && document.readyState !== "complete") {
        await waitForUi(() => document.readyState === "complete", 4000);
      }
    }
    const expected = normalizeText(prompt);
    const collapsePromptWs = (s) => String(s || "").replace(/\s+/g, " ").trim();
    const expectedCollapsed = collapsePromptWs(expected);
    const isTextInput = () => composer.tagName === "TEXTAREA" || composer.tagName === "INPUT";
    const refreshComposer = () => {
      const live = queryFirstVisible(SELECTORS.composer);
      if (live) composer = live;
      return composer;
    };
    const readComposer = () => {
      refreshComposer();
      return normalizeText(
        isTextInput() ? composer.value : composer.innerText || composer.textContent,
      );
    };
    // Chromium renders Quill <p><br></p> blank lines with extra \n in .innerText; compare collapsed
    // whitespace as well so multiline prompts never trigger false mismatch + double-paste!
    const composerMatchesExpected = () => {
      const cur = readComposer();
      return (
        cur === expected ||
        (expectedCollapsed.length > 0 && collapsePromptWs(cur) === expectedCollapsed)
      );
    };
    const dispatchPastePrompt = () => {
      refreshComposer();
      placeSelectionInEditor(composer, false);
      const dt = new DataTransfer();
      dt.setData("text/plain", prompt);
      return !composer.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: dt,
          bubbles: true,
          cancelable: true,
        }),
      );
    };

    if (isTextInput()) {
      composer.focus();
      composer.value = prompt;
      composer.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      const isQuillEditor = () =>
        Boolean(
          isLexicalEditor(composer) ||
            isLiveGeminiHost ||
            (typeof composer.closest === "function" && composer.closest("rich-textarea")),
        );
      const clearComposerSafe = async () => {
        if (readComposer().length === 0) return;
        if (isLexicalEditor(composer)) {
          placeSelectionInEditor(composer, true);
          if (typeof document.execCommand === "function") {
            document.execCommand("delete", false);
          }
          if (readComposer().length > 0 && typeof InputEvent === "function") {
            composer.dispatchEvent(
              new InputEvent("beforeinput", {
                inputType: "deleteContentBackward",
                bubbles: true,
                cancelable: true,
              }),
            );
          }
          await nextUnthrottledTick();
          return;
        }
        dispatchCrossWorldEvent("__gemini_mcp_clear_composer");
        await nextUnthrottledTick();
        if (readComposer().length === 0) return;
        placeSelectionInEditor(composer, true);
        if (typeof document.execCommand === "function") {
          document.execCommand("delete", false);
        }
        if (readComposer().length > 0 && !isQuillEditor()) {
          composer.innerHTML = "<p><br></p>";
          await nextUnthrottledTick();
        }
      };

      // Clear existing text safely without destroying Quill's Parchment __blot tree or Lexical's state
      await clearComposerSafe();

      if (!isLexicalEditor(composer)) {
        const docRoot = document.documentElement;
        if (docRoot && typeof docRoot.setAttribute === "function" && typeof CustomEvent !== "undefined") {
          docRoot.setAttribute("data-gemini-mcp-prompt", prompt);
          dispatchCrossWorldEvent("__gemini_mcp_inject_prompt");
          await nextUnthrottledTick();
          nudgeHiddenTimeline();
          const injectMode = docRoot.getAttribute("data-gemini-mcp-prompt-ok");
          if (injectMode === "quill_verified" || injectMode === "quill" || injectMode === "paste_async") {
            docRoot.removeAttribute("data-gemini-mcp-prompt-ok");
            await waitForUi(() => composerMatchesExpected() && Boolean(findSendButton()), 3000);
          } else {
            docRoot.removeAttribute("data-gemini-mcp-prompt");
          }
        }
      }

      // Strategy 1: Synthetic ClipboardEvent("paste") — triggers Quill's USER text-change /
      // Lexical's paste handler and React/Angular state! NEVER overwrite composer.innerHTML!
      let lexicalPasteDispatched = false;
      if (!composerMatchesExpected()) {
        await clearComposerSafe();
        let pasteHandled = dispatchPastePrompt();
        if (isLexicalEditor(composer)) {
          lexicalPasteDispatched = true;
          await waitForUi(() => composerMatchesExpected() && Boolean(findSendButton()), 3000);
        } else {
          if (!pasteHandled && isLiveGeminiHost) {
            for (let attempt = 0; attempt < 10 && !pasteHandled && !composerMatchesExpected(); attempt++) {
              await unthrottledSleep(140);
              nudgeHiddenTimeline();
              pasteHandled = dispatchPastePrompt();
            }
          }
          if (pasteHandled) {
            await waitForUi(() => composerMatchesExpected() && Boolean(findSendButton()), 6000);
          }
        }
      }

      // Strategy 2: Native execCommand("insertText") ONLY if composer is empty and not Lexical
      if (
        !lexicalPasteDispatched &&
        !isLexicalEditor(composer) &&
        !composerMatchesExpected() &&
        readComposer().length === 0 &&
        typeof document.execCommand === "function"
      ) {
        placeSelectionInEditor(composer, false);
        document.execCommand("insertText", false, prompt);
      }

      // Strategy 3: Paragraph-preserving DOM fallback ONLY for non-Quill, non-Lexical test fixtures
      if (!composerMatchesExpected() && !isQuillEditor() && !isLexicalEditor(composer)) {
        const lines = prompt.replace(/\r\n/g, "\n").split("\n");
        const fragment = document.createDocumentFragment();
        for (const line of lines) {
          const p = document.createElement("p");
          if (line.length > 0) {
            p.textContent = line;
          } else {
            p.appendChild(document.createElement("br"));
          }
          fragment.appendChild(p);
        }
        composer.replaceChildren(fragment);
        composer.classList.remove("ql-blank");
        composer.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            cancelable: false,
            inputType: "insertFromPaste",
            data: prompt,
          }),
        );
        await nextUnthrottledTick();
      }
    }

    const actual = readComposer();
    if (!composerMatchesExpected()) {
      throw new Error(
        `Composer content mismatch after injection (expected ${expected.length} chars, got ${actual.length} chars).`,
      );
    }

    // Upload completion and menu dismissal can replace the submit element.
    // Let the active composer settle, then reacquire its live button.
    let sendBtn = await waitForUi(findSendButton, 4000);
    if (isLiveGeminiHost && sendBtn) {
      await unthrottledSleep(400);
      refreshComposer();
      const scope = resolveComposerScope(composer);
      sendBtn = await waitForUi(() => findSendButtonInScope(scope) || findSendButton(), 4000);
    }
    if (!sendBtn) {
      throw new Error("Send button did not become enabled/clickable.");
    }
    if (!composerMatchesExpected()) {
      throw new Error("Composer changed before sending. The prompt was not submitted.");
    }

    lastDomMutationPerfMs = performance.now();
    const hasSubmitted = () => {
      if (readTurnElements(SELECTORS.userQuery).length > beforeProbe.userCount ||
          readTurnElements(SELECTORS.modelResponse).length > beforeProbe.responseCount ||
          hasAnyVisible(SELECTORS.stopButton)) return true;
      const banner = findVisibleBannerText();
      return Boolean(banner && banner !== beforeProbe.bannerText && QUOTA_RE.test(banner));
    };
    // Some button implementations commit on pointerdown. Never refill the
    // editor, replay Enter or click again after an uncertain submission.
    const ready = () => !hasSubmitted() && composerMatchesExpected() && isCandidateSendButton(sendBtn);
    if (isLiveGeminiHost && typeof PointerEvent === "function" && typeof MouseEvent === "function") {
      const box = sendBtn.getBoundingClientRect();
      const init = { bubbles: true, cancelable: true, composed: true, view: window,
        pointerType: "mouse", isPrimary: true, pointerId: 1, button: 0,
        clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
        if (!ready()) break;
        const EventType = type.startsWith("pointer") ? PointerEvent : MouseEvent;
        const accepted = sendBtn.dispatchEvent(new EventType(type, { ...init, buttons: type.endsWith("down") ? 1 : 0 }));
        if (accepted && type === "mousedown" && ready()) sendBtn.focus?.({preventScroll:true});
      }
      await nextUnthrottledTick();
    }
    if (ready()) sendBtn.click();
    nudgeHiddenTimeline();
    if (isLiveGeminiHost && !(await waitForUi(hasSubmitted, 18000)) && readComposer().length > 0) {
      throw new Error("Gemini composer did not submit the prompt in the background tab. No automatic replay. render=" + document.documentElement?.getAttribute?.("data-gemini-image-render"));
    }

    // Keep delayed submissions pollable under the server's existing job lease.
    return {
      prevUserCount: beforeProbe.userCount,
      prevResponseCount: beforeProbe.responseCount,
      prevLastResponseHtmlLength: beforeProbe.lastHtmlLength,
    };
  }

  async function confirmResearchPlan() {
    const btn = findResearchPlanButton();
    if (!btn) return { confirmed: false };
    lastDomMutationPerfMs = performance.now();
    btn.click();
    nudgeHiddenTimeline();
    const transitioned = await waitForUi(
      () =>
        !isVisible(btn) ||
        findResearchPlanButton() === null ||
        hasAnyVisible(SELECTORS.stopButton) ||
        hasAnyVisible(["deep-research-progress"]),
      1200,
    );
    return { confirmed: Boolean(transitioned || !btn.isConnected) };
  }

  async function stopGeneration() {
    const stopBtn = queryFirstVisible(SELECTORS.stopButton);
    if (!stopBtn) return { stopped: false };
    stopBtn.click();
    nudgeHiddenTimeline();
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      nudgeHiddenTimeline();
      if (!isVisible(stopBtn)) break;
      await unthrottledSleep(120);
    }
    return { stopped: true };
  }

  const MANAGED_WINDOW_NAME = "__gemini_mcp_isolated_tab__";

  async function dispatchAction(message) {
    ensureMutationObserver();
    if (message.__claimManagedTab) {
      try {
        window.name = MANAGED_WINDOW_NAME;
      } catch {
        // ignore
      }
    }
    nudgeHiddenTimeline();
    if (message.action === "poll_turn_state") {
      const state = readStreamState();
      const session = inspectSession(state);
      if (session.status === "needs_login" || session.status === "needs_human_verification") {
        return { session };
      }
      return { session, probe: probeStream(state) };
    }
    try {
      switch (message.action) {
        case "check_managed_ownership":
          return { owned: window.name === MANAGED_WINDOW_NAME };
        case "claim_managed_ownership":
          window.name = MANAGED_WINDOW_NAME;
          return { owned: true };
        case "inspect_session":
          return inspectSession();
        case "probe_stream":
          return probeStream();
        case "start_new_chat":
          return await startNewChat(message);
        case "list_conversations":
          return await listConversations(message.limit || 20, message.query);
        case "click_conversation_link":
          return await clickConversationLink(message.id);
        case "wait_for_conversation_ready": {
          const isDeletedBanner = () =>
            /(?:couldn['’]?t|could not|unable to)\s+load this chat|doesn['’]?t exist or was deleted|无法加载此对话|对话不存在或已被删除/i.test(
              document.body?.innerText || document.body?.textContent || "",
            );
          const ready = Boolean(
            await waitForUi(
              () =>
                isDeletedBanner() ||
                hasAnyVisible([...SELECTORS.userQuery, ...SELECTORS.modelResponse]) ||
                hasAnyVisible(SELECTORS.composer),
              6000,
            ),
          );
          if (isDeletedBanner()) {
            return { ready: false, notFound: true };
          }
          if (ready && !hasAnyVisible([...SELECTORS.userQuery, ...SELECTORS.modelResponse])) {
            await waitForUi(
              () => isDeletedBanner() || hasAnyVisible([...SELECTORS.userQuery, ...SELECTORS.modelResponse]),
              8000,
            );
            if (isDeletedBanner()) {
              return { ready: false, notFound: true };
            }
          }
          if (message.id && !String(location.pathname || "").includes(message.id)) {
            return { ready: false, notFound: true };
          }
          if (
            typeof document.querySelector === "function" &&
            (document.querySelector(
              ".immersives-mode, .immersives-open, immersive-entry-chip, deep-research-immersive-entry-point, deep-research-confirmation-widget",
            ) ||
              /completed your research|已完成.*研究/i.test(document.body?.textContent || ""))
          ) {
            await waitForUi(() => Boolean(findImmersiveReportPanel()), 7500);
          }
          return { ready };
        }
        case "list_models":
          return await listModels();
        case "select_model":
          return await selectModel(message.model);
        case "set_feature":
          return await setFeature(message.feature);
        case "upload_files": {
          const files = message.files || [];
          const images = message.__claimManagedTab && files.length && files.every(f => f.mimeType?.toLowerCase().startsWith("image/"));
          let ready = false;
          try {
            const result = await uploadFiles(files);
            ready = result.uploaded === files.length;
            return result;
          } finally {
            if (images && !ready) dispatchCrossWorldEvent("__gemini_mcp_image_end");
          }
        }
        case "submit_prompt":
          try {
            return await submitPrompt(message.prompt || "");
          } finally {
            if (message.__claimManagedTab) dispatchCrossWorldEvent("__gemini_mcp_image_end");
          }
        case "confirm_research_plan":
          return await confirmResearchPlan();
        case "stop_generation":
          return await stopGeneration();
        case "extract_raw_turn":
          return await extractRawTurn(
            message.index,
            Boolean(message.includeThoughts),
            Boolean(message.extractImages),
          );
        case "extract_raw_conversation":
          return await extractRawConversation(
            message.lastNTurns || 10,
            Boolean(message.includeThoughts),
          );
        default:
          throw new Error(`Unknown content action: "${message.action}"`);
      }
    } finally {
      nudgeHiddenTimeline();
    }
  }

  // Expose API for automated testing in Playwright without chrome.runtime
  window.__geminiMcpContentApi = { dispatchAction };

  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || !message.action) return false;
      dispatchAction(message)
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            __error: err instanceof Error ? err.message : String(err),
          }),
        );
      return true;
    });
  }
})();
