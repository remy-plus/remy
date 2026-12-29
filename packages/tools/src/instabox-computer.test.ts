import { describe, expect, it } from 'vitest';
import { boatComputer } from './boat-computer.ts';
import { ComputerSetupError } from './computer.ts';
import { INSTABOX_NO_KEY, type InstaboxConfig, instaboxComputer } from './instabox-computer.ts';

const KEY = 'ibk_secretkey123';
type Call = { method: string; path: string; body: unknown; headers: Record<string, string> };
type Reply = { status?: number; body?: unknown } | Error;

/** A fake service: answers each call from a queue of replies, in order, and records the calls. */
function fake(replies: Reply[]) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    calls.push({
      method: String(init.method),
      path: u.pathname.replace(/^\/(api\/)?v1/, '') + u.search,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      headers: init.headers as Record<string, string>,
    });
    const r = replies.shift();
    if (!r) throw new Error('unexpected call');
    if (r instanceof Error) throw r;
    return new Response(r.status === 204 ? null : JSON.stringify(r.body ?? {}), {
      status: r.status ?? 200,
    });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const listed = (name = 't3os-demo') => ({
  body: { machines: [{ id: 'm_1', name, state: 'running' }], nextCursor: null },
});
const state = (s: string) => ({ body: { id: 'm_1', name: 't3os-demo', state: s } });
const done = (o: Record<string, unknown> = {}) => ({
  body: { exitCode: 0, stdout: 'hi\n', stderr: '', timedOut: false, truncated: false, ...o },
});
const mk = (replies: Reply[], cfg: Partial<InstaboxConfig> = { machine: 't3os-demo' }) => {
  const { f, calls } = fake(replies);
  const c = instaboxComputer(
    { kind: 'instabox', name: 'cloud', ...cfg },
    { getKey: async () => KEY, fetch: f, sleep: async () => undefined },
  );
  return { c, calls };
};
const opts = { timeoutMs: 60_000 };

describe('instaboxComputer', () => {
  it('runs on the named machine, and a paused one is woken by the command itself', async () => {
    const { c, calls } = mk([listed(), state('suspended'), done()]);
    expect(await c.run('echo hi', opts)).toEqual({ exitCode: 0, stdout: 'hi\n', stderr: '' });
    expect(calls.map((x) => `${x.method} ${x.path}`)).toEqual([
      'GET /machines?limit=100',
      'GET /machines/m_1',
      'POST /machines/m_1/exec',
    ]);
    expect(calls[2]?.body).toEqual({ cmd: 'echo hi', timeoutSeconds: 60 });
  });

  it('starts a stopped machine first', async () => {
    const { c, calls } = mk([
      listed(),
      state('stopped'),
      {},
      state('starting'),
      state('running'),
      done(),
    ]);
    await c.run('true', opts);
    expect(calls[2]?.path).toBe('/machines/m_1/start');
    expect(calls[2]?.headers['idempotency-key']).toBeTruthy();
  });

  it('never makes a machine in place of one the person named', async () => {
    const { c, calls } = mk([{ body: { machines: [], nextCursor: null } }]);
    await expect(c.run('true', opts)).rejects.toThrow('no InstaBox machine named t3os-demo');
    expect(calls).toHaveLength(1);
  });

  it('makes its own machine when none was named', async () => {
    const { c, calls } = mk(
      [
        { body: { machines: [] } },
        { status: 202, body: { machineId: 'm_1' } },
        state('running'),
        done(),
      ],
      {},
    );
    await c.run('true', opts);
    expect(calls[1]?.body).toEqual({ name: 'remy-cloud', templateId: 'agent-browser' });
  });

  it('does not resend a command it cannot confirm', async () => {
    const { c, calls } = mk([listed(), state('running'), new Error('reset')]);
    const r = await c.run('make deploy', opts);
    expect(r.exitCode).toBe(255);
    expect(r.stderr).toContain('may still be running');
    expect(calls).toHaveLength(3);
  });

  it('keeps the key out of errors and output', async () => {
    const refused = mk([{ status: 403, body: { error: { code: 'x', message: `bad ${KEY}` } } }]);
    const error = await refused.c.run('true', opts).catch((e: Error) => e);
    expect(error).toBeInstanceOf(ComputerSetupError);
    expect((error as Error).message).not.toContain(KEY);
    const echoed = mk([listed(), state('running'), done({ stdout: KEY })]);
    expect((await echoed.c.run('env', opts)).stdout).toBe('[key]');
  });

  it('asks for a key in plain words when there is none', async () => {
    const c = instaboxComputer(
      { kind: 'instabox', name: 'cloud' },
      { getKey: async () => undefined },
    );
    await expect(c.run('true', opts)).rejects.toThrow(INSTABOX_NO_KEY);
  });

  it('opens a private port with a new token each time', async () => {
    const { c, calls } = mk([
      listed(),
      state('running'),
      {
        status: 201,
        body: { url: 'https://9223-1.example', tokenUrl: 'https://9223-1.example/?_token=ibp_t' },
      },
      { status: 204 },
    ]);
    expect(await c.ports?.open(9223)).toEqual({
      url: 'https://9223-1.example',
      headers: { authorization: 'Bearer ibp_t' },
      secrets: ['ibp_t'],
    });
    expect(calls[2]?.body).toMatchObject({ port: 9223, access: 'private', rotateToken: true });
    await c.ports?.close(9223);
    expect(calls[3]?.method).toBe('DELETE');
  });
});

describe('a Boat port', () => {
  it('is private and reaches a server that listens only inside the machine', async () => {
    const { f, calls } = fake([
      { body: { sandboxes: [{ id: 'bx_1', state: 'idle' }] } },
      { body: { sandbox: { id: 'bx_1', state: 'idle' } } },
      { body: { url: 'https://swift-9223.on.boat.dev?_token=tok123' } },
    ]);
    const c = boatComputer(
      { kind: 'boat', name: 'cloud' },
      { getKey: async () => 'boat_k', fetch: f },
    );
    expect(c.ports?.listenOn).toBe('127.0.0.1');
    expect(await c.ports?.open(9223)).toEqual({
      url: 'https://swift-9223.on.boat.dev',
      headers: { cookie: '_port_auth=tok123' },
      secrets: ['tok123'],
    });
    expect(calls[2]?.body).toMatchObject({ port: 9223, localhost: true });
    expect(calls[2]?.body).not.toHaveProperty('public');
  });
});
