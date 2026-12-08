// One runner for the schedules at a time, shared by `remy serve` and `remy daemon` through a file
// in REMY_HOME. The file says who holds it (a pid) and when it was last touched (a heartbeat), so a
// process that crashed or hung is taken over after a while instead of blocking the schedules.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pidAlive } from './background.ts';

/** A lock not touched for this long is stale: the holder may be hung, not just slow. */
export const STALE_MS = 90_000;
/** The shortest gap between two heartbeats: the holder touches the file no more often than this. */
export const HEARTBEAT_MS = 30_000;

export interface ScheduleLock {
  /** Touches the file if this process still holds it, at most once every HEARTBEAT_MS. */
  heartbeat(): void;
  /** Deletes the file, but only while it is still this process's lock. */
  release(): void;
}

interface LockFile {
  pid: number;
  heartbeat: number;
}

export const lockPath = (home: string) => join(home, 'scheduler.lock');

/** The lock's contents, or undefined when it is missing or damaged (either way, free to take). */
function readLock(home: string): LockFile | undefined {
  try {
    const raw = JSON.parse(readFileSync(lockPath(home), 'utf8')) as Partial<LockFile>;
    return typeof raw.pid === 'number' && typeof raw.heartbeat === 'number'
      ? { pid: raw.pid, heartbeat: raw.heartbeat }
      : undefined;
  } catch {
    return undefined;
  }
}

/** Writes the lock in one step (a temp file, then a rename), so no reader sees half of it. */
function writeLock(home: string, lock: LockFile): void {
  mkdirSync(home, { recursive: true });
  const tmp = `${lockPath(home)}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(lock), { mode: 0o600 });
  renameSync(tmp, lockPath(home));
}

/**
 * Takes the lock when it is free or stale, else returns undefined because a live process holds it.
 * `now` and `alive` are injectable so a test can move the clock and pretend a process is gone.
 */
export function acquire(
  home: string,
  now: () => number = Date.now,
  alive: (pid: number) => boolean = pidAlive,
): ScheduleLock | undefined {
  const at = now();
  const held = readLock(home);
  if (held && at - held.heartbeat <= STALE_MS && alive(held.pid)) return undefined;
  const mine: LockFile = { pid: process.pid, heartbeat: at };
  try {
    // No file yet: O_EXCL makes the create atomic, so two starters cannot both win.
    mkdirSync(home, { recursive: true });
    writeFileSync(lockPath(home), JSON.stringify(mine), { mode: 0o600, flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    // A stale file is there: replace it, then check nobody replaced it after us.
    writeLock(home, mine);
    if (readLock(home)?.pid !== process.pid) return undefined;
  }
  let beat = at;
  return {
    heartbeat() {
      const t = now();
      if (t - beat < HEARTBEAT_MS) return;
      beat = t;
      // Another runner may have taken over while this one was stuck: never rewrite its lock.
      if (readLock(home)?.pid === process.pid) writeLock(home, { pid: process.pid, heartbeat: t });
    },
    release() {
      // Only our own file: a lock another runner took over must stay.
      if (readLock(home)?.pid === process.pid) rmSync(lockPath(home), { force: true });
    },
  };
}
