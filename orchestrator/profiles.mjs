import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { BRIDGE, ROOT, connect, profilePaths, validateProfile } from './worker.mjs';

export const PROFILE_FILE = join(ROOT, 'profiles.json');

function validateAll(profiles) {
  if (!Array.isArray(profiles)) throw new TypeError('profiles.json must be an array');
  const ids = new Set(), ports = new Set(), labels = new Set();
  for (const profile of profiles) {
    const { id, chrome, port } = validateProfile(profile);
    if (ids.has(id.toLowerCase())) throw new Error('duplicate id');
    if (ports.has(port)) throw new Error('duplicate port');
    if (labels.has(chrome.normalize().toLowerCase())) throw new Error('duplicate Chrome profile');
    ids.add(id.toLowerCase());
    ports.add(port);
    labels.add(chrome.normalize().toLowerCase());
  }
  return profiles;
}

export function loadProfiles(file = PROFILE_FILE, io = fs) {
  let raw;
  try { raw = io.readFileSync(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  try { return validateAll(JSON.parse(raw)); }
  catch (error) {
    if (error instanceof SyntaxError) throw new Error('invalid profiles.json');
    throw error;
  }
}

export function saveProfiles(profiles, file = PROFILE_FILE, io = fs) {
  validateAll(profiles);
  io.mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + randomUUID() + '.tmp';
  io.writeFileSync(tmp, JSON.stringify(profiles, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  try { io.renameSync(tmp, file); }
  catch (error) { io.unlinkSync(tmp); throw error; }
}

const usage = [
  'node profiles.mjs setup --id ID --chrome "Profile 1" --port PORT [--weight 1] [--caps chat,image]',
  'node profiles.mjs list | check [--id ID] [--online]',
  'node profiles.mjs enable|disable --id ID',
].join('\n');

async function probe(profile, open) {
  // A disabled profile may be paired explicitly, but is never scheduled here.
  const client = open({ ...profile, enabled: true });
  try {
    const status = await client.call('gemini_status', { ensureOpen: false });
    return status.ok !== false && !status.offline && status.diagnostics?.extensionConnected === true;
  } finally { await client.close(); }
}

export async function runCli(argv, { io = fs, open = connect, file = PROFILE_FILE } = {}) {
  const [command, ...args] = argv;
  if (!command || command === '--help' || command === 'help') return usage;
  const str = { type: 'string' };
  const options = {
    setup: { id: str, chrome: str, port: str, weight: str, caps: str },
    list: {}, check: { id: str, online: { type: 'boolean' } },
    enable: { id: str }, disable: { id: str },
  };
  if (!Object.hasOwn(options, command)) throw new Error(usage);
  const { values } = parseArgs({ args, options: options[command] });
  const profiles = loadProfiles(file, io);
  const { id, chrome, online } = values;
  if (command === 'list') return profiles;
  if (command === 'setup') {
    const profile = { id, chrome, port: Number(values.port), weight: Number(values.weight ?? 1),
      enabled: false, caps: values.caps?.split(',').map(cap => cap.trim()) ?? ['Neon','Hydrogen'] };
    saveProfiles([...profiles, profile], file, io);
    return { ...profile, pairingFile: profilePaths(profile, dirname(file)).config,
      next: 'check --id ' + id + ' --online' };
  }
  const selected = profiles.find(p => p.id === id);
  if (!selected && (id !== undefined || online || command !== 'check')) throw new Error('specify a registered --id');
  if (command === 'check') {
    const installed = io.existsSync(BRIDGE);
    const result = { installed, profiles: (selected ? [selected] : profiles).map(p => ({
      id: p.id, chrome: p.chrome, port: p.port, enabled: p.enabled, paths: profilePaths(p, dirname(file)),
    })), ok: installed };
    if (online) {
      result.connected = installed && await probe(selected, open);
      result.ok = result.connected;
    }
    return result;
  }
  selected.enabled = command === 'enable';
  saveProfiles(profiles, file, io);
  return selected;
}

if (import.meta.main) {
  try {
    const result = await runCli(process.argv.slice(2));
    console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
    if (result.ok === false) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}