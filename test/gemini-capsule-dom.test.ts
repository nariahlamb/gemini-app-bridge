import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { SELECTORS } from "../src/browser/selectors.js";

function splitTopLevel(input: string, delimiter: string): string[] {
  const parts: string[] = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote: string | null = null;
  let start = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote && input[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(") {
      parenDepth++;
    } else if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
    } else if (ch === "[") {
      bracketDepth++;
    } else if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
    } else if (ch === delimiter && parenDepth === 0 && bracketDepth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(input.slice(start).trim());
  return parts.filter(Boolean);
}

function tokenizeComplexSelector(selector: string): Array<{ type: "compound" | "comb"; value: string }> {
  const tokens: Array<{ type: "compound" | "comb"; value: string }> = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote: string | null = null;
  let current = "";

  const flushCompound = () => {
    if (current) {
      tokens.push({ type: "compound", value: current });
      current = "";
    }
  };

  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (quote) {
      current += ch;
      if (ch === quote && selector[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(") {
      parenDepth++;
      current += ch;
      continue;
    }
    if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      current += ch;
      continue;
    }
    if (ch === "[") {
      bracketDepth++;
      current += ch;
      continue;
    }
    if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      current += ch;
      continue;
    }
    if (parenDepth === 0 && bracketDepth === 0) {
      if (ch === ">") {
        flushCompound();
        if (tokens.at(-1)?.type === "comb" && tokens.at(-1)?.value === " ") tokens.pop();
        tokens.push({ type: "comb", value: ">" });
        continue;
      }
      if (/\s/.test(ch)) {
        flushCompound();
        const prev = tokens.at(-1);
        if (prev && prev.type !== "comb") {
          tokens.push({ type: "comb", value: " " });
        }
        continue;
      }
    }
    current += ch;
  }
  flushCompound();
  if (tokens.at(-1)?.type === "comb") tokens.pop();
  return tokens;
}

