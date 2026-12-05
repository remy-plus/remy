import {
  createBrowserbaseProvider,
  createSteelProvider,
  type FetchLike,
  type RemoteSessionProvider,
} from '@remy/browser';

import { type Exec, keychainGet, keychainOff, realExec } from './credentials.ts';
import { type KeySource, readServiceKey, type ServiceKeyOptions } from './service-keys.ts';

/** Reads one key: the environment first, then the Keychain (service `remy`, this account). */
export type KeyReader = (envName: string, account: string) => string | undefined;

const SERVICES = {
  steel: { label: 'Steel', env: 'STEEL_API_KEY' },
  browserbase: { label: 'Browserbase', env: 'BROWSERBASE_API_KEY' },
} as const;

/**
 * IPv4 and IPv6 ranges that must never be reached from a page sub-request: loopback, the
 * private blocks, link-local (cloud metadata lives here), carrier NAT, multicast and reserved.
 */
const PRIVATE_V4: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function ipv4ToNumber(ip: string): number | undefined {
  const m = IPV4.exec(ip);
  if (!m) return undefined;
  let n = 0;
  for (let i = 1; i <= 4; i++) {
    const part = Number(m[i]);
    if (part > 255) return undefined;
    n = n * 256 + part;
  }
  return n;
}

function isPrivateV4(ip: string): boolean {
  const n = ipv4ToNumber(ip);
  if (n === undefined) return false;
  return PRIVATE_V4.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (n & mask) >>> 0 === (ipv4ToNumber(base)! & mask) >>> 0;
  });
}

