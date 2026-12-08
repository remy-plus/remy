// The Host header rule, shared by `remy serve` and the webhook listener. A page that rebinds DNS
// reaches a local server with the attacker's domain in Host, never one of the names below, so
// checking Host is what makes rebinding useless even when the address is reached.

export const LOOPBACK_NAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Host header rule (blocks DNS rebinding: a rebinding page's Host is the attacker's domain, never
 * one of these). Accepted: 127.0.0.1, localhost or [::1] with any port (any port so a Docker
 * published port still works), plus the entries of `allowed`. Anything else gets 421.
 */
export function hostAllowed(host: string | undefined, allowed: readonly string[] = []): boolean {
  if (!host) return false;
  const h = host.toLowerCase();
  const name = h.startsWith('[') ? h.slice(0, h.indexOf(']') + 1) : (h.split(':')[0] as string);
  if (LOOPBACK_NAMES.has(name) && (h === name || /^:\d{1,5}$/.test(h.slice(name.length))))
    return true;
  return allowed.some((a) => {
    const x = a.toLowerCase();
    return h === x || (!/:\d+$/.test(x) && name === (x.startsWith('[') ? x : x.split(':')[0]));
  });
}

/** Minimal shape of `os.networkInterfaces()`, so tests can feed fixed values. */
export type InterfaceMap = Record<string, readonly { address: string }[] | undefined>;

/**
 * Host names this machine answers to, for the Host check. Bound to 0.0.0.0 or ::, that is every
 * interface address, the hostname and `hostname.local`; bound to one address, just that address.
 * Bare names mean any port (Docker may publish a different one). A rebinding page carries its own
 * domain in Host, never these. Read at listen time: addresses gained later need REMY_SERVE_HOSTS
 * or a restart.
 */
export function ownHosts(bindHost: string, interfaces: InterfaceMap, hostname: string): string[] {
  const fmt = (a: string): string | null => {
    const bare = a.split('%')[0] as string;
    if (!bare || /^fe80:/i.test(bare)) return null;
    return bare.includes(':') ? `[${bare}]` : bare;
  };
  const unspecified = ['0.0.0.0', '::', '::0'].includes(bindHost);
  if (!unspecified) {
    const one = fmt(bindHost);
    return one && !LOOPBACK_NAMES.has(one) ? [one.toLowerCase()] : [];
  }
  const out = new Set<string>();
  for (const list of Object.values(interfaces))
    for (const i of list ?? []) {
      const a = fmt(i.address);
      if (a) out.add(a.toLowerCase());
    }
  const h = hostname.trim().toLowerCase();
  if (h) {
    out.add(h);
    if (!h.includes('.')) out.add(`${h}.local`);
  }
  return [...out];
}
