import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

export const WIN_TASK_PATH = '\\';
export const TASK_NAME = 'GeminiOrchestratorServer';
export const DEFAULT_SERVER_SCRIPT = path.join(import.meta.dirname, 'server.mjs');
export const DEFAULT_LOG_DIR = path.join(os.homedir(), '.gemini', 'orchestrator', 'logs');
export const HEALTH_URL = 'http://127.0.0.1:17421/health';

const PS_PREAMBLE = [
  "$ProgressPreference = 'SilentlyContinue'",
  "$ErrorActionPreference = 'Stop'",
  'try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch {}',
].join('\n');

function dirnameAny(filePath) {
  const s = String(filePath);
  if (s.includes('\\') || /^[a-zA-Z]:/.test(s)) {
    return path.win32.dirname(s);
  }
  return path.dirname(s);
}

function deriveLogPaths(logFile) {
  const base = String(logFile);
  if (/\.log$/i.test(base)) {
    return {
      outLog: base.replace(/\.log$/i, '.out.log'),
      errLog: base.replace(/\.log$/i, '.err.log'),
    };
  }
  return {
    outLog: `${base}.out.log`,
    errLog: `${base}.err.log`,
  };
}

function assertNonEmptyString(value, name) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${name} must be a non-empty string`);
  }
}

/**
 * Wraps a value in single quotes for Windows PowerShell 5.1,
 * doubling ASCII and curly single quotes that PowerShell treats as string delimiters.
 */
export function psLiteral(value) {
  return `'${String(value).replace(/['\u2018-\u201b]/g, (ch) => ch + ch)}'`;
}

/**
 * Encodes a PowerShell script as UTF-16LE Base64 for `-EncodedCommand`.
 */
export function encodePowershellCommand(script) {
  return Buffer.from(String(script), 'utf16le').toString('base64');
}

/**
 * Decodes a UTF-16LE Base64 `-EncodedCommand` payload back to PowerShell source.
 */
export function decodePowershellCommand(b64) {
  return Buffer.from(String(b64), 'base64').toString('utf16le');
}

/**
 * Builds the hidden PowerShell runner script executed by the Scheduled Task.
 */
export function buildRunnerScript({
  nodeExe = process.execPath,
  serverScript = DEFAULT_SERVER_SCRIPT,
  workDir,
  logFile = path.join(DEFAULT_LOG_DIR, 'server.log'),
  healthUrl = HEALTH_URL,
} = {}) {
  assertNonEmptyString(nodeExe, 'nodeExe');
  assertNonEmptyString(serverScript, 'serverScript');
  const resolvedWorkDir = workDir ?? dirnameAny(serverScript);
  assertNonEmptyString(resolvedWorkDir, 'workDir');
  assertNonEmptyString(logFile, 'logFile');
  assertNonEmptyString(healthUrl, 'healthUrl');

  if (serverScript.includes('"')) {
    throw new Error('serverScript must not contain double quotes');
  }

  const logDir = dirnameAny(logFile);
  const { outLog, errLog } = deriveLogPaths(logFile);

  return [
    PS_PREAMBLE,
    `$nodeExe = ${psLiteral(nodeExe)}`,
    `$serverScript = ${psLiteral(serverScript)}`,
    `$workDir = ${psLiteral(resolvedWorkDir)}`,
    `$logFile = ${psLiteral(logFile)}`,
    `$outLog = ${psLiteral(outLog)}`,
    `$errLog = ${psLiteral(errLog)}`,
    `$logDir = ${psLiteral(logDir)}`,
    `$healthUrl = ${psLiteral(healthUrl)}`,
    '',
    'if ($logDir -and -not (Test-Path -LiteralPath $logDir)) {',
    '  New-Item -ItemType Directory -Force -Path $logDir | Out-Null',
    '}',
    '',
    '$alreadyHealthy = $false',
    'try {',
    '  $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2 -ErrorAction Stop',
    "  if ($health -and $health.service -eq 'gmo-v1') {",
    '    $alreadyHealthy = $true',
    '  }',
    '} catch {}',
    '',
    'if ($alreadyHealthy) {',
    "  Add-Content -LiteralPath $logFile -Value (\"{0} [autostart] server already healthy at {1}; skipping spawn.\" -f (Get-Date -Format 'o'), $healthUrl) -Encoding UTF8",
    '  exit 0',
    '}',
    '',
    "$quotedArg = '\"{0}\"' -f $serverScript",
    'try {',
    "  Add-Content -LiteralPath $logFile -Value (\"{0} [autostart] starting {1} {2}\" -f (Get-Date -Format 'o'), $nodeExe, $quotedArg) -Encoding UTF8",
    '  $proc = Start-Process -FilePath $nodeExe -ArgumentList @($quotedArg) -WorkingDirectory $workDir -WindowStyle Hidden -RedirectStandardOutput $outLog -RedirectStandardError $errLog -PassThru',
    "  Add-Content -LiteralPath $logFile -Value (\"{0} [autostart] started PID {1}\" -f (Get-Date -Format 'o'), $proc.Id) -Encoding UTF8",
    '  $proc.WaitForExit()',
    '  $exitCode = $proc.ExitCode',
    "  Add-Content -LiteralPath $logFile -Value (\"{0} [autostart] PID {1} exited with code {2}\" -f (Get-Date -Format 'o'), $proc.Id, $exitCode) -Encoding UTF8",
    '  exit $exitCode',
    '} catch {',
    "  Add-Content -LiteralPath $logFile -Value (\"{0} [autostart] ERROR: {1}\" -f (Get-Date -Format 'o'), $_.Exception.Message) -Encoding UTF8",
    '  throw',
    '}',
  ].join('\n');
}

