// A local HTTP proxy for Chrome that closes the DNS-rebinding gap. The route check in driver.ts
// resolves a host and then lets Chrome resolve it again to connect; a name whose answer changes
// between the two lookups (a short TTL, a rebound record) could pass the check as a public address
// and connect to this computer. Here the proxy resolves the name once, refuses it if any answer is
// a private address, and then connects to exactly the address it approved: there is no second
// lookup to rebind. Chrome reaches the proxy on loopback, and the proxy is what reaches the world.
//
// It handles what Chrome sends a proxy: CONNECT for https and wss (the bytes are piped, so TLS is
// end to end and the proxy never reads it), plain http requests, and websocket upgrades.
import { promises as dns } from 'node:dns';
import http from 'node:http';
import { type AddressInfo, connect, isIP, type Socket } from 'node:net';
import { isPrivateAddress } from '@remy/tools';

export interface VettingProxyOptions {
  /** True if the address must not be contacted. Defaults to isPrivateAddress. */
  block?: (ip: string) => boolean;
  /** host -> IP addresses. Defaults to the system resolver. */
  lookup?: (host: string) => Promise<string[]>;
}

export interface VettingProxy {
  port: number;
  /** Stops listening and drops every open connection. */
  close(): Promise<void>;
}

const REFUSED = 'HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\nconnection: close\r\n\r\n';

/** `host:port`, where an IPv6 host is written `[::1]:443`. */
function splitAuthority(authority: string): { host: string; port: number } | undefined {
  const at = authority.lastIndexOf(':');
  if (at < 0) return undefined;
  const host = authority.slice(0, at).replace(/^\[|\]$/g, '');
  const port = Number(authority.slice(at + 1));
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return undefined;
  return { host, port };
}

export async function startVettingProxy(opts: VettingProxyOptions = {}): Promise<VettingProxy> {
  const blocked = opts.block ?? isPrivateAddress;
  const lookup =
    opts.lookup ??
    (async (host: string) => (await dns.lookup(host, { all: true })).map((a) => a.address));

  /**
   * The one address to connect to. Every answer is checked, not just the one used: a name that
   * answers with a public and a private address is refused. The address returned here is the
   * address connected to, with no further resolution.
   */
  const pin = async (host: string): Promise<string> => {
    const bare = host.toLowerCase().replace(/^\[|\]$/g, '');
    let addrs: string[];
    if (isIP(bare)) addrs = [bare];
    else if (bare === 'localhost' || bare.endsWith('.localhost')) addrs = ['127.0.0.1', '::1'];
    else {
      try {
        addrs = await lookup(bare);
      } catch {
        throw new Error(`${bare} could not be resolved`);
      }
    }
    if (!addrs.length || addrs.some((a) => blocked(a)))
      throw new Error(`${bare} resolves to a non-public address`);
    return addrs[0] as string;
  };

  // Every connection and request still open, so close() leaves nothing behind.
  const open = new Set<Socket | http.ClientRequest>();
  const keep = <T extends Socket | http.ClientRequest>(s: T): T => {
    open.add(s);
    s.on('close', () => open.delete(s));
    return s;
  };

  const server = http.createServer((req, res) => {
    // A proxy gets the whole address in the request line. Anything else did not come from Chrome.
    let url: URL;
    try {
      url = new URL(req.url ?? '');
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      res.writeHead(400).end();
      return;
    }
    const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
    void pin(url.hostname).then(
      (ip) => {
        const up = http.request(
          {
            host: ip,
            port,
            method: req.method,
            path: `${url.pathname}${url.search}`,
            // The page's own Host header stays: the site is reached by name, at the vetted address.
            headers: { ...req.headers, host: url.host },
          },
          (answer) => {
            res.writeHead(answer.statusCode ?? 502, answer.headers);
            answer.pipe(res);
          },
        );
        keep(up);
        up.on('error', () => res.destroy());
        req.pipe(up);
      },
      () => res.writeHead(403).end(),
    );
  });

  /** CONNECT (https, wss) and websocket upgrades: pin, connect, then pipe both ways untouched. */
  const tunnel = (host: string, port: number, client: Socket, head: Buffer, preface?: string) => {
    void pin(host).then(
      (ip) => {
        const up = keep(connect({ host: ip, port }));
        up.once('connect', () => {
          if (!client.destroyed) {
            client.write(preface ?? 'HTTP/1.1 200 Connection Established\r\n\r\n');
            if (head.length) up.write(head);
            up.pipe(client);
            client.pipe(up);
          } else up.destroy();
        });
        up.on('error', () => client.destroy());
        client.on('error', () => up.destroy());
      },
      () => {
        client.end(REFUSED);
      },
    );
  };

  server.on('connect', (req, client: Socket, head: Buffer) => {
    keep(client);
    const target = splitAuthority(req.url ?? '');
    if (!target) return void client.end(REFUSED);
    tunnel(target.host, target.port, client, head);
  });

  server.on('upgrade', (req, client: Socket, head: Buffer) => {
    keep(client);
    let url: URL;
    try {
      url = new URL(req.url ?? '');
    } catch {
      return void client.end(REFUSED);
    }
    const port = Number(url.port) || 80;
    // The request line and headers are forwarded as they are, with the vetted address underneath.
    const lines = [`${req.method} ${url.pathname}${url.search} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2)
      lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    tunnel(url.hostname, port, client, head, `${lines.join('\r\n')}\r\n\r\n`);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((done) => {
        for (const s of open) s.destroy();
        server.close(() => done());
      }),
  };
}
