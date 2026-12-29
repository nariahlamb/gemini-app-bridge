import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import {
  WIN_TASK_PATH,
  TASK_NAME,
  DEFAULT_SERVER_SCRIPT,
  DEFAULT_LOG_DIR,
  HEALTH_URL,
  psLiteral,
  encodePowershellCommand,
  decodePowershellCommand,
  buildRunnerScript,
  buildTaskActionArgs,
  buildQueryTaskScript,
  parseTaskQueryResult,
  checkConflict,
  buildInstallTaskScript,
  buildUninstallTaskScript,
} from './autostart-win.mjs';

const SCRIPT_PATH = path.join(import.meta.dirname, 'autostart-win.mjs');
const APOSTROPHE_DIR = "C:\\Users\\alice'dev\\.gemini\\orchestrator";
const CJK_SERVER_PATH = 'D:\\测试目录\\workspace\\orchestrator\\server.mjs';
const NODE_EXE = "C:\\Users\\alice'dev\\tools\\node.exe";
const LOG_FILE = `${APOSTROPHE_DIR}\\logs\\server.log`;

test('exported constants match specification', () => {
  assert.equal(WIN_TASK_PATH, '\\');
  assert.equal(TASK_NAME, 'GeminiOrchestratorServer');
  assert.equal(DEFAULT_SERVER_SCRIPT, path.join(import.meta.dirname, 'server.mjs'));
  assert.ok(DEFAULT_LOG_DIR.endsWith(path.join('.gemini', 'orchestrator', 'logs')));
  assert.equal(HEALTH_URL, 'http://127.0.0.1:17421/health');
});

test('psLiteral doubles ASCII and PowerShell 5.1 curly single quotes and preserves CJK paths', () => {
  assert.equal(
    psLiteral(APOSTROPHE_DIR),
    `'${APOSTROPHE_DIR.replaceAll("'", "''")}'`,
  );
  assert.equal(
    psLiteral("a\u2018b\u2019c\u201ad\u201be'f"),
    "'a\u2018\u2018b\u2019\u2019c\u201a\u201ad\u201b\u201be''f'",
  );
  assert.equal(psLiteral(CJK_SERVER_PATH), `'${CJK_SERVER_PATH}'`);
});

test('encodePowershellCommand and decodePowershellCommand round-trip Unicode, CJK, and quotes cleanly', () => {
  const runner = buildRunnerScript({
    nodeExe: NODE_EXE,
    serverScript: CJK_SERVER_PATH,
    workDir: path.win32.dirname(CJK_SERVER_PATH),
    logFile: LOG_FILE,
  });

  const encoded = encodePowershellCommand(runner);
  const decoded = decodePowershellCommand(encoded);

  assert.equal(decoded, runner);
  assert.ok(decoded.includes("alice''dev"));
  assert.ok(decoded.includes(CJK_SERVER_PATH));
  assert.ok(!decoded.includes("& '' ''"));
  assert.ok(!decoded.includes("'' ''"));
});

test('buildRunnerScript escapes all paths, derives logs, checks healthUrl, and runs hidden', () => {
  const runner = buildRunnerScript({
    nodeExe: NODE_EXE,
    serverScript: CJK_SERVER_PATH,
    workDir: path.win32.dirname(CJK_SERVER_PATH),
    logFile: LOG_FILE,
    healthUrl: HEALTH_URL,
  });

  assert.ok(runner.includes(`$nodeExe = ${psLiteral(NODE_EXE)}`));
  assert.ok(runner.includes(`$serverScript = ${psLiteral(CJK_SERVER_PATH)}`));
  assert.ok(runner.includes(`$logFile = ${psLiteral(LOG_FILE)}`));
  assert.ok(runner.includes(`$outLog = ${psLiteral(`${APOSTROPHE_DIR}\\logs\\server.out.log`)}`));
  assert.ok(runner.includes(`$errLog = ${psLiteral(`${APOSTROPHE_DIR}\\logs\\server.err.log`)}`));
  assert.ok(runner.includes(`$healthUrl = ${psLiteral(HEALTH_URL)}`));
  assert.ok(runner.includes("New-Item -ItemType Directory -Force -Path $logDir"));
  assert.ok(runner.includes("Invoke-RestMethod -Uri $healthUrl"));
  assert.ok(runner.includes("service -eq 'gmo-v1'"));
  assert.ok(runner.includes('-WindowStyle Hidden'));
  assert.ok(runner.includes('-RedirectStandardOutput $outLog -RedirectStandardError $errLog -PassThru'));
  assert.ok(!runner.includes('cmd /c'));
  assert.ok(!runner.includes("& '' ''"));

  assert.throws(() => buildRunnerScript({ nodeExe: '', serverScript: CJK_SERVER_PATH, logFile: LOG_FILE }));
  assert.throws(() =>
    buildRunnerScript({ nodeExe: NODE_EXE, serverScript: 'C:\\bad"path\\server.mjs', logFile: LOG_FILE }),
  );
});

