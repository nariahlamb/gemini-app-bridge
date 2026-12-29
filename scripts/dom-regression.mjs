import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

const rootDir = path.resolve(import.meta.dirname, "..");
const contentJsPath = path.join(rootDir, "extension", "content.js");
const extDir = path.join(rootDir, "extension");

/**
 * Auto-discovers an installed Chrome/Chromium executable without hardcoding user paths.
 * @returns {{ executablePath?: string, channel?: string, label: string }}
 */
function discoverSystemChrome() {
  const envChrome = process.env.CHROME_PATH?.trim();
  if (envChrome && fs.existsSync(envChrome)) {
    return { executablePath: envChrome, label: `CHROME_PATH (${envChrome})` };
  }

  const candidates = [];
  if (process.platform === "win32") {
    const programFiles = process.env.ProgramFiles || "C:\\Program Files";
    const programFilesX86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const localAppData = process.env.LOCALAPPDATA || "";
    candidates.push(
      path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
    );
    if (localAppData) {
      candidates.push(path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe"));
    }
  } else if (process.platform === "darwin") {
    candidates.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
  } else {
    candidates.push("/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser");
  }

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return { executablePath: candidate, label: `system-chrome (${candidate})` };
    }
  }

  return { channel: "chrome", label: "playwright-channel-chrome" };
}

/**
 * Discovers any installed Playwright Chrome-for-Testing (chromium-*) binary in the cache.
 * @returns {Array<{ executablePath?: string, channel?: string, label: string }>}
 */
function discoverPlaywrightChromiumCandidates() {
  const results = [{ channel: "chromium", label: "playwright-channel-chromium" }];
  const cacheDirs = [];
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) {
    cacheDirs.push(process.env.PLAYWRIGHT_BROWSERS_PATH);
  }
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    cacheDirs.push(path.join(localAppData, "ms-playwright"));
  } else if (process.platform === "darwin") {
    cacheDirs.push(path.join(os.homedir(), "Library", "Caches", "ms-playwright"));
  } else {
    cacheDirs.push(path.join(os.homedir(), ".cache", "ms-playwright"));
  }

  const seen = new Set();
  for (const cacheDir of cacheDirs) {
    if (!cacheDir || !fs.existsSync(cacheDir)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(cacheDir, { withFileTypes: true });
    } catch {
      continue;
    }
    const chromiumDirs = entries
      .filter((e) => e.isDirectory() && /^chromium-\d+$/.test(e.name))
      .sort((a, b) => Number(b.name.split("-")[1]) - Number(a.name.split("-")[1]));

    for (const dir of chromiumDirs) {
      const subPath =
        process.platform === "win32"
          ? path.join(cacheDir, dir.name, "chrome-win64", "chrome.exe")
          : process.platform === "darwin"
            ? path.join(cacheDir, dir.name, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium")
            : path.join(cacheDir, dir.name, "chrome-linux", "chrome");
      if (fs.existsSync(subPath) && !seen.has(subPath)) {
        seen.add(subPath);
        results.push({ executablePath: subPath, label: `playwright-cached-${dir.name} (${subPath})` });
      }
    }
  }
  results.push({ label: "playwright-bundled-chromium" });
  return results;
}

/**
 * Launches headless Chromium for Suite A using discovered Chrome or Playwright bundled fallback.
 */
