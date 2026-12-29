// An InstaBox cloud machine (instabox.sh) as Remy's own computer, on the person's own key.
// Remy never holds an InstaBox account and never deletes a machine.
// API facts come from the public docs (https://instabox.sh/docs/api.md); see docs/computers.md.
import { randomUUID } from 'node:crypto';
import { type Computer, ComputerSetupError } from './computer.ts';

export interface InstaboxConfig {
  kind: 'instabox';
  name: string;
  /** An existing machine, by name or id. Without it Remy finds or makes `remy-<name>`. */
  machine?: string;
  /** Also open web pages in a browser on this machine. */
  browser?: boolean;
}

export interface InstaboxDeps {
  /** Read the person's key when it is needed. Never called at construction. */
  getKey: () => Promise<string | undefined>;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  baseUrl?: string;
}

const BASE = 'https://api.instabox.sh/v1';
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const READY_WAIT_MS = 180_000;
/** Stopped, or paused for being idle. Both need starting: a command alone does not wake one. */
const ASLEEP = new Set(['stopped', 'suspended']);
const CHANGING = new Set(['creating', 'starting', 'stopping', 'suspending', 'resuming']);

export const INSTABOX_NO_KEY =
  'InstaBox needs your own API key. Create one in the InstaBox dashboard under API keys, then run remy search key instabox, or set INSTABOX_API_KEY.';

interface Machine {
  id: string;
  name: string;
  state: string;
}

class InstaboxHttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function instaboxComputer(cfg: InstaboxConfig, deps: InstaboxDeps): Computer {
  if (!NAME_RE.test(cfg.name)) throw new Error(`Invalid name: ${cfg.name}`);
  if (cfg.machine !== undefined && !NAME_RE.test(cfg.machine))
    throw new Error(`Invalid machine: ${cfg.machine}`);
  const doFetch = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const base = deps.baseUrl ?? BASE;
  const wanted = cfg.machine ?? `remy-${cfg.name}`;
  let machineId: string | undefined;
  let key: string | undefined;

  const redact = (s: string) => (key ? s.split(key).join('[key]') : s);