test('buildInstallTaskScript and buildUninstallTaskScript strictly scope -TaskPath and use -EncodedCommand', () => {
  const installScript = buildInstallTaskScript({
    nodeExe: NODE_EXE,
    serverScript: CJK_SERVER_PATH,
    workDir: path.win32.dirname(CJK_SERVER_PATH),
    logFile: LOG_FILE,
  });
  const uninstallScript = buildUninstallTaskScript();
  const queryScript = buildQueryTaskScript();

  assert.ok(installScript.includes("-TaskPath '\\'"));
  assert.ok(installScript.includes(`-TaskName '${TASK_NAME}'`));
  assert.ok(installScript.includes('-EncodedCommand '));
  assert.ok(installScript.includes('-MultipleInstances IgnoreNew'));
  assert.ok(installScript.includes('-ExecutionTimeLimit ([TimeSpan]::Zero)'));
  assert.ok(installScript.includes('-Hidden'));
  assert.ok(installScript.includes('-AtLogOn'));
  assert.ok(!installScript.includes("& '' ''"));

  const b64Match = installScript.match(/-EncodedCommand ([A-Za-z0-9+/=]+)/);
  assert.ok(b64Match, 'installScript should embed base64 -EncodedCommand payload');
  const decodedAction = decodePowershellCommand(b64Match[1]);
  assert.ok(decodedAction.includes(CJK_SERVER_PATH));
  assert.ok(decodedAction.includes("alice''dev"));

  assert.ok(uninstallScript.includes("Get-ScheduledTask -TaskPath '\\'"));
  assert.ok(uninstallScript.includes("Stop-ScheduledTask -TaskPath '\\'"));
  assert.ok(uninstallScript.includes("Unregister-ScheduledTask -TaskPath '\\'"));
  assert.ok(uninstallScript.includes('ObjectNotFound'));
  assert.ok(uninstallScript.includes('-Confirm:$false'));
  assert.ok(!uninstallScript.includes("& '' ''"));

  assert.ok(queryScript.includes("Get-ScheduledTask -TaskPath '\\'"));
  assert.ok(queryScript.includes('Get-ScheduledTaskInfo'));
  assert.ok(queryScript.includes('ObjectNotFound'));
  assert.ok(queryScript.includes('No MSFT_ScheduledTask objects found'));

  const actionArgs = buildTaskActionArgs('Write-Output 1');
  assert.ok(actionArgs.startsWith('-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand '));
});

test('checkConflict blocks Running and Queued unless force is true', () => {
  assert.equal(checkConflict({ exists: true, state: 'Running' }).conflict, true);
  assert.equal(checkConflict({ exists: true, state: 'Queued' }).conflict, true);
  assert.equal(checkConflict({ exists: true, state: 'Running' }, { force: true }).conflict, false);
  assert.equal(checkConflict({ exists: true, state: 'Queued' }, { force: true }).conflict, false);
  assert.equal(checkConflict({ exists: true, state: 'Ready' }).conflict, false);
  assert.equal(checkConflict({ exists: true, state: 'Disabled' }).conflict, false);
  assert.equal(checkConflict({ exists: false, state: null }).conflict, false);
  assert.equal(checkConflict(null).conflict, false);
});