async function launchSuiteABrowser(chromeTarget) {
  const candidates = [
    chromeTarget.executablePath
      ? { options: { headless: true, executablePath: chromeTarget.executablePath }, label: chromeTarget.label }
      : { options: { headless: true, channel: chromeTarget.channel }, label: chromeTarget.label },
    ...discoverPlaywrightChromiumCandidates().map((c) => ({
      options: c.executablePath
        ? { headless: true, executablePath: c.executablePath }
        : c.channel
          ? { headless: true, channel: c.channel }
          : { headless: true },
      label: c.label,
    })),
  ];

  let lastErr;
  for (const candidate of candidates) {
    try {
      const browser = await chromium.launch(candidate.options);
      return { browser, browserLabel: candidate.label };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

const LEGACY_FIXTURE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Gemini Legacy Fixture</title>
    <style>
      body { font-family: sans-serif; margin: 16px; }
      a[aria-label*="Google Account"] { display: inline-block; width: 160px; height: 24px; }
      user-query, model-response, rich-textarea, gem-icon-button { display: block; }
      .ql-editor { min-height: 36px; border: 1px solid #ccc; padding: 8px; }
      button { display: inline-flex; align-items: center; justify-content: center; min-width: 32px; min-height: 32px; }
    </style>
  </head>
  <body>
    <a aria-label="Google Account: test@example.com">test@example.com</a>
    <main>
      <user-query>
        <user-query-content>Legacy Q</user-query-content>
      </user-query>
      <model-response>
        <message-content>
          <div class="markdown">Legacy A</div>
        </message-content>
      </model-response>
      <div class="input-area">
        <rich-textarea>
          <div class="ql-editor" contenteditable="true"><p><br></p></div>
        </rich-textarea>
        <gem-icon-button class="send-button submit">
          <button id="legacy-send" aria-label="Send message">Send</button>
        </gem-icon-button>
      </div>
    </main>
    <script>
      window.__legacySendClicks = 0;
      window.__legacySubmittedText = "";
      window.__legacyPasteCount = 0;
      const legacyEditor = document.querySelector(".ql-editor");
      legacyEditor.addEventListener("paste", (e) => {
        e.preventDefault();
        window.__legacyPasteCount += 1;
        const text = e.clipboardData ? e.clipboardData.getData("text/plain") : "";
        const p = document.createElement("p");
        p.textContent = text;
        legacyEditor.replaceChildren(p);
      });
      document.getElementById("legacy-send").addEventListener("click", () => {
        window.__legacySendClicks += 1;
        window.__legacySubmittedText = (legacyEditor.innerText || legacyEditor.textContent || "").trim();
      });
    </script>
  </body>
</html>`;

const CAPSULE_FIXTURE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Gemini Capsule Fixture</title>
    <style>
      body { font-family: sans-serif; margin: 16px; }
      a[aria-label*="Google Account"] { display: inline-block; width: 160px; height: 24px; }
      section, .input-area, [role="dialog"] { display: block; margin-top: 8px; }
      [data-test-id="prompt-input"] { min-height: 36px; border: 1px solid #ccc; padding: 8px; }
      button, mat-icon { display: inline-flex; align-items: center; justify-content: center; min-width: 28px; min-height: 28px; }
      #stop-btn { display: none; }
    </style>
  </head>
  <body>
    <a aria-label="Google Account: test@example.com">test@example.com</a>
    <div role="dialog">
      <button id="dialog-decoy" aria-label="Send">decoy</button>
    </div>
    <main>
      <section data-test-id="user-query">
        <div data-testid="user-prompt-content">
          <span class="screen-reader-user-query-label">You said </span>Capsule prompt text
        </div>
      </section>
      <section data-test-id="model-response" data-model-response-turn-id="turn-99">
        <div class="markdown">Capsule reply</div>
      </section>
      <div class="input-area">
        <div data-test-id="prompt-input" data-lexical-editor="true" contenteditable="true"><p><br></p></div>
        <button id="mic-decoy"><mat-icon fonticon="mic">mic</mat-icon></button>
        <button id="real-send"><mat-icon fonticon="send">send</mat-icon></button>
        <button id="stop-btn"><mat-icon fonticon="stop">stop</mat-icon></button>
      </div>
    </main>
    <script>
      window.__lexicalPasteCount = 0;
      window.__dialogDecoyClicks = 0;
      window.__micDecoyClicks = 0;
      window.__realSendClicks = 0;
      window.__realSendSubmittedText = "";
      const lexicalEditor = document.querySelector('[data-test-id="prompt-input"]');
      lexicalEditor.addEventListener("paste", (e) => {
        e.preventDefault();
        window.__lexicalPasteCount += 1;
        const text = e.clipboardData ? e.clipboardData.getData("text/plain") : "";
        const p = document.createElement("p");
        p.textContent = text;
        lexicalEditor.replaceChildren(p);
      });
      document.getElementById("dialog-decoy").addEventListener("click", () => {
        window.__dialogDecoyClicks += 1;
      });
      document.getElementById("mic-decoy").addEventListener("click", () => {
        window.__micDecoyClicks += 1;
      });
      document.getElementById("real-send").addEventListener("click", () => {
        window.__realSendClicks += 1;
        window.__realSendSubmittedText = (lexicalEditor.innerText || lexicalEditor.textContent || "").trim();
      });
    </script>
  </body>
</html>`;

async function runSuiteA(chromeTarget) {
  const { browser, browserLabel } = await launchSuiteABrowser(chromeTarget);
  try {
    // 1. Legacy Angular / Quill Fixture
    const legacyPage = await browser.newPage();
    await legacyPage.setContent(LEGACY_FIXTURE_HTML, { waitUntil: "domcontentloaded" });
    await legacyPage.addScriptTag({ path: contentJsPath });

    const legacySession = await legacyPage.evaluate(() =>
      window.__geminiMcpContentApi.dispatchAction({ action: "inspect_session" }),
    );
    assert.equal(legacySession.status, "ready", `Legacy inspect_session expected ready, got ${legacySession.status}`);

    const legacyTurns = await legacyPage.evaluate(() =>
      window.__geminiMcpContentApi.dispatchAction({
        action: "extract_raw_conversation",
        lastNTurns: 10,
        includeThoughts: false,
      }),
    );
    assert.equal(legacyTurns.length, 1, "Legacy extract_raw_conversation should return 1 turn");
    assert.equal(legacyTurns[0].userText, "Legacy Q");
    assert.equal(legacyTurns[0].raw.plainText, "Legacy A");

    const legacyPrompt = "Legacy prompt from regression gate";
    await legacyPage.evaluate(
      (prompt) => window.__geminiMcpContentApi.dispatchAction({ action: "submit_prompt", prompt }),
      legacyPrompt,
    );
    const legacyState = await legacyPage.evaluate(() => ({
      clicks: window.__legacySendClicks,
      submittedText: window.__legacySubmittedText,
      pasteCount: window.__legacyPasteCount,
    }));
    assert.equal(legacyState.clicks, 1, "Legacy send button must be clicked once");
    assert.equal(legacyState.submittedText, legacyPrompt, "Legacy prompt text must reach editor before send");
    await legacyPage.close();

    // 2. New React / Lexical Capsule UI Fixture
    const capsulePage = await browser.newPage();
    await capsulePage.setContent(CAPSULE_FIXTURE_HTML, { waitUntil: "domcontentloaded" });
    await capsulePage.addScriptTag({ path: contentJsPath });

    const capsuleSession = await capsulePage.evaluate(() =>
      window.__geminiMcpContentApi.dispatchAction({ action: "inspect_session" }),
    );
    assert.equal(capsuleSession.status, "ready", `Capsule inspect_session expected ready, got ${capsuleSession.status}`);

    const capsuleTurns = await capsulePage.evaluate(() =>
      window.__geminiMcpContentApi.dispatchAction({
        action: "extract_raw_conversation",
        lastNTurns: 10,
        includeThoughts: false,
      }),
    );
    assert.equal(capsuleTurns.length, 1, "Capsule extract_raw_conversation should return 1 turn");
    assert.equal(capsuleTurns[0].userText, "Capsule prompt text");
    assert.equal(capsuleTurns[0].raw.plainText, "Capsule reply");

    // Arm the innerHTML clobber trap after loading content.js and before calling submit_prompt
    await capsulePage.evaluate(() => {
      const editor = document.querySelector('[data-test-id="prompt-input"]');
      const protoDesc = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
      window.__innerHtmlClobbered = false;
      Object.defineProperty(editor, "innerHTML", {
        configurable: true,
        get() {
          return protoDesc.get.call(this);
        },
        set(val) {
          window.__innerHtmlClobbered = true;
          return protoDesc.set.call(this, val);
        },
      });
    });

    const capsulePrompt = "Capsule Lexical paste prompt";
    await capsulePage.evaluate(
      (prompt) => window.__geminiMcpContentApi.dispatchAction({ action: "submit_prompt", prompt }),
      capsulePrompt,
    );
    const capsuleState = await capsulePage.evaluate(() => ({
      pasteCount: window.__lexicalPasteCount,
      innerHtmlClobbered: window.__innerHtmlClobbered,
      realSendClicks: window.__realSendClicks,
      realSendSubmittedText: window.__realSendSubmittedText,
      dialogDecoyClicks: window.__dialogDecoyClicks,
      micDecoyClicks: window.__micDecoyClicks,
    }));
    assert.equal(capsuleState.pasteCount, 1, "Lexical submit_prompt must paste once");
    assert.equal(capsuleState.innerHtmlClobbered, false, "Lexical submit_prompt must never clobber innerHTML");
    assert.equal(capsuleState.realSendClicks, 1, "Icon-only composer send button must be clicked once");
    assert.equal(capsuleState.realSendSubmittedText, capsulePrompt, "Submitted Lexical text must match prompt");
    assert.equal(capsuleState.dialogDecoyClicks, 0, "Dialog decoy send button must never be clicked");
    assert.equal(capsuleState.micDecoyClicks, 0, "Mic decoy button must never be clicked");

    // Verify Stop button visibility detection via probe_stream
    const beforeStopProbe = await capsulePage.evaluate(() =>
      window.__geminiMcpContentApi.dispatchAction({ action: "probe_stream" }),
    );
    assert.equal(beforeStopProbe.stopVisible, false, "stopVisible should initially be false");

    await capsulePage.evaluate(() => {
      document.getElementById("stop-btn").style.display = "inline-flex";
    });
    const afterStopProbe = await capsulePage.evaluate(() =>
      window.__geminiMcpContentApi.dispatchAction({ action: "probe_stream" }),
    );
    assert.equal(afterStopProbe.stopVisible, true, "stopVisible should be true when Stop icon button is visible");
    await capsulePage.close();

    return {
      ok: true,
      browser: browserLabel,
      checks: {
        legacyFixture: {
          sessionStatus: legacySession.status,
          extractedUserText: legacyTurns[0].userText,
          extractedModelText: legacyTurns[0].raw.plainText,
          sendClicks: legacyState.clicks,
          pasteCount: legacyState.pasteCount,
        },
        capsuleFixture: {
          sessionStatus: capsuleSession.status,
          extractedUserText: capsuleTurns[0].userText,
          extractedModelText: capsuleTurns[0].raw.plainText,
          pasteCount: capsuleState.pasteCount,
          innerHtmlClobbered: capsuleState.innerHtmlClobbered,
          realSendClicks: capsuleState.realSendClicks,
          dialogDecoyClicks: capsuleState.dialogDecoyClicks,
          micDecoyClicks: capsuleState.micDecoyClicks,
          stopVisibleBefore: beforeStopProbe.stopVisible,
          stopVisibleAfter: afterStopProbe.stopVisible,
        },
      },
    };
  } finally {
    await browser.close();
  }
}

function isBackgroundServiceWorker(sw) {
  return /^chrome-extension:\/\/[^/]+\/background\.js$/i.test(sw.url());
}

async function tryLoadMv3Extension(launchCandidate) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gemini-mcp-ext-test-"));
  let context = null;
  try {
    const args = [
      "--headless=new",
      `--disable-extensions-except=${extDir}`,
      `--load-extension=${extDir}`,
      "--no-first-run",
      "--no-default-browser-check",
    ];
    const launchOptions = {
      headless: true,
      args,
      ...(launchCandidate.executablePath ? { executablePath: launchCandidate.executablePath } : {}),
      ...(launchCandidate.channel ? { channel: launchCandidate.channel } : {}),
    };
    context = await chromium.launchPersistentContext(userDataDir, launchOptions);
    let sw = context.serviceWorkers().find(isBackgroundServiceWorker);
    if (!sw) {
      sw = await context.waitForEvent("serviceworker", {
        predicate: isBackgroundServiceWorker,
        timeout: 15000,
      });
    }
    return {
      ok: true,
      binary: launchCandidate.label,
      serviceWorkerUrl: sw.url(),
    };
  } finally {
    if (context) {
      await context.close().catch(() => {});
    }
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

async function runSuiteB(chromeTarget) {
  const candidates = [];
  if (chromeTarget.executablePath) {
    candidates.push({ executablePath: chromeTarget.executablePath, label: chromeTarget.label });
  }
  candidates.push(...discoverPlaywrightChromiumCandidates());

  const attempts = [];
  for (const candidate of candidates) {
    try {
      const result = await tryLoadMv3Extension(candidate);
      return {
        ...result,
        fallbackUsed: Boolean(chromeTarget.executablePath && candidate.label !== chromeTarget.label),
        priorFailures: attempts,
      };
    } catch (err) {
      attempts.push({
        binary: candidate.label,
        error: err instanceof Error ? err.message.split("\n")[0] : String(err),
      });
    }
  }

  throw new Error(`Suite B failed across all binaries: ${JSON.stringify(attempts)}`);
}

async function main() {
  const chromeTarget = discoverSystemChrome();
  const suiteA = await runSuiteA(chromeTarget);
  const suiteB = await runSuiteB(chromeTarget);
  console.log(
    JSON.stringify(
      {
        ok: true,
        suiteA,
        suiteB,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(
    JSON.stringify(
      {
        ok: false,
        error: err instanceof Error ? err.stack || err.message : String(err),
      },
      null,
      2,
    ),
  );
  process.exit(1);
});
