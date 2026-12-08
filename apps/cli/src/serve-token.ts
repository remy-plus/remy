// The `remy serve` token. 32 random bytes, base64url, shown once by `remy serve token`. Only its
// SHA-256 is kept, in REMY_HOME/serve-token.sha256 (0600), so a stolen file cannot open the API.
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newToken, sha256Hex } from './webhook-token.ts';

const fileOf = (home: string) => join(home, 'serve-token.sha256');

/** The saved hash (64 hex characters), or undefined when no token has been made. */
export function serveTokenHash(home: string): string | undefined {
  try {
    const text = readFileSync(fileOf(home), 'utf8').trim();
    return /^[a-f0-9]{64}$/.test(text) ? text : undefined;
  } catch {
    return undefined;
  }
}

const sessionsOf = (home: string) => join(home, 'serve-sessions.json');
const MAX_SESSIONS = 10;
const HASH = /^[a-f0-9]{64}$/;
/** How long a browser signed in from a link stays signed in. Rotation ends them sooner. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** One browser session made from a sign-in link: only its hash, plus when and from where. */
export interface SessionRecord {
  hash: string;
  /** ISO time, or '' for a session saved before this was recorded. */
  at: string;
  where?: string;
}

/**
 * Every session still valid, oldest first. The file holds records now and held bare hashes before;
 * both are read, so an upgrade does not sign anyone out. A session older than SESSION_TTL_MS is
 * left out (a bare hash has no time, so it stays until the token is rotated).
 */
export function sessionRecords(home: string, now = Date.now()): SessionRecord[] {
  try {
    const list: unknown = JSON.parse(readFileSync(sessionsOf(home), 'utf8'));
    if (!Array.isArray(list)) return [];
    const out: SessionRecord[] = [];
    for (const x of list) {
      if (typeof x === 'string' && HASH.test(x)) {
        out.push({ hash: x, at: '' });
        continue;
      }
      if (!x || typeof x !== 'object') continue;
      const r = x as { hash?: unknown; at?: unknown; where?: unknown };
      if (typeof r.hash !== 'string' || !HASH.test(r.hash)) continue;
      const at = typeof r.at === 'string' ? r.at : '';
      const made = Date.parse(at);
      if (at && Number.isFinite(made) && now - made > SESSION_TTL_MS) continue;
      out.push({
        hash: r.hash,
        at,
        ...(typeof r.where === 'string' && r.where && { where: r.where.slice(0, 80) }),
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** Hashes of the session tokens given out by one-time sign-in links. */
export const sessionHashes = (home: string): string[] => sessionRecords(home).map((s) => s.hash);

/** Makes a session token for a browser that signed in with a link; keeps only its hash. */
export function makeSession(home: string, where?: string): string {
  const token = newToken();
  const record: SessionRecord = {
    hash: sha256Hex(token),
    at: new Date().toISOString(),
    ...(where && { where: where.slice(0, 80) }),
  };
  const list = [...sessionRecords(home), record].slice(-MAX_SESSIONS);
  mkdirSync(home, { recursive: true });
  const file = sessionsOf(home);
  writeFileSync(`${file}.tmp`, `${JSON.stringify(list, null, 2)}\n`, { mode: 0o600 });
  chmodSync(`${file}.tmp`, 0o600);
  renameSync(`${file}.tmp`, file);
  return token;
}

/**
 * Makes a new token, keeps only its hash, and returns the token. The old one stops working, and so
 * does every browser session made from a sign-in link.
 */
export function makeServeToken(home: string): string {
  rmSync(sessionsOf(home), { force: true });
  const token = newToken();
  mkdirSync(home, { recursive: true });
  writeFileSync(fileOf(home), `${sha256Hex(token)}\n`, { mode: 0o600 });
  chmodSync(fileOf(home), 0o600);
  return token;
}

export const FIRST_RUN_TOKEN_FILE = 'serve-token-first-run.txt';

/**
 * Shows a first-run token. On a terminal it is printed. Anywhere else (a container's log is kept and
 * readable) it is written to a private file in `home` instead, and only the place is printed.
 */
export function announceFirstRunToken(
  home: string,
  token: string,
  isTTY: boolean,
  out: (line: string) => void,
): void {
  if (isTTY) {
    out(token);
    out(
      'That is your access token, for other devices and scripts. It is shown once, and you do not need it on this computer.',
    );
    return;
  }
  const file = join(home, FIRST_RUN_TOKEN_FILE);
  mkdirSync(home, { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${token}\n`, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
  out(
    `Your sign-in token is in ${file}. Read it, sign in, then delete that file. For a new token: remy serve token --rotate`,
  );
}
