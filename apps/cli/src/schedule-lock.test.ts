import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acquire, HEARTBEAT_MS, lockPath, STALE_MS } from './schedule-lock.ts';

const home = () => mkdtempSync(join(tmpdir(), 'remy-lock-'));
const held = (h: string) =>
  JSON.parse(readFileSync(lockPath(h), 'utf8')) as { pid: number; heartbeat: number };

describe('the schedule lock', () => {
  it('takes a free lock, privately, and writes who holds it', () => {
    const h = home();
    const lock = acquire(h, () => 1000);
    expect(lock).toBeDefined();
    expect(held(h)).toEqual({ pid: process.pid, heartbeat: 1000 });
    expect(statSync(lockPath(h)).mode & 0o777).toBe(0o600);
    lock?.release();
  });

  it('deletes the file on release', () => {
    const h = home();
    acquire(h, () => 0)?.release();
    expect(existsSync(lockPath(h))).toBe(false);
  });

  it('refuses while a live process holds a fresh lock', () => {
    const h = home();
    const first = acquire(h, () => 1000);
    expect(acquire(h, () => 2000)).toBeUndefined();
    first?.release();
  });

  it('cannot be taken twice', () => {
    const h = home();
    expect(acquire(h, () => 0)).toBeDefined();
    expect(acquire(h, () => 0)).toBeUndefined();
  });

  it('takes over a lock whose heartbeat is old', () => {
    const h = home();
    acquire(h, () => 0);
    expect(acquire(h, () => STALE_MS + 1)).toBeDefined();
  });

  it('takes over a lock whose process is gone', () => {
    const h = home();
    acquire(
      h,
      () => 0,
      () => true,
    );
    expect(
      acquire(
        h,
        () => 1,
        () => false,
      ),
    ).toBeDefined();
  });

  it('treats a damaged file as stale', () => {
    const h = home();
    writeFileSync(lockPath(h), 'not json');
    expect(acquire(h, () => 0)).toBeDefined();
  });

  it('releases only its own lock', () => {
    const h = home();
    const lock = acquire(h, () => 0);
    writeFileSync(lockPath(h), JSON.stringify({ pid: process.pid + 1, heartbeat: 0 }));
    lock?.release();
    expect(existsSync(lockPath(h))).toBe(true);
  });

  it('heartbeats at most every 30 seconds', () => {
    const h = home();
    let t = 0;
    const lock = acquire(h, () => t);
    t = HEARTBEAT_MS - 1;
    lock?.heartbeat();
    expect(held(h).heartbeat).toBe(0);
    t = HEARTBEAT_MS;
    lock?.heartbeat();
    expect(held(h).heartbeat).toBe(HEARTBEAT_MS);
  });

  it('does not rewrite a lock another runner took over', () => {
    const h = home();
    let t = 0;
    const lock = acquire(h, () => t);
    writeFileSync(lockPath(h), JSON.stringify({ pid: process.pid + 1, heartbeat: 5 }));
    t = HEARTBEAT_MS;
    lock?.heartbeat();
    expect(held(h)).toEqual({ pid: process.pid + 1, heartbeat: 5 });
  });
});