/** True for loopback, private, link-local and other addresses a page must not reach. */
export function isPrivateAddress(host: string): boolean {
  let h = host.trim().toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h.endsWith('.')) h = h.slice(0, -1);
  if (!h) return true;

  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h === 'local' || h.endsWith('.local') || h.endsWith('.internal')) return true;

  if (IPV4.test(h)) return isPrivateV4(h);

  // IPv4-mapped IPv6 (::ffff:127.0.0.1) and the compressed form (::ffff:7f00:1).
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(h);
  if (mapped) return isPrivateV4(mapped[1]);
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
  if (mappedHex) {
    const hi = Number.parseInt(mappedHex[1], 16);
    const lo = Number.parseInt(mappedHex[2], 16);
    const ip = `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
    return isPrivateV4(ip);
  }

  if (h === '::' || h === '::1') return true;
  // fc00::/7 (unique local) and fe80::/10 (link-local).
  if (/^f[cd][0-9a-f]{0,2}:/.test(h) || /^fe[89ab][0-9a-f]?:/.test(h)) return true;
  // Multicast and the all-zeros/unspecified forms written out.
  if (/^ff[0-9a-f]{0,2}:/.test(h)) return true;

  return false;
}

export interface PrivateGuardOptions {
  /** REMY_BROWSER_LOCAL=on lets local addresses through, as it does for Remy's own browser. */
  allowLocal?: boolean;
}

/**
 * Wraps a fetch so every page sub-request is checked first: a private, loopback or
 * link-local address is refused unless local browsing was turned on with
 * REMY_BROWSER_LOCAL. Keeps cloud browsers from being used as a way into the machine
 * or the local network.
 */
export function guardPrivateFetch(inner: FetchLike, opts: PrivateGuardOptions = {}): FetchLike {
  return (async (input: Parameters<FetchLike>[0], init?: Parameters<FetchLike>[1]) => {
    if (opts.allowLocal) return inner(input, init);
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : (input as { url?: string }).url;
    let host: string | undefined;
    if (url) {
      try {
        host = new URL(url).hostname;
      } catch {
        host = undefined;
      }
    }
    if (host && isPrivateAddress(host))
      throw new Error(
        `Remy blocked a request to a private address (${host}). Set REMY_BROWSER_LOCAL=on to allow local addresses.`,
      );
    return inner(input, init);
  }) as FetchLike;
}

function localBrowserAllowed(env: Record<string, string | undefined>): boolean {
  return (env.REMY_BROWSER_LOCAL ?? '').trim().toLowerCase() === 'on';
}

export type RemoteChoice =
  | { kind: 'local' }
  | { kind: 'remote'; provider: RemoteSessionProvider; secrets: string[] }
  | { kind: 'error'; message: string };

/**
 * REMY_BROWSER=steel|browserbase picks a cloud browser; anything else (or nothing) keeps Remy's
 * own browser on this computer. A missing key is an error, never a quiet switch back to local.
 */
export function resolveRemoteBrowser(
  env: Record<string, string | undefined>,
  readKey: KeyReader,
  fetch?: FetchLike,
): RemoteChoice {
  const want = (env.REMY_BROWSER ?? '').trim().toLowerCase();
  if (!want || want === 'local') return { kind: 'local' };
  if (want !== 'steel' && want !== 'browserbase')
    return {
      kind: 'error',
      message: `REMY_BROWSER=${want} is not a browser Remy knows. Use steel, browserbase, or leave it unset.`,
    };
  const svc = SERVICES[want];
  const apiKey = readKey(svc.env, want);
  if (!apiKey)
    return {
      kind: 'error',
      message: `REMY_BROWSER=${want} needs a key. Set ${svc.env} (or save it in the Keychain: security add-generic-password -s remy -a ${want} -w), or unset REMY_BROWSER to use the browser on this computer.`,
    };
  const inner: FetchLike = fetch ?? (globalThis.fetch as unknown as FetchLike);
  const safeFetch = guardPrivateFetch(inner, { allowLocal: localBrowserAllowed(env) });
  if (want === 'steel')
    return {
      kind: 'remote',
      provider: createSteelProvider({ apiKey, fetch: safeFetch }),
      secrets: [apiKey],
    };
  const projectId = readKey('BROWSERBASE_PROJECT_ID', 'browserbase-project');
  if (!projectId)
    return {
      kind: 'error',
      message:
        'REMY_BROWSER=browserbase needs a project id. Set BROWSERBASE_PROJECT_ID (or save it in the Keychain: security add-generic-password -s remy -a browserbase-project -w), or unset REMY_BROWSER.',
    };
  return {
    kind: 'remote',
    provider: createBrowserbaseProvider({ apiKey, projectId, fetch: safeFetch }),
    secrets: [apiKey, projectId],
  };
}

/** A synchronous key reader: the environment first, then (macOS, REMY_KEYCHAIN not off) the Keychain. */
export function makeKeyReader(
  env: Record<string, string | undefined>,
  opts: { platform?: NodeJS.Platform; exec?: Exec } = {},
): KeyReader {
  return (envName, account) => {
    const fromEnv = env[envName]?.trim();
    if (fromEnv) return fromEnv;
    if ((opts.platform ?? process.platform) !== 'darwin' || keychainOff(env, Boolean(opts.exec)))
      return undefined;
    try {
      return keychainGet(opts.exec ?? realExec, account)?.trim() || undefined;
    } catch {
      return undefined;
    }
  };
}

/** Where each cloud-browser key comes from, and the plain lines `remy search` shows. */
export async function remoteBrowserStatus(
  env: Record<string, string | undefined>,
  opts: ServiceKeyOptions = {},
): Promise<{
  sources: Record<'steel' | 'browserbase' | 'browserbase-project', KeySource>;
  found: { name: string; value: string }[];
  lines: string[];
}> {
  const names = [
    ['steel', 'STEEL_API_KEY'],
    ['browserbase', 'BROWSERBASE_API_KEY'],
    ['browserbase-project', 'BROWSERBASE_PROJECT_ID'],
  ] as const;
  const reads = await Promise.all(names.map(([a, n]) => readServiceKey(n, a, env, opts)));
  const sources = Object.fromEntries(
    names.map(([a], i) => [a, reads[i]?.source ?? 'none']),
  ) as Record<(typeof names)[number][0], KeySource>;
  const found = names.flatMap(([, n], i) => {
    const r = reads[i];
    return r?.source === 'keychain' && r.value ? [{ name: n, value: r.value }] : [];
  });
  const where = (n: string, s: KeySource) =>
    s === 'env' ? `env (${n})` : s === 'keychain' ? 'Keychain' : 'none';
  const want = (env.REMY_BROWSER ?? '').trim().toLowerCase();
  const lines = [
    want === 'steel' || want === 'browserbase'
      ? `Browser: ${SERVICES[want].label}, a cloud browser (REMY_BROWSER=${want}).`
      : 'Browser: on this computer. Optional cloud browser: REMY_BROWSER=steel or browserbase.',
    `  steel       key: ${where('STEEL_API_KEY', sources.steel)}`,
    `  browserbase key: ${where('BROWSERBASE_API_KEY', sources.browserbase)}, project: ${where('BROWSERBASE_PROJECT_ID', sources['browserbase-project'])}`,
  ];
  return { sources, found, lines };
}
