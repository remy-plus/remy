import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readServiceKey, saveServiceKey } from './service-keys.ts';

describe('a machine key on a computer without a Keychain', () => {
  it('is kept in a private file and read back', async () => {
    const home = mkdtempSync(join(tmpdir(), 'remy-key-'));
    const where = saveServiceKey('instabox', 'ibk_abc123', { env: {}, home, platform: 'linux' });
    expect(where).toBe('file');
    expect(statSync(join(home, 'mcp-secrets.json')).mode & 0o777).toBe(0o600);
    expect(
      await readServiceKey('INSTABOX_API_KEY', 'instabox', {}, { home, platform: 'linux' }),
    ).toEqual({ value: 'ibk_abc123', source: 'file' });
  });

  it('leaves other service keys to the environment', () => {
    const home = mkdtempSync(join(tmpdir(), 'remy-key-'));
    expect(() => saveServiceKey('steel', 'k', { env: {}, home, platform: 'linux' })).toThrow(
      'environment',
    );
  });
});