/**
 * Wraps the runner script into hidden, non-interactive `powershell.exe` task action arguments.
 */
export function buildTaskActionArgs(runnerScript) {
  assertNonEmptyString(runnerScript, 'runnerScript');
  return `-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ${encodePowershellCommand(runnerScript)}`;
}

/**
 * Builds a PowerShell script that queries Scheduled Task state and last run metadata as JSON.
 */
export function buildQueryTaskScript(taskName = TASK_NAME, taskPath = WIN_TASK_PATH) {
  assertNonEmptyString(taskName, 'taskName');
  assertNonEmptyString(taskPath, 'taskPath');

  const tpLit = psLiteral(taskPath);
  const tnLit = psLiteral(taskName);

  return [
    PS_PREAMBLE,
    `$tp = ${tpLit}`,
    `$tn = ${tnLit}`,
    'try {',
    `  $task = Get-ScheduledTask -TaskPath ${tpLit} -TaskName ${tnLit} -ErrorAction Stop | Select-Object -First 1`,
    '  $info = Get-ScheduledTaskInfo -InputObject $task -ErrorAction Stop',
    "  $lastRun = if ($null -ne $info.LastRunTime) { $info.LastRunTime.ToString('o') } else { $null }",
    '  $lastRes = if ($null -ne $info.LastTaskResult) { [int]$info.LastTaskResult } else { $null }',
    '  [ordered]@{',
    '    exists = $true',
    '    taskPath = [string]$task.TaskPath',
    '    taskName = [string]$task.TaskName',
    '    state = [string]$task.State',
    '    lastRunTime = $lastRun',
    '    lastTaskResult = $lastRes',
    '  } | ConvertTo-Json -Compress',
    '} catch {',
    "  if ($_.CategoryInfo.Category -eq 'ObjectNotFound' -or $_.Exception.Message -match 'No MSFT_ScheduledTask objects found') {",
    '    [ordered]@{',
    '      exists = $false',
    '      taskPath = $tp',
    '      taskName = $tn',
    '      state = $null',
    '      lastRunTime = $null',
    '      lastTaskResult = $null',
    '    } | ConvertTo-Json -Compress',
    '    exit 0',
    '  }',
    '  [ordered]@{',
    '    error = [string]$_.Exception.Message',
    '  } | ConvertTo-Json -Compress',
    '  exit 1',
    '}',
  ].join('\n');
}

/**
 * Parses and validates the JSON payload emitted by `buildQueryTaskScript`.
 */
