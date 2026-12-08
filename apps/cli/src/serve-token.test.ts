import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { reachableUrls, resolveServeBind } from './serve-bind.ts';
import {
  makeServeToken,
  makeSession,
  SESSION_TTL_MS,
  serveTokenHash,
  sessionHashes,
  sessionRecords,
} from './serve-token.ts';
import { createLockout } from './webhook-lockout.ts';
import { sha256Hex } from './webhook-token.ts';

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'remy-serve-token-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('serve token', () => {
  it('has no hash until a token is made', () => {
    expect(serveTokenHash(home)).toBeUndefined();
  });

  it('keeps only the hash, in a private file', () => {
    const token = makeServeToken(home);
    expect(token.length).toBeGreaterThanOrEqual(43);
    expect(serveTokenHash(home)).toBe(sha256Hex(token));
    const file = join(home, 'serve-token.sha256');
    expect(readFileSync(file, 'utf8')).not.toContain(token);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it('replaces the token when rotated', () => {
    const a = makeServeToken(home);
    const b = makeServeToken(home);
    expect(a).not.toBe(b);
    expect(serveTokenHash(home)).toBe(sha256Hex(b));
  });

  it('records a session with its time and where it came from, keeping only its hash', () => {
    const a = makeSession(home, 'Phone · 192.168.1.20');
    const b = makeSession(home, 'Mac · ::1');
    const records = sessionRecords(home);
    expect(records.map((r) => r.hash)).toEqual([sha256Hex(a), sha256Hex(b)]);
    expect(records[0]).toMatchObject({ where: 'Phone · 192.168.1.20' });
    expect(records[0]?.at).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(sessionHashes(home)).toEqual(records.map((r) => r.hash));
    expect(readFileSync(join(home, 'serve-sessions.json'), 'utf8')).not.toContain(a);
  });

  it('still reads sessions saved as bare hashes by an older version', () => {
    const old = sha256Hex('an older session');
    writeFileSync(join(home, 'serve-sessions.json'), JSON.stringify([old]));
    expect(sessionRecords(home)).toEqual([{ hash: old, at: '' }]);
    expect(sessionHashes(home)).toEqual([old]);
    // And a new one is added beside it in the new shape.
    makeSession(home, 'Mac');
    expect(sessionRecords(home).map((r) => r.hash)[0]).toBe(old);
    expect(sessionRecords(home)).toHaveLength(2);
  });

  it('leaves out a session older than its life, but keeps an old bare hash', () => {
    const fresh = sha256Hex('fresh');
    const old = sha256Hex('old');
    const legacy = sha256Hex('legacy');
    writeFileSync(
      join(home, 'serve-sessions.json'),
      JSON.stringify([
        { hash: old, at: new Date(Date.now() - SESSION_TTL_MS - 1000).toISOString() },
        { hash: fresh, at: new Date().toISOString() },
        legacy,
      ]),
    );
    expect(sessionHashes(home)).toEqual([fresh, legacy]);
  });

  it('keeps at most ten sessions', () => {
    for (let i = 0; i < 12; i++) makeSession(home, `browser ${i}`);
    const records = sessionRecords(home);
    expect(records).toHaveLength(10);
    expect(records.at(-1)?.where).toBe('browser 11');
  });
});

describe('serve bind', () => {
  it('defaults to 127.0.0.1:7790', () => {
    expect(resolveServeBind({}, {})).toEqual({ host: '127.0.0.1', port: 7790 });
  });

  it('refuses a non-loopback host without its own env flag', () => {
    expect(() => resolveServeBind({ host: '0.0.0.0' }, {})).toThrow(/REMY_SERVE_ALLOW_REMOTE/);
    expect(() =>
      resolveServeBind({ host: '192.168.1.5' }, { REMY_WEBHOOK_ALLOW_REMOTE: 'on' }),
    ).toThrow();
  });

  it('allows it with the flag, and rejects a bad port', () => {
    const env = { REMY_SERVE_ALLOW_REMOTE: 'on' };
    expect(resolveServeBind({ host: '0.0.0.0', port: '0' }, env)).toEqual({
      host: '0.0.0.0',
      port: 0,
    });
    expect(() => resolveServeBind({ port: '70000' }, {})).toThrow();
  });
});

describe('lockout block time', () => {
  it('can be shorter than the default', () => {
    let t = 0;
    const l = createLockout(() => t, 60_000);
    for (let i = 0; i < 5; i++) l.fail('a');
    expect(l.blocked('a')).toBe(true);
    t = 60_001;
    expect(l.blocked('a')).toBe(false);
  });
});

describe('reachableUrls', () => {
  const ifaces = {
    lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    en0: [
      { address: 'fe80::1', family: 'IPv6', internal: false },
      { address: '10.0.0.57', family: 'IPv4', internal: false },
    ],
    bridge: [{ address: '169.254.3.4', family: 'IPv4', internal: false }],
  };

  it('lists the home-network addresses a phone can type when listening on every interface', () => {
    expect(reachableUrls('0.0.0.0', 7790, ifaces)).toEqual(['http://10.0.0.57:7790']);
    expect(reachableUrls('::', 7790, ifaces)).toEqual(['http://10.0.0.57:7790']);
  });

  it('lists nothing for a single address', () => {
    expect(reachableUrls('127.0.0.1', 7790, ifaces)).toEqual([]);
    expect(reachableUrls('10.0.0.57', 7790, ifaces)).toEqual([]);
  });
});
