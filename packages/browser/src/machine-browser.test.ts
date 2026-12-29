// Runs the real start script on this computer, standing in for the cloud machine, so the relay and
// the connection are tested against a real Chromium. Skipped where there is none.
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalBrowser } from './driver.ts';
import { type BrowserMachine, createMachineBrowser } from './machine-browser.ts';

/** The Chromium Playwright expects, or else any one it has downloaded before. */
function findChromium(): string | undefined {
  const wanted = chromium.executablePath();
  if (existsSync(wanted)) return wanted;
  const cache = join(wanted, '..', '..', '..');
  if (!existsSync(cache)) return undefined;
  return readdirSync(cache)
    .filter((d) => /^chromium-\d+$/.test(d))
    .map((d) => join(cache, d, 'chrome-linux64', 'chrome'))
    .find((path) => existsSync(path));
}

const chromePath = process.platform === 'linux' ? findChromium() : undefined;
const CHROME_PORT = 9300 + (process.pid % 300);
const RELAY_PORT = CHROME_PORT + 400;

describe.skipIf(!chromePath)('a browser on a machine', () => {
  let home: string;
  let site: Server;
  let url: string;
  const closed: number[] = [];
  let machine: BrowserMachine;

  beforeAll(async () => {
    home = mkdtempSync(join(tmpdir(), 'remy-machine-'));
    const chrome = join(home, 'chrome');
    writeFileSync(chrome, `#!/bin/sh\nexec "${chromePath}" "$@" --headless=new --no-sandbox\n`);
    chmodSync(chrome, 0o700);
    site = createServer((req, res) => {
      const signIn = req.url === '/sign-in';
      res.writeHead(200, {
        'content-type': 'text/html',
        ...(signIn && { 'set-cookie': 'who=sam; Max-Age=600; Path=/' }),
      });
      res.end(`<title>Site</title><p>cookie: ${req.headers.cookie ?? 'none'}</p>`);
    });
    await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    machine = {
      run: (command, { timeoutMs }) =>
        new Promise((done) => {
          execFile(
            'sh',
            ['-c', command],
            { timeout: timeoutMs, env: { ...process.env, HOME: home, REMY_CHROME: chrome } },
            (err, stdout, stderr) =>
              done({
                exitCode: err ? ((err as { code?: number }).code ?? 1) : 0,
                stdout,
                stderr,
              }),
          );
        }),
      ports: {
        listenOn: '127.0.0.1',
        open: async (port) => ({
          url: `http://127.0.0.1:${port}`,
          headers: { authorization: 'Bearer test' },
          secrets: ['test'],
        }),
        close: async (port) => void closed.push(port),
      },
    };
  });

  afterAll(() => {
    site?.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  const provider = () =>
    createMachineBrowser({
      service: 'Test',
      machine,
      chromePort: CHROME_PORT,
      relayPort: RELAY_PORT,
    });

  const status = (path: string, headers: Record<string, string> = {}) =>
    new Promise<number>((done, fail) => {
      request({ host: '127.0.0.1', port: RELAY_PORT, path, headers }, (res) => {
        res.resume();
        done(res.statusCode ?? 0);
      })
        .on('upgrade', (_res, socket) => {
          socket.destroy();
          done(101);
        })
        .on('error', fail)
        .end();
    });

  it('opens pages and keeps the sign-in for the next session', async () => {
    const browse = async (path: string) => {
      const browser = createLocalBrowser({
        profileDir: join(home, 'unused'),
        allowLocal: true,
        remote: provider(),
      });
      try {
        return await browser.open(`${url}${path}`);
      } finally {
        await browser.close();
      }
    };
    expect((await browse('/sign-in')).text).toContain('cookie: none');
    expect((await browse('/')).text).toContain('cookie: who=sam');
    expect(closed).toEqual([RELAY_PORT, RELAY_PORT]);
  }, 120_000);

  it('passes only the browser address, and never to a web page', async () => {
    const session = await provider().createSession();
    const path = new URL(session.cdpUrl).pathname;
    const upgrade = {
      connection: 'Upgrade',
      upgrade: 'websocket',
      'sec-websocket-version': '13',
      'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
    };
    try {
      expect(await status(path, upgrade)).toBe(101);
      expect(await status(path, { ...upgrade, origin: 'https://evil.example' })).toBe(403);
      expect(await status('/json/version')).toBe(403);
      expect(await status('/json/list', upgrade)).toBe(403);
    } finally {
      await session.close();
    }
  }, 120_000);
});
