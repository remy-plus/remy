// The vetting proxy against real sockets: it must refuse a private address, refuse a name that
// answers with a private address among public ones (the rebinding case), and forward a request to
// exactly the address it approved.

import http from 'node:http';
import { type AddressInfo, connect, createServer as createTcpServer } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { startVettingProxy, type VettingProxy } from './vetting-proxy.ts';

const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

async function target(): Promise<{ port: number; url: string }> {
  const server = http.createServer((_req, res) => res.end('hello from the target'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  closers.push(() => new Promise<void>((r) => server.close(() => r())));
  const port = (server.address() as AddressInfo).port;
  return { port, url: `http://target.test:${port}` };
}

async function proxy(o: Parameters<typeof startVettingProxy>[0]): Promise<VettingProxy> {
  const p = await startVettingProxy(o);
  closers.push(() => p.close());
  return p;
}

/** One request through the proxy, in absolute form as a browser sends it. */
function through(p: VettingProxy, url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: p.port, path: url, headers: { host: new URL(url).host } },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe('the vetting proxy', () => {
  it('refuses a host that resolves to a private address', async () => {
    const t = await target();
    const p = await proxy({ lookup: async () => ['127.0.0.1'] });
    const r = await through(p, t.url);
    expect(r.status).toBe(403);
  });

  it('refuses a host that answers with a private address next to a public one', async () => {
    const t = await target();
    // The rebinding answer: the first is public, so a check that stops at one address would pass.
    const p = await proxy({ lookup: async () => ['93.184.216.34', '127.0.0.1'] });
    expect((await through(p, t.url)).status).toBe(403);
  });

  it('forwards to the address it approved, with the page’s own Host header', async () => {
    const t = await target();
    const looked: string[] = [];
    const p = await proxy({
      block: () => false,
      lookup: async (host) => {
        looked.push(host);
        return ['127.0.0.1'];
      },
    });
    const r = await through(p, t.url);
    expect(r.status).toBe(200);
    expect(r.body).toBe('hello from the target');
    expect(looked).toEqual(['target.test']);
  });

  it('tunnels CONNECT only to a vetted address, and refuses a private one', async () => {
    const echo = createTcpServer((s) => s.pipe(s));
    await new Promise<void>((r) => echo.listen(0, '127.0.0.1', () => r()));
    closers.push(() => new Promise<void>((r) => echo.close(() => r())));
    const port = (echo.address() as AddressInfo).port;

    const ask = (p: VettingProxy, authority: string) =>
      new Promise<string>((resolve) => {
        const s = connect(p.port, '127.0.0.1', () => {
          s.write(`CONNECT ${authority} HTTP/1.1\r\nhost: ${authority}\r\n\r\n`);
        });
        let got = '';
        s.on('data', (c) => {
          got += c;
          if (got.includes('\r\n\r\n')) {
            if (got.startsWith('HTTP/1.1 200')) s.write('ping');
            else s.end();
          }
          if (got.includes('ping')) s.end();
        });
        s.on('close', () => resolve(got));
        s.on('error', () => resolve(got));
      });

    const blocked = await proxy({ lookup: async () => ['127.0.0.1'] });
    expect(await ask(blocked, `127.0.0.1:${port}`)).toMatch(/^HTTP\/1\.1 403/);

    const open = await proxy({ block: () => false, lookup: async () => ['127.0.0.1'] });
    const ok = await ask(open, `echo.test:${port}`);
    expect(ok).toMatch(/^HTTP\/1\.1 200/);
    expect(ok).toContain('ping');
  });
});