  const api = async (
    method: string,
    path: string,
    opts: {
      body?: unknown;
      headers?: Record<string, string>;
      signal?: AbortSignal | undefined;
      ms?: number;
    } = {},
  ): Promise<Record<string, unknown>> => {
    if (!key) {
      key = (await deps.getKey())?.trim();
      if (!key) throw new ComputerSetupError(INSTABOX_NO_KEY);
    }
    const timeout = AbortSignal.timeout(opts.ms ?? 30_000);
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${key}`,
          accept: 'application/json',
          ...(opts.body !== undefined && { 'content-type': 'application/json' }),
          ...opts.headers,
        },
        ...(opts.body !== undefined && { body: JSON.stringify(opts.body) }),
        signal: opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout,
      });
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      throw new InstaboxHttpError(0, 'network', 'Could not reach InstaBox. Check your connection.');
    }
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok) return data;
    const error = (data.error ?? {}) as { code?: unknown; message?: unknown };
    const code = String(error.code ?? '');
    const said = redact(String(error.message ?? ''))
      .slice(0, 200)
      .replace(/\.$/, '');
    const detail = said ? `: ${said}` : '';
    const plain: Record<number, string> = {
      401: 'InstaBox refused the key. Check it with remy search key instabox.',
      402: `Your InstaBox account needs billing${detail}.`,
      403: `InstaBox does not allow that${detail}.`,
      404: 'InstaBox could not find the machine.',
      429: `InstaBox is at a limit${detail}.`,
    };
    throw new InstaboxHttpError(
      res.status,
      code,
      plain[res.status] ??
        (res.status >= 500
          ? `InstaBox had a server problem (HTTP ${res.status}).`
          : `InstaBox refused the request (HTTP ${res.status}${code ? `, ${code}` : ''})${detail}.`),
    );
  };

  /** Turns an API refusal into the "nothing ran" error the computer tool understands. */
  const setup = async <T>(f: () => Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (e) {
      if (e instanceof InstaboxHttpError) throw new ComputerSetupError(e.message);
      throw e;
    }
  };

  const find = async (signal?: AbortSignal): Promise<Machine | undefined> => {
    let cursor: string | undefined;
    do {
      const page = await api(
        'GET',
        `/machines?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        { signal },
      );
      const list = Array.isArray(page.machines) ? (page.machines as Machine[]) : [];
      const hit =
        list.find((m) => m.id === wanted && m.state !== 'deleted') ??
        list.find((m) => m.name === wanted && m.state !== 'deleted');
      if (hit) return hit;
      cursor = typeof page.nextCursor === 'string' ? page.nextCursor : undefined;
    } while (cursor);
    return undefined;
  };

  const create = async (signal?: AbortSignal): Promise<string> => {
    const made = await api('POST', '/machines', {
      body: { name: wanted, templateId: 'agent-browser' },
      headers: { 'idempotency-key': randomUUID() },
      signal,
      ms: 60_000,
    });
    if (typeof made.machineId !== 'string')
      throw new ComputerSetupError('InstaBox answered in a shape Remy does not know.');
    return made.machineId;
  };

  const ensure = async (signal?: AbortSignal): Promise<string> => {
    if (!machineId) {
      const hit = await find(signal);
      if (hit) machineId = hit.id;
      else if (cfg.machine !== undefined)
        throw new ComputerSetupError(`There is no InstaBox machine named ${cfg.machine}.`);
      else machineId = await create(signal);
    }
    const path = `/machines/${encodeURIComponent(machineId)}`;
    const until = Date.now() + READY_WAIT_MS;
    let started = false;
    for (;;) {
      const { state } = (await api('GET', path, { signal })) as { state?: unknown };
      const now = String(state);
      if (now === 'running') return machineId;
      if (ASLEEP.has(now) && !started) {
        started = true;
        await api('POST', `${path}/start`, {
          headers: { 'idempotency-key': randomUUID() },
          signal,
        });
      } else if (!ASLEEP.has(now) && !CHANGING.has(now)) {
        throw new ComputerSetupError(
          `The InstaBox machine is in state "${now}" and cannot run commands.`,
        );
      }
      if (Date.now() > until)
        throw new ComputerSetupError('The InstaBox machine did not become ready in time.');
      await sleep(2_000);
    }
  };

  return {
    name: cfg.name,
    where: `InstaBox cloud machine ${wanted}`,
    async run(command, opts) {
      const id = await setup(() => ensure(opts.signal));
      const send = () =>
        api('POST', `/machines/${encodeURIComponent(id)}/exec`, {
          body: {
            cmd: command,
            timeoutSeconds: Math.min(600, Math.max(1, Math.ceil(opts.timeoutMs / 1000))),
          },
          signal: opts.signal,
          ms: opts.timeoutMs + 60_000,
        });
      let d: Record<string, unknown>;
      try {
        try {
          d = await send();
        } catch (e) {
          // This refusal means the command never began: wake the machine and send it once more.
          if (!(e instanceof InstaboxHttpError && e.code === 'machine_not_running')) throw e;
          await ensure(opts.signal);
          d = await send();
        }
      } catch (e) {
        if (e instanceof InstaboxHttpError && (e.status === 0 || e.status >= 500)) {
          return {
            exitCode: 255,
            stdout: '',
            stderr:
              'InstaBox could not confirm the command finished. It may still be running on the machine; check before running it again.',
          };
        }
        if (e instanceof InstaboxHttpError) throw new ComputerSetupError(e.message);
        throw e;
      }
      const cut = d.truncated ? '\n[InstaBox cut the output at its limit]' : '';
      return {
        exitCode: typeof d.exitCode === 'number' ? d.exitCode : d.timedOut ? 124 : 255,
        stdout: redact(String(d.stdout ?? '')) + cut,
        stderr: redact(String(d.stderr ?? '')) + (d.oomKilled ? '\n[ran out of memory]' : ''),
        ...(d.timedOut === true && { timedOut: true }),
      };
    },
    ports: {
      // InstaBox does not say it can reach a server that listens only on loopback.
      listenOn: '0.0.0.0',
      async open(port, signal) {
        const id = await setup(() => ensure(signal));
        const made = await setup(() =>
          api('POST', `/machines/${encodeURIComponent(id)}/ports`, {
            // A new token each time, so an old link stops working.
            body: { port, access: 'private', rotateToken: true, name: 'remy-browser' },
            signal,
          }),
        );
        const link = typeof made.tokenUrl === 'string' ? new URL(made.tokenUrl) : undefined;
        const token =
          typeof made.token === 'string' ? made.token : link?.searchParams.get('_token');
        if (typeof made.url !== 'string' || !token)
          throw new ComputerSetupError('InstaBox did not give a private address for the port.');
        return {
          url: made.url,
          headers: { authorization: `Bearer ${token}` },
          secrets: [token],
        };
      },
      async close(port) {
        if (!machineId) return;
        await api('DELETE', `/machines/${encodeURIComponent(machineId)}/ports/${port}`);
      },
      viewerUrl: 'https://dashboard.instabox.sh',
    },
  };
}