test('parseTaskQueryResult parses valid payloads and rejects empty, invalid, or error outputs', () => {
  const existing = parseTaskQueryResult(
    '{"exists":true,"taskPath":"\\\\","taskName":"GeminiOrchestratorServer","state":"Ready","lastRunTime":"2026-12-28T10:00:00.0000000+08:00","lastTaskResult":0}',
  );
  assert.equal(existing.exists, true);
  assert.equal(existing.state, 'Ready');
  assert.equal(existing.lastTaskResult, 0);

  const missing = parseTaskQueryResult(
    '\uFEFF{"exists":false,"taskPath":"\\\\","taskName":"GeminiOrchestratorServer","state":null,"lastRunTime":null,"lastTaskResult":null}\r\n',
  );
  assert.equal(missing.exists, false);
  assert.equal(missing.state, null);

  assert.throws(() => parseTaskQueryResult(''), /Empty task query output/);
  assert.throws(() => parseTaskQueryResult('   \n'), /Empty task query output/);
  assert.throws(() => parseTaskQueryResult('not-json'), /Invalid task query JSON/);
  assert.throws(() => parseTaskQueryResult('[]'), /must be an object/);
  assert.throws(() => parseTaskQueryResult('{"error":"Access denied"}'), /Task query failed: Access denied/);
});

test('CLI --dry-run exits 0 and emits valid JSON with escaped user paths', () => {
  const res = spawnSync(process.execPath, [SCRIPT_PATH, '--dry-run'], {
    encoding: 'utf8',
  });
  assert.equal(res.status, 0, res.stderr);

  const payload = JSON.parse(res.stdout);
  assert.equal(payload.mode, 'dry-run');
  assert.equal(payload.taskPath, WIN_TASK_PATH);
  assert.equal(payload.taskName, TASK_NAME);
  assert.equal(payload.serverScript, DEFAULT_SERVER_SCRIPT);
  assert.ok(payload.actionArgs.includes('-EncodedCommand '));
  assert.ok(payload.decodedRunnerScript.includes(psLiteral(DEFAULT_LOG_DIR)));
  assert.ok(payload.decodedRunnerScript.includes(psLiteral(DEFAULT_SERVER_SCRIPT)));
  assert.ok(!payload.decodedRunnerScript.includes("& '' ''"));
  assert.ok(payload.installScript.includes("-TaskPath '\\'"));
  assert.ok(payload.uninstallScript.includes("-TaskPath '\\'"));
  assert.equal(typeof payload.conflictPreview?.conflict, 'boolean');
});

test('CLI rejects unknown arguments with exit code 1', () => {
  const res = spawnSync(process.execPath, [SCRIPT_PATH, '--bogus-flag'], {
    encoding: 'utf8',
  });
  assert.equal(res.status, 1);
  assert.ok(res.stderr.includes('Unknown argument'));
});

test('Windows PowerShell 5.1 parser accepts all generated scripts with zero syntax errors', { skip: process.platform !== 'win32' }, () => {
  const runnerScript = buildRunnerScript({
    nodeExe: NODE_EXE,
    serverScript: CJK_SERVER_PATH,
    workDir: path.win32.dirname(CJK_SERVER_PATH),
    logFile: LOG_FILE,
  });
  const installScript = buildInstallTaskScript({
    nodeExe: NODE_EXE,
    serverScript: CJK_SERVER_PATH,
    workDir: path.win32.dirname(CJK_SERVER_PATH),
    logFile: LOG_FILE,
  });
  const uninstallScript = buildUninstallTaskScript();
  const queryScript = buildQueryTaskScript();

  const samples = { runnerScript, installScript, uninstallScript, queryScript };
  for (const [name, scriptText] of Object.entries(samples)) {
    const b64 = encodePowershellCommand(scriptText);
    const parseChecker = [
      '$b64 = [Console]::In.ReadToEnd().Trim()',
      '$bytes = [Convert]::FromBase64String($b64)',
      '$text = [System.Text.Encoding]::Unicode.GetString($bytes)',
      '$tokens = $null; $errors = $null',
      '[System.Management.Automation.Language.Parser]::ParseInput($text, [ref]$tokens, [ref]$errors) | Out-Null',
      'if ($errors.Count -gt 0) { $errors | ForEach-Object { $_.Message }; exit 1 }',
    ].join('\n');

    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowershellCommand(parseChecker)],
      { encoding: 'utf8', input: b64, windowsHide: true },
    );
    assert.equal(out.trim(), '', `${name} had PowerShell parse errors`);
  }
});