export function parseTaskQueryResult(stdout) {
  const raw = String(stdout ?? '').replace(/^\uFEFF/, '').trim();
  if (!raw) {
    throw new Error('Empty task query output');
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid task query JSON: ${err.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Task query JSON must be an object');
  }
  if (parsed.error) {
    throw new Error(`Task query failed: ${parsed.error}`);
  }
  return parsed;
}

/**
 * Preflight check that blocks task overwrite when an active Scheduled Task is Running or Queued.
 */
export function checkConflict(taskInfo, { force = false } = {}) {
  if (taskInfo?.exists && ['Running', 'Queued'].includes(taskInfo.state) && !force) {
    const location = `${taskInfo.taskPath ?? WIN_TASK_PATH}${taskInfo.taskName ?? TASK_NAME}`;
    return {
      conflict: true,
      reason: `Scheduled Task ${location} is currently ${taskInfo.state}; stop it or pass --force.`,
    };
  }
  return { conflict: false };
}

/**
 * Builds the PowerShell script that registers the logon Scheduled Task at root `WIN_TASK_PATH`.
 */
export function buildInstallTaskScript({
  nodeExe = process.execPath,
  serverScript = DEFAULT_SERVER_SCRIPT,
  workDir,
  logFile = path.join(DEFAULT_LOG_DIR, 'server.log'),
  taskName = TASK_NAME,
  taskPath = WIN_TASK_PATH,
  healthUrl = HEALTH_URL,
} = {}) {
  assertNonEmptyString(taskName, 'taskName');
  assertNonEmptyString(taskPath, 'taskPath');

  const runnerScript = buildRunnerScript({ nodeExe, serverScript, workDir, logFile, healthUrl });
  const actionArgs = buildTaskActionArgs(runnerScript);

  return [
    PS_PREAMBLE,
    `$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ${psLiteral(actionArgs)}`,
    '$trigger = New-ScheduledTaskTrigger -AtLogOn -User ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name)',
    '$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -Hidden',
    `Register-ScheduledTask -TaskPath ${psLiteral(taskPath)} -TaskName ${psLiteral(taskName)} -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null`,
  ].join('\n');
}

/**
 * Builds the PowerShell script that stops and unregisters the Scheduled Task if present.
 */
export function buildUninstallTaskScript(taskName = TASK_NAME, taskPath = WIN_TASK_PATH) {
  assertNonEmptyString(taskName, 'taskName');
  assertNonEmptyString(taskPath, 'taskPath');

  const tpLit = psLiteral(taskPath);
  const tnLit = psLiteral(taskName);

  return [
    PS_PREAMBLE,
    '$existing = $null',
    'try {',
    `  $existing = Get-ScheduledTask -TaskPath ${tpLit} -TaskName ${tnLit} -ErrorAction Stop | Select-Object -First 1`,
    '} catch {',
    "  if ($_.CategoryInfo.Category -eq 'ObjectNotFound' -or $_.Exception.Message -match 'No MSFT_ScheduledTask objects found') {",
    '    exit 0',
    '  }',
    '  throw',
    '}',
    'if ($existing) {',
    '  try {',
    `    Stop-ScheduledTask -TaskPath ${tpLit} -TaskName ${tnLit} -ErrorAction Stop`,
    '  } catch {',
    "    if ($_.CategoryInfo.Category -in @('PermissionDenied', 'SecurityError')) { throw }",
    '  }',
    `  Unregister-ScheduledTask -TaskPath ${tpLit} -TaskName ${tnLit} -Confirm:$false -ErrorAction Stop`,
    '}',
    'exit 0',
  ].join('\n');
}

function runPowershellEncoded(script) {
  const encoded = encodePowershellCommand(script);
  return execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );
}

function queryLiveTaskStatus(taskName = TASK_NAME, taskPath = WIN_TASK_PATH) {
  const script = buildQueryTaskScript(taskName, taskPath);
  try {
    const stdout = runPowershellEncoded(script);
    return parseTaskQueryResult(stdout);
  } catch (err) {
    if (err?.stdout) {
      parseTaskQueryResult(err.stdout);
    }
    const detail = String(err?.stderr || err?.message || err).trim();
    throw new Error(`Failed to query Scheduled Task ${taskPath}${taskName}: ${detail}`);
  }
}

