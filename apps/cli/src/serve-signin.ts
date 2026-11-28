// One-time sign-in codes for `remy serve`, so a person on the same machine can open a link instead
// of copying the 43-character token. The code lives in memory only (never on disk, never in a log
// except the one line the terminal prints), is stored as a SHA-256 hash, works once, and expires
// after ten minutes. Redeeming it gives the browser its own session token (see serve-token.ts).
import { randomBytes } from 'node:crypto';
import { safeEqual } from './webhook-auth.ts';
import { newToken, sha256Hex } from './webhook-token.ts';

export const SIGN_IN_CODE_TTL_MS = 10 * 60_000;
/** Codes that can wait at once (one per address a phone can reach, and a few `remy serve link`). */
export const SIGN_IN_MAX_PENDING = 8;
/**
 * 16 bytes, 128 bits, written as 22 characters. That is far more than a code needs when it works
 * once and expires in ten minutes, and every character saved makes the QR code a phone has to read
 * smaller: 22 characters keeps the link inside a version 4 code instead of version 6.
 */
export const SIGN_IN_CODE_BYTES = 16;

/** A new sign-in code: 22 characters, safe in a URL without escaping. */
export const newSignInCode = (): string => randomBytes(SIGN_IN_CODE_BYTES).toString('base64url');

export interface SignInCodes {
  /**
   * Makes a new code. By default any earlier code stops working; `keep` leaves the others valid,
   * for one code per address.
   */
  mint(opts?: { keep?: boolean }): string;
  /**
   * Takes a code someone else made, by its SHA-256 hash (64 hex characters), so `remy serve link`
   * can make the code in its own process and the code itself never reaches a file. True when the
   * hash was well formed.
   */
  adopt(hash: string): boolean;
  /** True once for the right, unexpired code; a right but expired code is used up and refused. */
  redeem(code: string): boolean;
}

export function createSignInCodes(
  now: () => number = Date.now,
  ttlMs: number = SIGN_IN_CODE_TTL_MS,
): SignInCodes {
  let held: { hash: string; expires: number }[] = [];
  // A hash nobody can match, so a request with no code pending takes the same path and time.
  const none = sha256Hex(newToken());
  const add = (hash: string, keep: boolean) => {
    const t = now();
    held = [...(keep ? held.filter((h) => h.expires > t) : []), { hash, expires: t + ttlMs }].slice(
      -SIGN_IN_MAX_PENDING,
    );
  };
  return {
    mint(opts) {
      const code = newSignInCode();
      add(sha256Hex(code), opts?.keep === true);
      return code;
    },
    adopt(hash) {
      if (!/^[a-f0-9]{64}$/.test(hash)) return false;
      add(hash, true);
      return true;
    },
    redeem(code) {
      const given = sha256Hex(code);
      // Every held code is compared, so the time does not say which one was close.
      let match: { hash: string; expires: number } | undefined;
      for (const h of [...held, { hash: none, expires: 0 }]) {
        if (safeEqual(given, h.hash) && h.hash !== none) match = h;
      }
      if (!match) return false;
      held = held.filter((h) => h !== match); // single use, whatever happens next
      return match.expires > now();
    },
  };
}

/** `http://host:port`, with the brackets an IPv6 address needs. */
export function originAt(host: string, port: number): string {
  const name = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  return `http://${name}:${port}`;
}

/** The link to print or open. The code sits after the #, so a browser never sends it to a server. */
export function signInLink(host: string, port: number, code: string): string {
  return signInLinkAt(originAt(host, port), code);
}

/** The same for an address already written as `http://host:port` (see `reachableUrls`). */
export function signInLinkAt(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, '')}/#/s/${code}`;
}
