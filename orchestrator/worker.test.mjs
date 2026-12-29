import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { join } from 'node:path';
import { BRIDGE, TOOL_TIMEOUTS, classifyBridgeError, connect, profilePaths, validateProfile } from './worker.mjs';
import { runCli, PROFILE_FILE } from './profiles.mjs';

const profile = { id: 'work', chrome: 'Profile 1', port: 18823, enabled: true, weight: 2, caps: ['chat'] };

function mockWorker(t, { hello = true, timeout = 2000 } = {}) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
  const sent = [];
  const reply = (id, result) => {
    const data = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\r\n');
    child.stdout.write(data.subarray(0, 4));
    child.stdout.write(data.subarray(4));
  };
  child.stdin.on('data', chunk => {
    assert.equal(chunk.at(-1), 10);
    const msg = JSON.parse(chunk.toString());
    sent.push(msg);
    if (hello && msg.method === 'initialize') reply(msg.id, { protocolVersion: msg.params.protocolVersion });
    if (msg.method === 'tools/call') child.emit('call', msg);
  });
  child.stdin.once('finish', () => child.emit('close', 0));
  let command, dir;
  const client = connect(profile, {
    timeout, mkdir(path) { dir = path; }, start(...args) { command = args; return child; },
  });
  t.after(() => client.close());
  return { client, sent, child, command, dir, reply };
}

test('original --connect gets per-profile file paths and no inherited pairing settings', t => {
  const { command: [exe, args, { env }], dir } = mockWorker(t);
  assert.equal(exe, process.execPath);
  assert.deepEqual(args, [BRIDGE, '--connect']);
  assert.equal(env.GEMINI_DRIVER, 'extension');
  assert.equal(env.GEMINI_EXTENSION_PORT, '18823');
  assert.equal(env.GEMINI_BRIDGE_CONFIG_PATH, join(dir, 'bridge.json'));
  assert.equal(env.GEMINI_SESSIONS_PATH, join(dir, 'sessions.json'));
  assert.equal(env.GEMINI_CLEANUP_QUEUE_PATH, join(dir, 'cleanup-queue.json'));
  assert.equal(env.GEMINI_EXTENSION_TOKEN, undefined);
  assert.equal(env.GEMINI_AUTH_USER_POOL, undefined);
  const other = profilePaths({ ...profile, id: 'home', port: 18824, chrome: 'Default' });
  for (const key of Object.keys(other)) assert.notEqual(other[key], profilePaths(profile)[key]);
});

test('one handshake, out-of-order calls, structured and text JSON', async t => {
  const { client, sent, child, reply } = mockWorker(t);
  const first = once(child, 'call');
  const a = client.call('gemini_ask', { prompt: '测试' });
  const b = client.call('gemini_poll', { jobId: 'mock' });
  await first;
  assert.deepEqual(sent.map(m => m.method), ['initialize', 'notifications/initialized', 'tools/call', 'tools/call']);
  assert.deepEqual(sent[2].params, { name: 'gemini_ask', arguments: { prompt: '测试' } });
  reply(sent[3].id, { content: [{ type: 'text', text: '{"ok":true}' }] });
  reply(sent[2].id, { structuredContent: { answer: '收到' }, content: [] });
  assert.deepEqual(await Promise.all([a, b]), [{ answer: '收到' }, { ok: true }]);
});

test('offline remains inspectable; RPC errors and invalid content reject', async t => {
  const { client, child, reply } = mockWorker(t);
  child.on('call', ({ id, params }) => {
    if (params.name === 'offline') reply(id, { isError: true, structuredContent: { offline: true } });
    else if (params.name === 'bad') reply(id, { content: [{ type: 'text', text: 'bad' }] });
    else child.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'missing' } }) + '\n');
  });
  assert.deepEqual(await client.call('offline'), { ok: false, offline: true });
  await assert.rejects(client.call('rpc'), { code: -32601 });
  await assert.rejects(client.call('bad'), /non-JSON/);
});

test('disconnect and repeated close settle pending and future calls', async t => {
  const { client, child } = mockWorker(t);
  const seen = once(child, 'call');
  const result = client.call('test');
  await seen;
  child.emit('close', 1);
  await assert.rejects(result, /disconnected/);
  await assert.rejects(client.call('again'), /disconnected/);
  await Promise.all([client.close(), client.close()]);
});

test('initialize timeout ends the transport without retries', async t => {
  const { client, sent } = mockWorker(t, { hello: false, timeout: 20 });
  await assert.rejects(client.call('test'), /timeout/);
  assert.equal(sent.length, 1);
});

test('reject unsafe id, invalid fields and disabled workers before I/O', () => {
  for (const patch of [{ id: '..' }, { id: 'a/b' }, { chrome: ' ' }, { weight: 0 }, { caps: [3] }, { port: 1023 }])
    assert.throws(() => validateProfile({ ...profile, ...patch }), TypeError);
  assert.throws(() => connect({ ...profile, enabled: false }, { mkdir: assert.fail, start: assert.fail }), /disabled/);
});