function findBalancedEnd(str: string, openIdx: number, openChar: string, closeChar: string): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = openIdx; i < str.length; i++) {
    const ch = str[i];
    if (quote) {
      if (ch === quote && str[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return str.length - 1;
}

function matchesCompound(el: DomNode, compound: string): boolean {
  let idx = 0;
  const tagMatch = /^[a-zA-Z0-9_-]+/.exec(compound);
  if (tagMatch) {
    if (el.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) return false;
    idx = tagMatch[0].length;
  }

  while (idx < compound.length) {
    const ch = compound[idx];
    if (ch === "#") {
      const m = /^#([a-zA-Z0-9_-]+)/.exec(compound.slice(idx));
      if (!m) return false;
      if (el.getAttribute("id") !== m[1]) return false;
      idx += m[0].length;
    } else if (ch === ".") {
      const m = /^\.([a-zA-Z0-9_-]+)/.exec(compound.slice(idx));
      if (!m) return false;
      if (!el.classList.contains(m[1])) return false;
      idx += m[0].length;
    } else if (ch === "[") {
      const end = findBalancedEnd(compound, idx, "[", "]");
      const expr = compound.slice(idx + 1, end).trim();
      const attrMatch = /^([a-zA-Z0-9_-]+)(?:\s*(\^=|\*=|=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+))(?:\s+(i))?)?$/.exec(expr);
      if (!attrMatch) return false;
      const [, attrName, op, dbl, sgl, bare, flag] = attrMatch;
      const actual = el.getAttribute(attrName);
      if (actual === null) return false;
      if (op) {
        const expected = dbl ?? sgl ?? bare ?? "";
        const lhs = flag ? actual.toLowerCase() : actual;
        const rhs = flag ? expected.toLowerCase() : expected;
        if (op === "=" && lhs !== rhs) return false;
        if (op === "*=" && !lhs.includes(rhs)) return false;
        if (op === "^=" && !lhs.startsWith(rhs)) return false;
      }
      idx = end + 1;
    } else if (compound.startsWith(":not(", idx)) {
      const end = findBalancedEnd(compound, idx + 4, "(", ")");
      const inner = compound.slice(idx + 5, end);
      if (matchesSelector(el, inner)) return false;
      idx = end + 1;
    } else if (compound.startsWith(":has(", idx)) {
      const end = findBalancedEnd(compound, idx + 4, "(", ")");
      const inner = compound.slice(idx + 5, end);
      if (el.querySelector(inner) === null) return false;
      idx = end + 1;
    } else {
      return false;
    }
  }
  return true;
}

function matchesComplex(el: DomNode, complex: string): boolean {
  const tokens = tokenizeComplexSelector(complex);
  if (tokens.length === 0) return false;

  const matchFrom = (node: DomNode | undefined, tokenIdx: number): boolean => {
    if (!node) return false;
    const tok = tokens[tokenIdx];
    if (!tok || tok.type !== "compound" || !matchesCompound(node, tok.value)) return false;
    if (tokenIdx === 0) return true;
    const comb = tokens[tokenIdx - 1];
    if (!comb || comb.type !== "comb") return false;
    if (comb.value === ">") {
      return matchFrom(node.parentElement, tokenIdx - 2);
    }
    let ancestor = node.parentElement;
    while (ancestor) {
      if (matchFrom(ancestor, tokenIdx - 2)) return true;
      ancestor = ancestor.parentElement;
    }
    return false;
  };

  return matchFrom(el, tokens.length - 1);
}

function matchesSelector(el: DomNode, selectorList: string): boolean {
  return splitTopLevel(selectorList, ",").some((sel) => matchesComplex(el, sel));
}

class DomNode {
  children: DomNode[] = [];
  visible = true;
  disabled = false;
  isConnected = true;
  click = vi.fn();
  focus = vi.fn();
  dispatchEvent = vi.fn(() => true);
  readonly innerHtmlSets: string[] = [];
  private _innerHtmlOverride: string | null = null;
  readonly classList: {
    contains: (cls: string) => boolean;
    add: (cls: string) => void;
    remove: (cls: string) => void;
  };

  constructor(
    readonly tagName: string,
    private ownText = "",
    readonly attrs: Record<string, string> = {},
    public parentElement?: DomNode,
  ) {
    if (attrs.disabled !== undefined) this.disabled = true;
    parentElement?.children.push(this);
    this.classList = {
      contains: (cls: string) => (this.attrs.class || "").split(/\s+/).filter(Boolean).includes(cls),
      add: (cls: string) => {
        const set = new Set((this.attrs.class || "").split(/\s+/).filter(Boolean));
        set.add(cls);
        this.attrs.class = Array.from(set).join(" ");
      },
      remove: (cls: string) => {
        const list = (this.attrs.class || "").split(/\s+/).filter((c) => c && c !== cls);
        this.attrs.class = list.join(" ");
      },
    };
  }

  get className(): string {
    return this.attrs.class || "";
  }
  set className(val: string) {
    this.attrs.class = val;
  }

  get textContent(): string {
    return [this.ownText, ...this.children.map((c) => c.textContent)].filter(Boolean).join("");
  }
  set textContent(val: string) {
    this.ownText = val;
    this.children = [];
    this._innerHtmlOverride = null;
  }
  get innerText(): string {
    return this.textContent;
  }
  get innerHTML(): string {
    if (this._innerHtmlOverride !== null) return this._innerHtmlOverride;
    return this.textContent ? `<p>${this.textContent}</p>` : "";
  }
  set innerHTML(val: string) {
    this.innerHtmlSets.push(val);
    this._innerHtmlOverride = val;
    this.ownText = val.replace(/<[^>]+>/g, "");
    this.children = [];
  }

  getAttribute(name: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }
  setAttribute(name: string, val: string): void {
    this.attrs[name] = val;
  }
  removeAttribute(name: string): void {
    delete this.attrs[name];
  }
  getClientRects() {
    return { length: this.visible ? 1 : 0 };
  }
  getBoundingClientRect() {
    return this.visible ? { left: 10, top: 10, width: 24, height: 24 } : { left: 0, top: 0, width: 0, height: 0 };
  }
  matches(selector: string): boolean {
    return matchesSelector(this, selector);
  }
  closest(selector: string): DomNode | null {
    let cur: DomNode | undefined = this;
    while (cur) {
      if (matchesSelector(cur, selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  contains(node: DomNode): boolean {
    return node === this || this.children.some((c) => c.contains(node));
  }
  remove(): void {
    this.isConnected = false;
    if (this.parentElement) {
      this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
    }
  }
  appendChild(child: DomNode): DomNode {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  replaceChildren(...nodes: DomNode[]): void {
    this.ownText = "";
    this.children = [];
    for (const n of nodes) this.appendChild(n);
  }
  cloneNode(deep = false): DomNode {
    const copy = new DomNode(this.tagName, this.ownText, { ...this.attrs });
    copy.visible = this.visible;
    copy.disabled = this.disabled;
    if (deep) {
      for (const child of this.children) {
        const childCopy = child.cloneNode(true);
        childCopy.parentElement = copy;
        copy.children.push(childCopy);
      }
    }
    return copy;
  }
  querySelectorAll(selector: string): DomNode[] {
    const results: DomNode[] = [];
    const walk = (node: DomNode) => {
      for (const child of node.children) {
        if (matchesSelector(child, selector)) results.push(child);
        walk(child);
      }
    };
    walk(this);
    return results;
  }
  querySelector(selector: string): DomNode | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

async function createContentHarness(options?: {
  hostname?: string;
  execCommand?: (cmd: string, showUi?: boolean, val?: string) => boolean;
}) {
  const html = new DomNode("html");
  const body = new DomNode("body", "", {}, html);
  const location = {
    href: "https://gemini.google.com/app",
    origin: "https://gemini.google.com",
    pathname: "/app",
    hostname: options?.hostname ?? "gemini.google.com",
  };
  let time = 0;
  const docDispatchedEvents: Array<{ type: string }> = [];
  const winDispatchedEvents: Array<{ type: string }> = [];

  class MockDataTransfer {
    private data = new Map<string, string>();
    items = { add: () => {} };
    setData(type: string, val: string) {
      this.data.set(type, val);
    }
    getData(type: string) {
      return this.data.get(type) ?? "";
    }
    get files() {
      return [];
    }
  }

  class MockClipboardEvent {
    readonly clipboardData: unknown;
    readonly bubbles: boolean;
    readonly cancelable: boolean;
    constructor(
      readonly type: string,
      init?: { clipboardData?: unknown; bubbles?: boolean; cancelable?: boolean },
    ) {
      this.clipboardData = init?.clipboardData;
      this.bubbles = Boolean(init?.bubbles);
      this.cancelable = Boolean(init?.cancelable);
    }
  }

  class MockInputEvent {
    readonly inputType: string;
    readonly data: string | null;
    readonly bubbles: boolean;
    readonly cancelable: boolean;
    constructor(
      readonly type: string,
      init?: { inputType?: string; data?: string | null; bubbles?: boolean; cancelable?: boolean },
    ) {
      this.inputType = init?.inputType ?? "";
      this.data = init?.data ?? null;
      this.bubbles = Boolean(init?.bubbles);
      this.cancelable = Boolean(init?.cancelable);
    }
  }

  const documentObj = {
    body,
    documentElement: html,
    hidden: false,
    readyState: "complete",
    title: "Gemini",
    querySelectorAll: body.querySelectorAll.bind(body),
    querySelector: body.querySelector.bind(body),
    createElement: (tag: string) => new DomNode(tag),
    createDocumentFragment: () => new DomNode("fragment"),
    createRange: () => ({
      selectNodeContents: () => {},
      collapse: () => {},
    }),
    execCommand: options?.execCommand ?? vi.fn(() => false),
    dispatchEvent: (ev: { type: string }) => {
      docDispatchedEvents.push(ev);
      return true;
    },
  };

  const windowObj: Record<string, unknown> = {
    location,
    getSelection: () => ({
      removeAllRanges: () => {},
      addRange: () => {},
    }),
    dispatchEvent: (ev: { type: string }) => {
      winDispatchedEvents.push(ev);
      return true;
    },
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
  };

  const context = vm.createContext({
    document: documentObj,
    window: windowObj,
    location,
    chrome: {
      runtime: {
        sendMessage({ ms }: { ms: number }, done: () => void) {
          time += ms;
          done();
        },
      },
    },
    Date: { now: () => time },
    DataTransfer: MockDataTransfer,
    ClipboardEvent: MockClipboardEvent,
    InputEvent: MockInputEvent,
    Event: class {
      constructor(readonly type: string) {}
    },
    CustomEvent: class {
      constructor(readonly type: string) {}
    },
    KeyboardEvent: class {},
    URL,
    performance,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
  });

  vm.runInContext(await readFile("extension/content.js", "utf8"), context);
  const api = (windowObj as { __geminiMcpContentApi: { dispatchAction: (m: Record<string, unknown>) => Promise<unknown> } })
    .__geminiMcpContentApi;

  return {
    html,
    body,
    documentObj,
    docDispatchedEvents,
    winDispatchedEvents,
    dispatch: api.dispatchAction,
  };
}

async function readContentScriptSelectors(): Promise<Record<string, string[]>> {
  const src = await readFile("extension/content.js", "utf8");
  const match = src.match(/const SELECTORS = (\{[\s\S]*?\n  \});/);
  if (!match) throw new Error("Failed to locate SELECTORS block in extension/content.js");
  return vm.runInNewContext(`(${match[1]})`) as Record<string, string[]>;
}

function buildCapsuleComposer(
  parent: DomNode,
  opts?: { initialText?: string; sendAttrs?: Record<string, string>; iconAttr?: "fonticon" | "data-mat-icon-name" },
) {
  const form = new DomNode("form", "", {}, parent);
  const editor = new DomNode(
    "div",
    opts?.initialText ?? "",
    {
      "data-test-id": "prompt-input",
      "data-lexical-editor": "true",
      contenteditable: "true",
      role: "textbox",
    },
    form,
  );
  const sendBtn = new DomNode("button", "", opts?.sendAttrs ?? {}, form);
  if (opts?.iconAttr) {
    new DomNode("mat-icon", "", { [opts.iconAttr]: "send" }, sendBtn);
  }
  return { form, editor, sendBtn };
}

describe("Gemini React/Base UI + Lexical Capsule dual-DOM compatibility", () => {
  it("defines aligned dual-DOM selectors in src/browser/selectors.ts and extension/content.js", async () => {
    const extSelectors = await readContentScriptSelectors();

    for (const [label, sel] of [
      ["src/browser/selectors.ts", SELECTORS],
      ["extension/content.js", extSelectors],
    ] as const) {
      expect(sel.composer[0], label).toBe('div[data-test-id="prompt-input"][data-lexical-editor="true"]');
      expect(sel.composer[1], label).toBe('div[data-lexical-editor="true"][contenteditable="true"]');
      expect(sel.composer.indexOf('rich-textarea div.ql-editor[contenteditable="true"]'), label).toBeGreaterThan(1);

      expect(sel.sendButton, label).toContain('button[data-test-id="send-button"]:not([disabled]):not([aria-disabled="true"])');
      expect(sel.sendButton, label).toContain('button[data-testid="send-button"]:not([disabled]):not([aria-disabled="true"])');
      expect(sel.sendButton, label).toContain('button:has([fonticon="send"]):not([disabled]):not([aria-disabled="true"])');
      expect(sel.sendButton, label).toContain('button:has([data-mat-icon-name="send"]):not([disabled]):not([aria-disabled="true"])');
      expect(sel.sendButton, label).toContain('gem-icon-button.send-button.submit button:not([disabled]):not([aria-disabled="true"])');

      expect(sel.stopButton, label).toContain('button[data-test-id="stop-button"]');
      expect(sel.stopButton, label).toContain('button[data-testid="stop-button"]');
      expect(sel.stopButton, label).toContain('button:has([fonticon="stop"])');
      expect(sel.stopButton, label).toContain('button:has(.stop-icon)');
      expect(sel.stopButton, label).toContain("gem-icon-button.send-button.stop button");

      expect(sel.userQuery, label).toEqual([
        "user-query",
        'section[data-test-id="user-query"]',
        '[data-test-id="user-query"]',
        ".user-query-container",
      ]);
      expect(sel.modelResponse, label).toEqual([
        "model-response",
        'section[data-test-id="model-response"]',
        '[data-test-id="model-response"]',
        ".model-response-container",
      ]);

      const msgContentIdx = sel.responseContent.indexOf("message-content");
      expect(msgContentIdx, label).toBeGreaterThanOrEqual(0);
      expect(sel.responseContent.indexOf("[data-model-response-turn-id] .markdown"), label).toBeGreaterThan(msgContentIdx);
      expect(sel.responseContent.indexOf("[data-model-response-turn-id]"), label).toBeGreaterThan(msgContentIdx);
    }

    // Verify actual CSS selector matching against both Capsule DOM and Legacy Angular/Quill DOM
    const root = new DomNode("div");
    const capsule = buildCapsuleComposer(root, { iconAttr: "fonticon" });
    const capsuleUser = new DomNode("section", "", { "data-test-id": "user-query" }, root);
    const capsuleResp = new DomNode("section", "", { "data-test-id": "model-response" }, root);
    const capsuleTurn = new DomNode("div", "", { "data-model-response-turn-id": "turn_1" }, capsuleResp);
    const capsuleMd = new DomNode("div", "Answer", { class: "markdown" }, capsuleTurn);

    expect(SELECTORS.composer.some((s) => capsule.editor.matches(s))).toBe(true);
    expect(SELECTORS.sendButton.some((s) => capsule.sendBtn.matches(s))).toBe(true);
    expect(SELECTORS.userQuery.some((s) => capsuleUser.matches(s))).toBe(true);
    expect(SELECTORS.modelResponse.some((s) => capsuleResp.matches(s))).toBe(true);
    expect(SELECTORS.responseContent.some((s) => capsuleMd.matches(s))).toBe(true);
  });

  it("readUserQueryText strips .screen-reader-user-query-label and .cdk-visually-hidden on legacy and capsule turns", async () => {
    const { body, dispatch } = await createContentHarness();

    // Legacy Angular turn
    const legacyUser = new DomNode("user-query", "", {}, body);
    const legacyContent = new DomNode("user-query-content", "", {}, legacyUser);
    new DomNode("span", "You said ", { class: "cdk-visually-hidden" }, legacyContent);
    new DomNode("p", "Legacy query text", { class: "query-text" }, legacyContent);
    const legacyResp = new DomNode("model-response", "", {}, body);
    new DomNode("message-content", "Legacy reply", {}, legacyResp);

    // Capsule turn using div[data-testid="user-prompt-content"]
    const capsuleUser = new DomNode("section", "", { "data-test-id": "user-query" }, body);
    new DomNode("span", "You said ", { class: "screen-reader-user-query-label" }, capsuleUser);
    const capsulePromptContent = new DomNode("div", "", { "data-testid": "user-prompt-content" }, capsuleUser);
    new DomNode("span", "Hidden prefix ", { class: "screen-reader-user-query-label" }, capsulePromptContent);
    new DomNode("span", "Extra hidden ", { class: "cdk-visually-hidden" }, capsulePromptContent);
    new DomNode("p", "Capsule query text", {}, capsulePromptContent);
    const capsuleResp = new DomNode("section", "", { "data-test-id": "model-response" }, body);
    const turnBody = new DomNode("div", "", { "data-model-response-turn-id": "t2" }, capsuleResp);
    new DomNode("div", "Capsule reply", { class: "markdown" }, turnBody);

    // Capsule fallback (no inner contentNode, only direct children)
    const fallbackUser = new DomNode("section", "", { "data-test-id": "user-query" }, body);
    new DomNode("span", "Screen reader label ", { class: "screen-reader-user-query-label" }, fallbackUser);
    new DomNode("span", "CDK hidden ", { class: "cdk-visually-hidden" }, fallbackUser);
    new DomNode("p", "Fallback capsule query", {}, fallbackUser);
    const fallbackResp = new DomNode("section", "", { "data-test-id": "model-response" }, body);
    new DomNode("div", "Fallback reply", { "data-model-response-turn-id": "t3" }, fallbackResp);

    const turns = (await dispatch({
      action: "extract_raw_conversation",
      lastNTurns: 5,
      includeThoughts: false,
    })) as Array<{ index: number; userText: string; raw: { plainText: string } }>;

    expect(turns).toHaveLength(3);
    expect(turns[0].userText).toBe("Legacy query text");
    expect(turns[1].userText).toBe("Capsule query text");
    expect(turns[1].raw.plainText).toBe("Capsule reply");
    expect(turns[2].userText).toBe("Fallback capsule query");
    expect(turns[2].raw.plainText).toBe("Fallback reply");
  });

  it.each([
    ["dialog", "div", { role: "dialog" }],
    ["menu", "div", { role: "menu" }],
    ["listbox", "div", { role: "listbox" }],
    ["nav", "nav", {}],
    ["aside", "aside", {}],
    ["user-query", "user-query", {}],
    ["model-response", "model-response", {}],
    ["section user-query", "section", { "data-test-id": "user-query" }],
    ["section model-response", "section", { "data-test-id": "model-response" }],
  ])("isCandidateSendButton rejects send-button inside %s chrome", async (_name, tag, attrs) => {
    const { body, dispatch } = await createContentHarness({ hostname: "localhost" });
    const form = new DomNode("form", "", {}, body);
    const editor = new DomNode(
      "div",
      "",
      { "data-test-id": "prompt-input", "data-lexical-editor": "true", contenteditable: "true" },
      form,
    );
    editor.dispatchEvent.mockImplementation(() => {
      editor.textContent = "hello";
      return false;
    });
    const chrome = new DomNode(tag, "", attrs, body);
    const decoy = new DomNode("button", "Send", { "data-test-id": "send-button" }, chrome);

    await expect(dispatch({ action: "submit_prompt", prompt: "hello" })).rejects.toThrow(
      /Send button did not become enabled\/clickable/,
    );
    expect(decoy.click).not.toHaveBeenCalled();
  });

  it.each([
    ["mic", "fonticon"],
    ["graphic_eq", "data-mat-icon-name"],
    ["stop", "svgicon"],
    ["stop_circle", "fonticon"],
    ["add", "fonticon"],
    ["attach_file", "data-mat-icon-name"],
    ["tune", "mat-icon-text"],
    ["close", "mat-icon-text"],
    ["menu", "fonticon"],
  ])("isCandidateSendButton rejects non-send icon %s (%s) while accepting fonticon='send'", async (iconName, mode) => {
    const { body, dispatch } = await createContentHarness({ hostname: "localhost" });
    const form = new DomNode("form", "", {}, body);
    const editor = new DomNode(
      "div",
      "",
      { "data-test-id": "prompt-input", "data-lexical-editor": "true", contenteditable: "true" },
      form,
    );
    editor.dispatchEvent.mockImplementation(() => {
      editor.textContent = "hello";
      return false;
    });

    // Place a decoy button inside the same composer that matches a broad send selector but carries non-send icon metadata
    const container = new DomNode("div", "", { class: "send-button-container" }, form);
    const nonSendBtn = new DomNode("button", "", { "data-test-id": "send-button" }, container);
    if (mode === "mat-icon-text") {
      new DomNode("mat-icon", ` ${iconName} `, {}, nonSendBtn);
    } else {
      new DomNode("mat-icon", "", { [mode]: iconName }, nonSendBtn);
    }

    // Place the real icon-only fonticon="send" button (no aria-label or text)
    const realSendBtn = new DomNode("button", "", {}, form);
    new DomNode("mat-icon", "", { fonticon: "send" }, realSendBtn);
    realSendBtn.click.mockImplementation(() => {
      new DomNode("section", "hello", { "data-test-id": "user-query" }, body);
    });

    await expect(dispatch({ action: "submit_prompt", prompt: "hello" })).resolves.toMatchObject({
      prevUserCount: 0,
    });
    expect(nonSendBtn.click).not.toHaveBeenCalled();
    expect(realSendBtn.click).toHaveBeenCalledOnce();
  });

  it("findSendButton prefers composer-scoped button over document-wide decoy", async () => {
    const { body, dispatch } = await createContentHarness({ hostname: "localhost" });

    // Document-wide decoy placed BEFORE the composer in DOM order
    const externalDecoy = new DomNode("button", "Send", { "data-test-id": "send-button" }, body);

    const { editor, sendBtn } = buildCapsuleComposer(body, { iconAttr: "fonticon" });
    editor.dispatchEvent.mockImplementation(() => {
      editor.textContent = "scoped prompt";
      return false;
    });
    sendBtn.click.mockImplementation(() => {
      new DomNode("section", "scoped prompt", { "data-test-id": "user-query" }, body);
    });

    await expect(dispatch({ action: "submit_prompt", prompt: "scoped prompt" })).resolves.toMatchObject({
      prevUserCount: 0,
    });
    expect(externalDecoy.click).not.toHaveBeenCalled();
    expect(sendBtn.click).toHaveBeenCalledOnce();
  });

  it("submitPrompt Lexical path avoids innerHTML overwrite, bypasses Quill injection, and avoids double-paste", async () => {
    const execCommand = vi.fn((cmd: string) => {
      if (cmd === "delete") {
        // Leave stale text partially intact first to exercise the beforeinput deleteContentBackward fallback
        return false;
      }
      return false;
    });
    const { body, html, docDispatchedEvents, winDispatchedEvents, dispatch } = await createContentHarness({
      hostname: "gemini.google.com",
      execCommand,
    });

    // Model switcher required on live gemini.google.com host check
    new DomNode("button", "Fast", { "data-test-id": "bard-mode-menu-button" }, body);

    const { editor, sendBtn } = buildCapsuleComposer(body, {
      initialText: "stale draft",
      sendAttrs: { "data-test-id": "send-button" },
    });

    const dispatchedEvents: Array<{ type: string; inputType?: string; pastedText?: string }> = [];
    let pasteCount = 0;
    editor.dispatchEvent.mockImplementation((ev: unknown) => {
      const evt = ev as { type: string; inputType?: string; clipboardData?: { getData: (t: string) => string } };
      if (evt.type === "beforeinput" && evt.inputType === "deleteContentBackward") {
        dispatchedEvents.push({ type: evt.type, inputType: evt.inputType });
        editor.textContent = "";
        return true;
      }
      if (evt.type === "paste") {
        pasteCount++;
        const pastedText = evt.clipboardData?.getData("text/plain") ?? "";
        dispatchedEvents.push({ type: evt.type, pastedText });
        // Simulate Lexical/React async reconciliation completing after a short delay
        Promise.resolve().then(() => {
          editor.textContent = pastedText;
        });
        return false; // preventDefault() called by Lexical
      }
      return true;
    });
    sendBtn.click.mockImplementation(() => {
      new DomNode("section", "fresh lexical prompt", { "data-test-id": "user-query" }, body);
      editor.textContent = "";
    });

    await expect(dispatch({ action: "submit_prompt", prompt: "fresh lexical prompt" })).resolves.toMatchObject({
      prevUserCount: 0,
    });

    expect(editor.innerHtmlSets).toEqual([]);
    expect(html.getAttribute("data-gemini-mcp-prompt")).toBeNull();
    expect(
      [...docDispatchedEvents, ...winDispatchedEvents].some((e) => e.type === "__gemini_mcp_inject_prompt"),
    ).toBe(false);
    expect(
      [...docDispatchedEvents, ...winDispatchedEvents].some((e) => e.type === "__gemini_mcp_clear_composer"),
    ).toBe(false);
    expect(execCommand).toHaveBeenCalledWith("delete", false);
    expect(execCommand).not.toHaveBeenCalledWith("insertText", false, expect.anything());
    expect(dispatchedEvents).toEqual([
      { type: "beforeinput", inputType: "deleteContentBackward" },
      { type: "paste", pastedText: "fresh lexical prompt" },
    ]);
    expect(pasteCount).toBe(1);
    expect(sendBtn.click).toHaveBeenCalledOnce();
  });

  it("submitPrompt Lexical path never falls back to innerHTML or insertText when paste does not land", async () => {
    const execCommand = vi.fn(() => false);
    const { body, dispatch } = await createContentHarness({
      hostname: "localhost",
      execCommand,
    });

    const { editor } = buildCapsuleComposer(body, {
      sendAttrs: { "data-test-id": "send-button" },
    });

    let pasteCount = 0;
    editor.dispatchEvent.mockImplementation((ev: unknown) => {
      const evt = ev as { type: string };
      if (evt.type === "paste") pasteCount++;
      return true;
    });

    await expect(dispatch({ action: "submit_prompt", prompt: "never overwrite" })).rejects.toThrow(
      /Composer content mismatch/,
    );
    expect(pasteCount).toBe(1);
    expect(editor.innerHtmlSets).toEqual([]);
    expect(execCommand).not.toHaveBeenCalledWith("insertText", false, expect.anything());
  });
});
