import { describe, expect, it, vi } from 'vitest';
import {
  guardPrivateFetch,
  isPrivateAddress,
  resolveRemoteBrowser,
} from './browser-remote.ts';

const keys =
  (m: Record<string, string>) =>
  (env: string): string | undefined =>
    m[env];

describe('resolveRemoteBrowser', () => {
  it('stays local by default', () => {
    expect(resolveRemoteBrowser({}, keys({}))).toEqual({ kind: 'local' });
    expect(resolveRemoteBrowser({ REMY_BROWSER: 'local' }, keys({}))).toEqual({ kind: 'local' });
  });

  it('names the variable when the key is missing, and never falls back', () => {
    const r = resolveRemoteBrowser({ REMY_BROWSER: 'steel' }, keys({}));
    expect(r.kind).toBe('error');
    expect(r.kind === 'error' && r.message).toContain('STEEL_API_KEY');
    const b = resolveRemoteBrowser(
      { REMY_BROWSER: 'browserbase' },
      keys({ BROWSERBASE_API_KEY: 'k' }),
    );
    expect(b.kind === 'error' && b.message).toContain('BROWSERBASE_PROJECT_ID');
  });

  it('rejects an unknown name', () => {
    expect(resolveRemoteBrowser({ REMY_BROWSER: 'x' }, keys({})).kind).toBe('error');
  });

  it('builds both providers', () => {
    const s = resolveRemoteBrowser({ REMY_BROWSER: 'Steel' }, keys({ STEEL_API_KEY: 'sk-1234' }));
    expect(s.kind === 'remote' && s.provider.id).toBe('steel');
    const b = resolveRemoteBrowser(
      { REMY_BROWSER: 'browserbase' },
      keys({ BROWSERBASE_API_KEY: 'bb-1234', BROWSERBASE_PROJECT_ID: 'p-1' }),
    );
    expect(b.kind === 'remote' && b.secrets).toEqual(['bb-1234', 'p-1']);
  });
});

describe('isPrivateAddress', () => {
  it('flags loopback, private and link-local hosts', () => {
    for (const host of [
      'localhost',
      'app.localhost',
      'printer.local',
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254',
      '0.0.0.0',
      '100.64.0.1',
      '::1',
      '::',
      'fd00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
    ])
      expect(isPrivateAddress(host), host).toBe(true);
  });

  it('allows ordinary public hosts', () => {
    for (const host of [
      'example.com',
      'api.steel.dev',
      '172.32.0.1',
      '8.8.8.8',
      '2606:4700:4700::1111',
    ])
      expect(isPrivateAddress(host), host).toBe(false);
  });
});

describe('guardPrivateFetch', () => {
  const ok = (async () => new Response('ok')) as unknown as typeof fetch;

  it('refuses to reach a private address', async () => {
    const inner = vi.fn(ok);
    const guarded = guardPrivateFetch(inner as never);
    await expect(guarded('http://127.0.0.1:8080/secret')).rejects.toThrow(/private address/);
    await expect(guarded('https://localhost/admin')).rejects.toThrow(/private address/);
    await expect(guarded('http://169.254.169.254/latest/meta-data')).rejects.toThrow(
      /private address/,
    );
    expect(inner).not.toHaveBeenCalled();
  });

  it('passes public URLs through', async () => {
    const inner = vi.fn(ok);
    const guarded = guardPrivateFetch(inner as never);
    await guarded('https://example.com/page');
    expect(inner).toHaveBeenCalledWith('https://example.com/page', undefined);
  });

  it('lets local addresses through when REMY_BROWSER_LOCAL is on', async () => {
    const inner = vi.fn(ok);
    const guarded = guardPrivateFetch(inner as never, { allowLocal: true });
    await guarded('http://127.0.0.1:3000/');
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it('hands a guarded fetch to each provider', () => {
    const inner = vi.fn(ok);
    const steel = resolveRemoteBrowser(
      { REMY_BROWSER: 'steel' },
      keys({ STEEL_API_KEY: 'sk-1234' }),
      inner as never,
    );
    expect(steel.kind).toBe('remote');
    const browserbase = resolveRemoteBrowser(
      { REMY_BROWSER: 'browserbase' },
      keys({ BROWSERBASE_API_KEY: 'bb', BROWSERBASE_PROJECT_ID: 'p' }),
      inner as never,
    );
    expect(browserbase.kind).toBe('remote');
  });
});