function memoryCli(open = assert.fail) {
  const data = new Map();
  const io = {
    readFileSync(path) {
      assert.equal(path, PROFILE_FILE);
      if (!data.has(path)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return data.get(path);
    },
    mkdirSync() {},
    writeFileSync(path, text) { data.set(path, text); },
    renameSync(src, dst) { data.set(dst, data.get(src)); data.delete(src); },
    existsSync(path) { assert.equal(path, BRIDGE); return true; },
  };
  return (...argv) => runCli(argv, { io, open });
}
const setup = ['setup', '--id', 'work', '--chrome', 'Profile 1', '--port', '18823'];

test('empty by default, explicit setup, duplicate isolation, enable and disable', async () => {
  const cli = memoryCli();
  assert.deepEqual(await cli('list'), []);
  await assert.rejects(cli('setup', '--id', 'unknown'));
  assert.equal((await cli(...setup, '--caps', 'chat,image')).enabled, false);
  assert.deepEqual((await cli('list'))[0].caps, ['chat', 'image']);
  await assert.rejects(cli(...setup), /duplicate id/);
  await assert.rejects(cli('setup', '--id', 'x', '--port', '18823', '--chrome', 'x'), /duplicate port/);
  await assert.rejects(cli('setup', '--id', 'x', '--port', '18824', '--chrome', 'profile 1'), /duplicate Chrome/);
  assert.equal((await cli('check')).profiles.length, 1);
  assert.equal((await cli('enable', '--id', 'work')).enabled, true);
  assert.equal((await cli('disable', '--id', 'work')).enabled, false);
});

test('online probe is explicit, status-only, closes and never enables the entry', async () => {
  let closed = 0;
  const cli = memoryCli(p => ({
    call(name, args) {
      assert.equal(p.port, profile.port);
      assert.equal(name, 'gemini_status');
      assert.deepEqual(args, { ensureOpen: false });
      return { diagnostics: { extensionConnected: true } };
    },
    close() { closed++; },
  }));
  await cli(...setup);
  await assert.rejects(cli('check', '--online'), /registered/);
  assert.equal((await cli('check', '--id', 'work', '--online')).connected, true);
  assert.equal((await cli('list'))[0].enabled, false);
  assert.equal(closed, 1);
});

test('classifyBridgeError classifies all 5 categories and error codes', () => {
  assert.deepEqual(
    classifyBridgeError(new Error('Could not establish connection. Receiving end does not exist.')),
    { kind: 'ipc_undelivered', isConnectionError: true, retryableWakeup: true },
  );
  assert.deepEqual(
    classifyBridgeError(Object.assign(
      new Error('Chrome extension is not connected to ws://127.0.0.1:18823/gemini-mcp'),
      { code: 'EXTENSION_DISCONNECTED', isConnectionError: true },
    )),
    { kind: 'ipc_undelivered', isConnectionError: true, retryableWakeup: true },
  );
  assert.deepEqual(
    classifyBridgeError(Object.assign(
      new Error('Chrome extension disconnected before RPC completed.'),
      { code: 'EXTENSION_DISCONNECTED', isConnectionError: true },
    )),
    { kind: 'transport_closed', isConnectionError: true, retryableWakeup: false },
  );
  assert.deepEqual(
    classifyBridgeError(Object.assign(
      new Error('Chrome extension heartbeat timed out.'),
      { code: 'EXTENSION_DISCONNECTED', isConnectionError: true },
    )),
    { kind: 'transport_closed', isConnectionError: true, retryableWakeup: false },
  );
  assert.deepEqual(
    classifyBridgeError(Object.assign(new Error('Bridge tool timeout: gemini_poll'), { code: 'TOOL_TIMEOUT' })),
    { kind: 'timeout', isConnectionError: false, retryableWakeup: false },
  );
  assert.deepEqual(
    classifyBridgeError(Object.assign(new Error('Extension RPC "ask" timed out after 30000ms.'), { code: 'RPC_TIMEOUT' })),
    { kind: 'timeout', isConnectionError: false, retryableWakeup: false },
  );
  assert.deepEqual(
    classifyBridgeError(new Error('Bridge stdio disconnected')),
    { kind: 'transport_closed', isConnectionError: true, retryableWakeup: false },
  );
  assert.deepEqual(
    classifyBridgeError(new Error('Resource exhausted (429 rate limit)')),
    { kind: 'quota', isConnectionError: false, retryableWakeup: false },
  );
  assert.deepEqual(
    classifyBridgeError(new Error('Invalid prompt argument')),
    { kind: 'business', isConnectionError: false, retryableWakeup: false },
  );
});

test('TOOL_TIMEOUTS exports expected layered defaults', () => {
  assert.deepEqual(TOOL_TIMEOUTS, {
    status: 20_000,
    healthPing: 8_000,
    poll: 65_000,
    ask: 150_000,
    listModels: 25_000,
    default: 600_000,
  });
});

test('single tools/call timeout rejects with TOOL_TIMEOUT without closing worker', async t => {
  const { client, child, reply } = mockWorker(t, { timeout: 2000 });
  child.on('call', ({ id, params }) => {
    if (params.name === 'gemini_status') {
      // Never reply on first status call to trigger per-call timeout
      return;
    }
    reply(id, { structuredContent: { ok: true, recovered: true }, content: [] });
  });
  await assert.rejects(
    client.call('gemini_status', { ensureOpen: false }, { timeoutMs: 30 }),
    err => err.code === 'TOOL_TIMEOUT' && err.isConnectionError === false && /Bridge tool timeout: gemini_status/.test(err.message),
  );
  assert.deepEqual(await client.call('gemini_list_models', {}), { ok: true, recovered: true });
});

test('opts.timeoutMs overrides per-tool timeout without leaking into MCP arguments', async t => {
  const { client, child, sent, reply } = mockWorker(t, { timeout: 2000 });
  child.on('call', ({ id }) => {
    reply(id, { structuredContent: { ok: true }, content: [] });
  });
  await client.call('gemini_status', { ensureOpen: false }, { timeoutMs: 500 });
  const toolCall = sent.find(m => m.method === 'tools/call');
  assert.deepEqual(toolCall.params, {
    name: 'gemini_status',
    arguments: { ensureOpen: false },
  });
});
