import { afterEach, describe, expect, it, vi } from 'vitest';

const launch = vi.fn();
const connect = vi.fn();
vi.mock('playwright-core', () => ({
  chromium: { launchPersistentContext: launch, connectOverCDP: connect },
}));

import { createLocalBrowser } from './driver.ts';
import type { RemoteSessionProvider } from './remote.ts';

function fakeContext() {
  const handlers: Record<string, (...a: unknown[]) => void> = {};
  const page = {
    isClosed: () => false,
    url: () => 'about:blank',
    title: async () => '',
    waitForLoadState: async () => {},
    goto: async () => {},
    evaluate: async () => ({ url: 'https://example.com/', title: 'T', text: 'hi', elements: [] }),
  };
  return {
    setDefaultNavigationTimeout: () => {},
    setDefaultTimeout: () => {},
    on: (e: string, h: (...a: unknown[]) => void) => {
      handlers[e] = h;
    },
    route: vi.fn(async (pattern: string, handler: (...a: unknown[]) => void) => {
      handlers[`route:${pattern}`] = handler;
    }),
    handlers,
    pages: () => [page],
    newPage: async () => page,
    close: async () => {},
  };
}

function provider(opts: { close: () => Promise<void>; cdpUrl?: string }): RemoteSessionProvider {
  return {
    id: 'steel',
    label: 'Steel',
    createSession: async () => ({
      cdpUrl: opts.cdpUrl ?? 'wss://connect.steel.dev?apiKey=KEY123&sessionId=s1',
      sessionId: 's1',
      close: opts.close,
    }),
  };
}

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('remote driver', () => {
  it('connects over CDP instead of launching, once, and guards navigation', async () => {
    const ctx = fakeContext();
    connect.mockResolvedValue({ contexts: () => [ctx], newContext: async () => ctx });
    const close = vi.fn(async () => {});
    const b = createLocalBrowser({ profileDir: '/nonexistent', remote: provider({ close }) });
    expect(b.notice).toBe("Pages open in Steel's cloud browser, not on this computer.");
    await b.open('https://example.com/');
    await b.snapshot();
    expect(launch).not.toHaveBeenCalled();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(connect.mock.calls[0]?.[0]).toContain('connect.steel.dev');
    expect(ctx.route).toHaveBeenCalled(); // local-address guard is installed
    await b.close();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('checks every request a page makes, not only navigations', async () => {
    const ctx = fakeContext();
    connect.mockResolvedValue({ contexts: () => [ctx], newContext: async () => ctx });
    const b = createLocalBrowser({
      profileDir: '/nonexistent',
      remote: provider({ close: async () => {} }),
    });
    await b.open('https://example.com/');
    const handler = ctx.handlers['route:**/*'] as (r: unknown) => Promise<void>;
    const run = async (url: string) => {
      const abort = vi.fn();
      const pass = vi.fn();
      await handler({
        request: () => ({ url: () => url, isNavigationRequest: () => false }),
        abort,
        continue: pass,
      });
      return { aborted: abort.mock.calls[0]?.[0], passed: pass.mock.calls.length === 1 };
    };
    // A page must not read this computer or its network through an image, a script or a fetch.
    expect(await run('http://127.0.0.1:7790/api/health')).toEqual({
      aborted: 'blockedbyclient',
      passed: false,
    });
    expect(await run('http://[::1]/x.js')).toEqual({ aborted: 'blockedbyclient', passed: false });
    // Public resources still load, and data: stays inside the page.
    expect(await run('https://93.184.216.34/app.js')).toEqual({ aborted: undefined, passed: true });
    expect(await run('data:image/png;base64,xx')).toEqual({ aborted: undefined, passed: true });
    await b.close();
  });

  it('keeps the allowed-sites list for pages, not for their resources', async () => {
    const ctx = fakeContext();
    connect.mockResolvedValue({ contexts: () => [ctx], newContext: async () => ctx });
    const b = createLocalBrowser({
      profileDir: '/nonexistent',
      allow: ['example.test'],
      remote: provider({ close: async () => {} }),
    });
    await b.open('https://example.test/');
    const handler = ctx.handlers['route:**/*'] as (r: unknown) => Promise<void>;
    const run = async (url: string, navigation: boolean) => {
      const abort = vi.fn();
      const pass = vi.fn();
      await handler({
        request: () => ({ url: () => url, isNavigationRequest: () => navigation }),
        abort,
        continue: pass,
      });
      return { aborted: abort.mock.calls[0]?.[0], passed: pass.mock.calls.length === 1 };
    };
    expect(await run('https://other.test/', true)).toEqual({
      aborted: 'blockedbyclient',
      passed: false,
    });
    // A font or script from a CDN is not the page being opened.
    expect(await run('https://cdn.other.test/app.js', false)).toEqual({
      aborted: undefined,
      passed: true,
    });
    await b.close();
  });

  it('keeps the key out of a connection failure and releases the session', async () => {
    connect.mockRejectedValue(
      new Error('connect failed wss://connect.steel.dev?apiKey=KEY123&sessionId=s1'),
    );
    const close = vi.fn(async () => {});
    const b = createLocalBrowser({ profileDir: '/nonexistent', remote: provider({ close }) });
    const err = (await b.open('https://example.com/').catch((e: Error) => e)) as Error;
    expect(err.message).toContain('Steel started a session');
    expect(err.message).not.toContain('KEY123');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('has no window to show', async () => {
    const ctx = fakeContext();
    connect.mockResolvedValue({ contexts: () => [ctx], newContext: async () => ctx });
    const b = createLocalBrowser({
      profileDir: '/nonexistent',
      remote: provider({ close: async () => {} }),
    });
    await b.open('https://example.com/');
    await expect(b.show()).rejects.toThrow(/cloud browser/);
  });

  it('releases the session after the idle time', async () => {
    vi.useFakeTimers();
    const ctx = fakeContext();
    connect.mockResolvedValue({ contexts: () => [ctx], newContext: async () => ctx });
    const close = vi.fn(async () => {});
    const b = createLocalBrowser({
      profileDir: '/nonexistent',
      remote: provider({ close }),
      idleMs: 1000,
    });
    await b.snapshot();
    await vi.advanceTimersByTimeAsync(999);
    expect(close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(close).toHaveBeenCalledTimes(1);
  });
  it('an engine on this computer says so, not "cloud", and has no window or profile', async () => {
    const ctx = fakeContext();
    connect.mockResolvedValue({ contexts: () => [ctx], newContext: async () => ctx });
    const close = vi.fn(async () => {});
    const b = createLocalBrowser({
      profileDir: '/nonexistent',
      remote: {
        ...provider({ close }),
        id: 'lightpanda',
        label: 'Lightpanda',
        notice: 'Pages open in Lightpanda.',
        noWindow: 'Lightpanda has no window to show.',
      },
    });
    expect(b.notice).toBe('Pages open in Lightpanda.');
    await b.open('https://example.com/');
    const err = (await b.show().catch((e: Error) => e)) as Error;
    expect(err.message).toContain('Lightpanda has no window to show.');
    expect(err.message).not.toMatch(/cloud/);
    await b.close();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('shows the fallback notice when Chrome is used instead of an engine that was asked for', () => {
    const b = createLocalBrowser({ profileDir: '/nonexistent', fallbackNotice: 'Using Chrome.' });
    expect(b.notice).toBe('Using Chrome.');
  });
  it('opens its own tab when the engine asks for one, even if it has a page already', async () => {
    const ctx = fakeContext();
    const fresh = vi.spyOn(ctx, 'newPage');
    connect.mockResolvedValue({ contexts: () => [ctx], newContext: async () => ctx });
    const b = createLocalBrowser({
      profileDir: '/nonexistent',
      remote: { ...provider({ close: async () => {} }), ownTab: true },
    });
    await b.open('https://example.com/');
    expect(fresh).toHaveBeenCalledTimes(1);
  });
});