async function checkHealth(healthUrl = HEALTH_URL, timeoutMs = 2000) {
  try {
    const res = await fetch(healthUrl, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { healthy: false, status: res.status };
    const data = await res.json();
    return { healthy: data?.service === 'gmo-v1', service: data?.service ?? null };
  } catch (err) {
    return { healthy: false, error: err?.message || String(err) };
  }
}

function assertWindowsCli(mode) {
  if (process.platform !== 'win32') {
    throw new Error(`${mode} is only supported on Windows (current platform: ${process.platform})`);
  }
}

function printUsage(stream = process.stdout) {
  stream.write(
    [
      'Usage: node orchestrator/autostart-win.mjs <--dry-run | --status | --install [--force] | --uninstall>',
      '',
      'Options:',
      '  --dry-run     Print generated task configuration and decoded PowerShell scripts without modifying Task Scheduler',
      '  --status      Query current Windows Scheduled Task status as JSON',
      '  --install     Register the logon Scheduled Task (aborts if Running/Queued unless --force is passed)',
      '  --force       Allow overwriting a Running or Queued Scheduled Task during --install',
      '  --uninstall   Stop (if running) and unregister the Scheduled Task',
      '  -h, --help    Show this help message',
      '',
    ].join('\n'),
  );
}

function parseCliArgs(argv) {
  const flags = argv.slice(2);
  const modeFlags = new Set(['--dry-run', '--status', '--install', '--uninstall']);
  let mode = null;
  let force = false;
  let help = false;

  for (const arg of flags) {
    if (arg === '-h' || arg === '--help') {
      help = true;
    } else if (arg === '--force') {
      force = true;
    } else if (modeFlags.has(arg)) {
      if (mode && mode !== arg) {
        return { error: `Conflicting mode flags: ${mode} and ${arg}` };
      }
      mode = arg;
    } else {
      return { error: `Unknown argument: ${arg}` };
    }
  }

  if (help) return { help: true };
  if (!mode) return { error: 'Missing required mode flag' };
  if (force && mode !== '--install' && mode !== '--dry-run') {
    return { error: '--force is only valid with --install or --dry-run' };
  }
  return { mode, force };
}

async function runCli() {
  const parsed = parseCliArgs(process.argv);
  if (parsed.help) {
    printUsage(process.stdout);
    return;
  }
  if (parsed.error) {
    process.stderr.write(`${parsed.error}\n`);
    printUsage(process.stderr);
    process.exitCode = 1;
    return;
  }

  const nodeExe = process.execPath;
  const serverScript = DEFAULT_SERVER_SCRIPT;
  const workDir = dirnameAny(serverScript);
  const logFile = path.join(DEFAULT_LOG_DIR, 'server.log');
  const taskPath = WIN_TASK_PATH;
  const taskName = TASK_NAME;

  if (parsed.mode === '--dry-run') {
    const runnerScript = buildRunnerScript({ nodeExe, serverScript, workDir, logFile, healthUrl: HEALTH_URL });
    const actionArgs = buildTaskActionArgs(runnerScript);
    const b64 = actionArgs.split('-EncodedCommand ')[1];
    const decodedRunnerScript = decodePowershellCommand(b64);
    const installScript = buildInstallTaskScript({
      nodeExe,
      serverScript,
      workDir,
      logFile,
      taskName,
      taskPath,
      healthUrl: HEALTH_URL,
    });
    const uninstallScript = buildUninstallTaskScript(taskName, taskPath);

    let conflictPreview;
    if (process.platform === 'win32') {
      try {
        const liveStatus = queryLiveTaskStatus(taskName, taskPath);
        conflictPreview = { ...checkConflict(liveStatus, { force: parsed.force }), status: liveStatus };
      } catch (err) {
        conflictPreview = { conflict: false, queryError: err.message };
      }
    } else {
      conflictPreview = { conflict: false, note: 'Skipped live task query on non-Windows platform' };
    }

    process.stdout.write(
      JSON.stringify(
        {
          mode: 'dry-run',
          taskPath,
          taskName,
          nodeExe,
          serverScript,
          workDir,
          logFile,
          actionArgs,
          decodedRunnerScript,
          installScript,
          uninstallScript,
          conflictPreview,
        },
        null,
        2,
      ) + '\n',
    );
    return;
  }

  if (parsed.mode === '--status') {
    assertWindowsCli('--status');
    const status = queryLiveTaskStatus(taskName, taskPath);
    process.stdout.write(JSON.stringify(status, null, 2) + '\n');
    return;
  }

  if (parsed.mode === '--install') {
    assertWindowsCli('--install');
    const liveStatus = queryLiveTaskStatus(taskName, taskPath);
    const conflict = checkConflict(liveStatus, { force: parsed.force });
    if (conflict.conflict) {
      process.stderr.write(JSON.stringify({ mode: 'install', aborted: true, ...conflict, status: liveStatus }, null, 2) + '\n');
      process.exitCode = 1;
      return;
    }

    const health = await checkHealth(HEALTH_URL);
    const installScript = buildInstallTaskScript({
      nodeExe,
      serverScript,
      workDir,
      logFile,
      taskName,
      taskPath,
      healthUrl: HEALTH_URL,
    });
    runPowershellEncoded(installScript);

    let started = false;
    if (!health.healthy) {
      const startScript = `${PS_PREAMBLE}\nStart-ScheduledTask -TaskPath ${psLiteral(taskPath)} -TaskName ${psLiteral(taskName)} -ErrorAction Stop`;
      runPowershellEncoded(startScript);
      started = true;
    }

    process.stdout.write(
      JSON.stringify(
        {
          mode: 'install',
          installed: true,
          taskPath,
          taskName,
          healthyBeforeInstall: health.healthy,
          started,
        },
        null,
        2,
      ) + '\n',
    );
    return;
  }

  if (parsed.mode === '--uninstall') {
    assertWindowsCli('--uninstall');
    const uninstallScript = buildUninstallTaskScript(taskName, taskPath);
    runPowershellEncoded(uninstallScript);
    process.stdout.write(
      JSON.stringify({ mode: 'uninstall', uninstalled: true, taskPath, taskName }, null, 2) + '\n',
    );
  }
}

if (import.meta.main) {
  runCli().catch((err) => {
    process.stderr.write(`${err?.message || err}\n`);
    process.exitCode = 1;
  });
}
