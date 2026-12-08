import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { openApprovals } from './approvals.ts';
import { createApprovalsMount } from './serve-approvals.ts';
import { type Kit, startKit } from './serve-kit.test-kit.ts';

const kits: Kit[] = [];
afterEach(async () => {
  for (const k of kits.splice(0)) {
    await k.close();
    rmSync(k.home, { recursive: true, force: true });
  }
});

async function start() {
  const kit = await startKit((home) => [createApprovalsMount({ approvals: openApprovals(home) })]);
  kits.push(kit);
  return kit;
}

describe('/api/approvals', () => {
  it('lists nothing at first', async () => {
    const kit = await start();
    const r = await kit.api('/api/approvals');
    expect(r.status).toBe(200);
    expect(r.json.entries).toEqual([]);
  });

  it('needs the token', async () => {
    const kit = await start();
    expect((await kit.api('/api/approvals', { token: null })).status).toBe(401);
    expect(
      (await kit.api('/api/approvals/write_file', { method: 'DELETE', token: null })).status,
    ).toBe(401);
  });

  it('removes one entry by name, and a name with a slash in it', async () => {
    const kit = await start();
    const store = openApprovals(kit.home);
    store.add('write_file', 'write');
    store.add('mcp:notes/create', 'write');
    const listed = (await kit.api('/api/approvals')).json.entries.map(
      (e: { tool: string }) => e.tool,
    );
    expect(listed).toEqual(['write_file', 'mcp:notes/create']);

    expect(
      (
        await kit.api(`/api/approvals/${encodeURIComponent('mcp:notes/create')}`, {
          method: 'DELETE',
        })
      ).status,
    ).toBe(200);
    expect(openApprovals(kit.home).names()).toEqual(['write_file']);

    expect((await kit.api('/api/approvals/write_file', { method: 'DELETE' })).status).toBe(200);
    expect(openApprovals(kit.home).names()).toEqual([]);
  });

  it('answers 404 for a name that is not there, and 405 for the wrong method', async () => {
    const kit = await start();
    expect((await kit.api('/api/approvals/nope', { method: 'DELETE' })).status).toBe(404);
    expect((await kit.api('/api/approvals', { method: 'POST', body: {} })).status).toBe(405);
    expect((await kit.api('/api/approvals/a', { method: 'GET' })).status).toBe(405);
  });
});
