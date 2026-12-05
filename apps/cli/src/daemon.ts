// The small program that runs schedules. Each tick starts what is due as a background task; the
// next run is saved first, so a crash can miss a run but never repeats one.
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { EntryPoint } from './background.ts';
import { dueNow, nextRun, parseWhen, type Schedule } from './schedule.ts';
import type { ScheduleStore } from './schedule-store.ts';

/** When a file or folder last changed, or undefined when it is not there. */
function lastChange(path: string): number | undefined {
  const full = path.startsWith('~/') ? join(homedir(), path.slice(2)) : path;
  try {
    return statSync(full).mtimeMs;
  } catch {
    return undefined;
  }
}

export const TICK_MS = 30_000;
export const LAUNCH_LABEL = 'plus.remy.daemon';
export const SYSTEMD_UNIT = 'remy.service';
export const WINDOWS_TASK = 'RemyDaemon';

/** Windows allows at most this many characters for a task's command. */
export const WINDOWS_MAX_COMMAND = 261;

export async function tick(
  store: ScheduleStore,
  now: Date,
  start: (prompt: string) => Promise<string>,
  log: (line: string) => void = () => {},
  changedAt: (path: string) => number | undefined = lastChange,
): Promise<void> {
  for (const s of dueNow(store.list(), now)) {
    const when = parseWhen(s.when);
    const planned: Schedule = {
      ...s,
      nextRun: nextRun(when, now).toISOString(),
    };
    if (when.kind === 'changes') {
      const seen = changedAt(when.path);
      const first = s.seenChange === undefined;
      const changed = seen !== undefined && seen !== s.seenChange;
      if (seen !== undefined) planned.seenChange = seen;
      if (first || !changed) {
        // The first look only notes the time: a watch runs on changes after it was set up.
        store.update(planned);
        continue;
      }
    }
    planned.lastRun = now.toISOString();
    store.update(planned);
    try {
      store.update({ ...planned, lastTask: await start(s.prompt) });
    } catch (e) {
      log(`${s.id} did not start: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

const xml = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** The program and arguments that start the daemon, in order. */
const daemonCommand = (entry: EntryPoint): string[] => [
  entry.execPath,
  ...entry.execArgv,
  entry.script,
  'daemon',
  'run',
];

/** Quote one argument for systemd when it holds whitespace or quotes. */
const systemdArg = (s: string) => (/[\s"]/.test(s) ? `"${s.replaceAll('"', '\\"')}"` : s);

/** A systemd user unit: starts the daemon at login and restarts it if it stops. */
export function systemdUnit(entry: EntryPoint, path = ''): string {
  const exec = daemonCommand(entry).map(systemdArg).join(' ');
  const env = path ? `Environment=PATH=${path}\n` : '';
  return `[Unit]
Description=Remy scheduled tasks

[Service]
Type=simple
${env}ExecStart=${exec}
Restart=on-failure

[Install]
WantedBy=default.target
`;
}

/** Quote one argument for the Windows command line when it holds whitespace. */
const windowsArg = (s: string) => (/\s/.test(s) ? `"${s}"` : s);

/**
 * The schtasks command that creates a limited Scheduled Task at logon. A very long install
 * path cannot fit in a task command, so it is refused instead of silently cut short.
 */
export function windowsTaskCommand(entry: EntryPoint): string {
  const program = daemonCommand(entry).map(windowsArg).join(' ');
  if (program.length > WINDOWS_MAX_COMMAND) {
    throw new Error(
      `the install path is too long for a Windows task (${program.length} of ${WINDOWS_MAX_COMMAND} characters)`,
    );
  }
  return `schtasks /Create /SC ONLOGON /TN ${WINDOWS_TASK} /TR "${program}" /RL LIMITED /F`;
}

/** Older callers know the Linux unit as a service; keep one name for it. */
export const systemdService = systemdUnit;
/** Older callers know the Windows task by this name; keep one name for it. */
export const scheduledTaskCommand = windowsTaskCommand;

/** A macOS LaunchAgent: starts the daemon at login and brings it back if it stops. */
export function launchAgentPlist(entry: EntryPoint, logFile: string, path = ''): string {
  const args = [entry.execPath, ...entry.execArgv, entry.script, 'daemon']
    .map((a) => `    <string>${xml(a)}</string>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCH_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xml(path)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${xml(logFile)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(logFile)}</string>
</dict>
</plist>
`;
}
