import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

export const ROOT = join(homedir(), '.gemini', 'orchestrator');
export const BRIDGE = resolve(process.env.GEMINI_BRIDGE_DIST ||
  join(homedir(), '.gemini', 'mcp-servers', 'gemini-app-mcp', 'dist', 'index.js'));

export function validateProfile(p) {
  if (typeof p?.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(p.id))
    throw new TypeError('invalid profile id');
  if (!Number.isInteger(p.port) || p.port < 1024 || p.port > 65535)
    throw new TypeError('port must be 1024..65535');
  if (typeof p.chrome !== 'string' || !p.chrome.trim() || p.chrome !== p.chrome.trim() || /[\x00-\x1f]/.test(p.chrome))
    throw new TypeError('invalid Chrome profile');
  if (!Number.isFinite(p.weight) || p.weight <= 0) throw new TypeError('weight must be positive');
  if (typeof p.enabled !== 'boolean') throw new TypeError('enabled must be boolean');
  if (!Array.isArray(p.caps) || p.caps.some(c => typeof c !== 'string' || !c.trim()))
    throw new TypeError('caps must be string[]');
  return p;
}

export function profilePaths(profile, root = ROOT) {
  const dir = join(resolve(root), 'bridge-' + validateProfile(profile).id);
  return { dir, config: join(dir, 'bridge.json'), session: join(dir, 'sessions.json'),
    cleanup: join(dir, 'cleanup-queue.json') };
}

function launch(profile, paths, start, entry) {
  // Never inherit another instance's pairing, account, Chrome or CDP settings.
  const env = {};
  for (const key of ['PATH', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'SystemRoot',
    'TEMP', 'TMP', 'TMPDIR', 'LANG', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME']) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  Object.assign(env, {
    GEMINI_DRIVER: 'extension', GEMINI_EXTENSION_PORT: String(profile.port),
    GEMINI_BRIDGE_CONFIG_PATH: paths.config, GEMINI_SESSIONS_PATH: paths.session,
    GEMINI_CLEANUP_QUEUE_PATH: paths.cleanup,
  });
  return start(process.execPath, [entry, '--connect'], {
    env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function unpack(result) {
  let value = result?.structuredContent;
  if (!isObject(value)) {
    const text = result?.content?.find?.(part => part.type === 'text')?.text;
    try { value = JSON.parse(text); } catch { throw new Error('Bridge returned non-JSON tool content'); }
  }
  if (!isObject(value)) throw new Error('Bridge tool result must be an object');
  // Bridge uses isError for structured business failures (including offline).
  return result.isError ? { ...value, ok: false } : value;
}

export function connect(profile, { start = spawn, mkdir = mkdirSync, timeout = 600_000, entry = BRIDGE } = {}) {
  const paths = profilePaths(profile);
  if (!profile.enabled) throw new Error('profile disabled');
  mkdir(paths.dir, { recursive: true, mode: 0o700 });
  const child = launch(profile, paths, start, entry);
  const pending = new Map();
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let sequence = 0, stopped, ready;
  const closed = new Promise(resolveClose => child.once('close', resolveClose));

  function stop(reason) {
    if (stopped) return;
    stopped = reason;
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      item.reject(reason);
    }
    pending.clear();
    lines.close();
    child.stdin.end();
    const timer = setTimeout(() => child.kill('SIGKILL'), 1200);
    closed.then(() => clearTimeout(timer));
  }
  const disconnected = () => stop(new Error('Bridge stdio disconnected'));
  for (const stream of [child, child.stdin, child.stdout, lines]) stream.on('error', disconnected);
  child.once('close', disconnected);
  lines.once('close', disconnected);

  function send(payload) {
    if (stopped) throw stopped;
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...payload }) + '\n');
  }
  lines.on('line', line => {
    if (stopped || !line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return stop(new Error('invalid Bridge JSON')); }
    if (msg?.jsonrpc !== '2.0') return stop(new Error('invalid JSON-RPC version'));
    if (msg.method) {
      if (msg.id != null) send(msg.method === 'ping' ? { id: msg.id, result: {} } :
        { id: msg.id, error: { code: -32601, message: 'Method not found' } });
      return;
    }
    const item = pending.get(msg.id);
    if (!item) return;
    pending.delete(msg.id);
    clearTimeout(item.timer);
    if (msg.error) item.reject(Object.assign(new Error(msg.error.message || 'MCP error'), { code: msg.error.code }));
    else if (isObject(msg.result)) item.resolve(msg.result);
    else item.reject(new Error('invalid MCP result'));
  });

  function request(method, params, ms) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => stop(new Error('Bridge timeout: ' + method)), ms);
      pending.set(id, { resolve, reject, timer });
      try { send({ id, method, params }); }
      catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
    });
  }
  async function initialize() {
    const hello = await request('initialize', {
      protocolVersion: '2025-06-18', capabilities: {},
      clientInfo: { name: 'gemini-orchestrator', version: '1.0.0' },
    }, Math.min(timeout, 30_000));
    if (!['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(hello.protocolVersion))
      throw new Error('unsupported MCP version');
    send({ method: 'notifications/initialized' });
  }
  return {
    async call(name, args = {}) {
      if (stopped) throw stopped;
      if (typeof name !== 'string' || !name.trim() || !isObject(args)) throw new TypeError('invalid tool call');
      ready ??= initialize().catch(error => { stop(error); throw error; });
      await ready;
      const limit = name === 'gemini_status' ? Math.min(timeout, 20_000) : timeout;
      return unpack(await request('tools/call', { name, arguments: args }, limit));
    },
    async close() {
      stop(new Error('worker closed'));
      await closed;
    },
  };
}
