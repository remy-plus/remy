// `remy serve` routes for schedules and webhooks: what the web app's Schedules screens call.
//
//   GET    /api/schedules                list, with next run times, an upcoming timeline and hooks
//   POST   /api/schedules                {prompt, when}  add one (same parser and limits as the CLI)
//   POST   /api/schedules/:id/enabled    {enabled}       pause or resume
//   POST   /api/schedules/:id/run        start its task now -> { taskId }
//   DELETE /api/schedules/:id            remove only that schedule
//   GET    /api/webhooks                 hooks by name and address; never a token or a token hash
//   POST   /api/webhooks                 {name, prompt}  add one (HookStore.add checks it, as the CLI does) -> 201
//   DELETE /api/webhooks/:name           remove it -> 204
//   POST   /api/webhooks/:name/enabled   {enabled}
//   POST   /api/webhooks/:name/test      {data?}  run it once, under the listener's own rules
//   POST   /api/webhooks/:name/token     -> {token}  a token that opens only this hook (shown once)
//   DELETE /api/webhooks/:name/token     back to the shared token
//   POST   /api/webhooks/token/rotate    -> {token}  a new shared token (the old one stops)
//   GET|POST|DELETE /api/webhooks/listener   the listener in this process: shown, started, stopped
//
// A schedule grants nothing: each run is an ordinary background task with ordinary approvals.
// Webhooks have one switch for all hooks (the CLI's `remy webhook enable`), so the per-hook switch
// in the screen sets that one switch, and the note on the list says so.
import { z } from 'zod';
import { dayClock } from './clock.ts';
import { type Currency, formatMoney } from './currency.ts';
import type { Schedule } from './schedule.ts';
import type { ScheduleStore } from './schedule-store.ts';
import {
  guard,
  HttpFail,
  idOf,
  jsonBody,
  type Mount,
  methodNotAllowed,
  ok,
} from './serve-mount.ts';
import { LOOPBACK } from './webhook-bind.ts';
import { BODY_MAX_BYTES, webhookPrompt } from './webhook-payload.ts';
import { type Listening, listenWebhook } from './webhook-server.ts';
import type { Hook, HookStore } from './webhook-store.ts';
import { newToken, sha256Hex } from './webhook-token.ts';

export const SCHEDULE_PROMPT_MAX = 2000;
const WHEN_MAX = 200;
const SCHEDULES_MAX = 100;
const TIMELINE_MAX = 5;

export interface SchedulesMountDeps {
  schedules: ScheduleStore;
  hooks: HookStore;
  /** The port `remy webhook start` listens on, for the address shown. */
  webhookPort: number;
  trust(): 'ask' | 'steady' | 'away';
  /** The most one task may cost before it stops and asks. */
  maxCostUsd(): number;
  /** What amounts are shown in; everything stored stays in US dollars. */
  currency(): Currency;
  /** Makes a new shared webhook token and returns it; the old one stops working at once. */
  rotateToken(): string;
  /** The shared webhook token, made on first use. */
  sharedToken(): string;
  /** Whether a task is still going or waiting for the user. */
  isActive(id: string): Promise<boolean>;
  /** One line for the serve terminal (the listener's calls). */
  log(line: string): void;
  now?: () => Date;
}

const createBody = z
  .object({
    prompt: z.string().trim().min(1).max(SCHEDULE_PROMPT_MAX),
    when: z.string().trim().min(1).max(WHEN_MAX),
  })
  .strict();
const hookBody = z.object({ name: z.string().trim().min(1).max(100), prompt: z.string() }).strict();
const enabledBody = z.object({ enabled: z.boolean() }).strict();
/** A test call's payload; the listener would take it as the raw body. */
const testBody = z.object({ data: z.string().max(BODY_MAX_BYTES).optional() }).strict();

const clip = (t: string, max: number) => {
  const line = t.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** A clipped prompt quoted in a sentence: a prompt that already ends with . ! ? or … gets no full stop. */
const sentence = (t: string, max: number) => {
  const line = clip(t, max);
  return !line || /[.!?…]$/.test(line) ? line : `${line}.`;
};

export function createSchedulesMount(deps: SchedulesMountDeps): Mount {
  const { schedules, hooks } = deps;
  const now = deps.now ?? (() => new Date());
  /** The webhook listener this process started, if any (remy daemon may hold the port instead). */
  let listener: Listening | undefined;
  const listenerView = () => ({
    listening: Boolean(listener),
    host: LOOPBACK,
    port: listener?.port ?? deps.webhookPort,
  });

  const item = (s: Schedule) => {
    const watching = /^when .+ changes$/i.test(s.when.trim());
    const last = s.lastRun ? `last ran ${dayClock(s.lastRun)}` : 'not run yet';
    return {
      id: s.id,
      title: clip(s.prompt, 60),
      detail:
        s.prompt.length > 60
          ? clip(s.prompt, 160)
          : 'Runs as a background task. Anything that changes something still asks you.',
      when: s.when,
      next: s.paused
        ? `paused · ${last}`
        : `${watching ? 'checks every 5 minutes' : `next ${dayClock(s.nextRun)}`} · ${last}`,
      enabled: s.paused !== true,
    };
  };

  const hookItem = (h: Hook) => ({
    id: h.name,
    name: h.name,
    url: `POST http://127.0.0.1:${deps.webhookPort}/hook/${h.name}`,
    detail: `Runs "${sentence(h.prompt, 80)}" Payloads are treated as untrusted, and the run is marked as having read untrusted content. ${h.tokenHash ? 'It has its own token.' : 'It uses the shared token.'}`,
    enabled: hooks.enabled(),
    ownToken: h.tokenHash !== undefined,
  });
  const webhooks = () => hooks.list().map(hookItem);
  const webhooksNote = () =>
    hooks.enabled()
      ? 'Webhooks are on, for every hook together.'
      : 'Webhooks are off, for every hook together.';

  function list() {
    const all = schedules.list();
    const t = now().getTime();
    const upcoming = all
      .filter((s) => !s.paused)
      .sort((a, b) => (a.nextRun < b.nextRun ? -1 : a.nextRun > b.nextRun ? 1 : 0))
      .slice(0, TIMELINE_MAX)
      .map((s) => ({
        at: dayClock(s.nextRun),
        title: clip(s.prompt, 60),
        soon: new Date(s.nextRun).getTime() - t < 3_600_000,
      }));
    const recent = all.filter((s) => s.lastRun && t - new Date(s.lastRun).getTime() < 86_400_000);
    return {
      schedules: all.map(item),
      timeline: upcoming,
      webhooks: webhooks(),
      webhooksNote: webhooksNote(),
      listener: listenerView(),
      away: recent.length
        ? `${recent.length} scheduled ${recent.length === 1 ? 'run' : 'runs'} started in the last day.`
        : 'No scheduled runs started in the last day.',
      runsOn: ['this machine'],
      // When a schedule fires is read on this machine's clock, so this is the zone to show.
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      policy: {
        trust: deps.trust(),
        stopAbove: formatMoney(deps.maxCostUsd(), deps.currency()),
      },
    };
  }

  const need = (id: string) => {
    const s = schedules.list().find((x) => x.id === id);
    if (!s) throw new HttpFail(404, 'There is no such schedule.');
    return s;
  };

  return guard(async ({ req, method, parts, startTask, startWebhookTask }) => {
    const [head, id, action] = parts;
    if (head === 'webhooks') {
      if (parts.length === 1) {
        if (method === 'GET') return ok({ webhooks: webhooks(), note: webhooksNote() });
        if (method !== 'POST') return methodNotAllowed('GET', 'POST');
        const b = await jsonBody(req, hookBody);
        try {
          return ok(hookItem(hooks.add(b.name, b.prompt, now())), 201);
        } catch (e) {
          // The store's own sentence says what is wrong; a clash is the only 409.
          const text = e instanceof Error ? e.message : 'That webhook was not saved.';
          throw new HttpFail(text.startsWith('There is already') ? 409 : 400, text);
        }
      }
      // The listener in this process: started, stopped and shown here (the daemon may hold the
      // port instead, in which case starting one here is honestly refused as in use).
      if (parts.length === 2 && id === 'listener') {
        if (method === 'GET') return ok(listenerView());
        if (method === 'DELETE') {
          const was = listener;
          listener = undefined;
          await was?.close();
          return ok({ listening: false });
        }
        if (method !== 'POST') return methodNotAllowed('GET', 'POST', 'DELETE');
        await jsonBody(req, z.object({}).strict(), true);
        if (listener) return ok(listenerView());
        if (!hooks.enabled() || !hooks.list().length)
          throw new HttpFail(400, 'Add a webhook and turn webhooks on first.');
        try {
          listener = await listenWebhook(
            {
              hook: (name) => hooks.get(name),
              sharedToken: () => deps.sharedToken(),
              start: async (hook, payload) => {
                const { prompt, data } = webhookPrompt(hook, payload);
                const { taskId } = await startWebhookTask(prompt, data);
                return taskId;
              },
              isActive: (taskId) => deps.isActive(taskId),
              log: (line) => deps.log(line),
            },
            { host: LOOPBACK, port: deps.webhookPort },
          );
        } catch (e) {
          const inUse = (e as NodeJS.ErrnoException).code === 'EADDRINUSE';
          if (!inUse)
            deps.log(
              `webhook listener did not start: ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`,
            );
          throw new HttpFail(
            inUse ? 409 : 502,
            inUse
              ? `Port ${deps.webhookPort} is already in use. The daemon or another remy webhook start may be listening there.`
              : 'The webhook listener did not start. Try again, or run remy webhook start in the terminal.',
          );
        }
        // It must never keep the process alive on its own: remy serve does that.
        listener.server.unref();
        return ok(listenerView(), 201);
      }
      if (parts.length === 2) {
        if (method !== 'DELETE') return methodNotAllowed('DELETE');
        if (!hooks.remove(idOf(id))) throw new HttpFail(404, 'There is no such webhook.');
        return { status: 204 };
      }
      if (parts.length === 3 && action === 'enabled') {
        if (method !== 'POST') return methodNotAllowed('POST');
        const name = idOf(id);
        const b = await jsonBody(req, enabledBody);
        if (!hooks.get(name)) throw new HttpFail(404, 'There is no such webhook.');
        hooks.setEnabled(b.enabled);
        return ok();
      }
      // A hook's own token: made here, shown once, and only its hash is saved.
      if (parts.length === 3 && action === 'token') {
        if (method !== 'POST' && method !== 'DELETE') return methodNotAllowed('POST', 'DELETE');
        const name = idOf(id);
        if (!hooks.get(name)) throw new HttpFail(404, 'There is no such webhook.');
        if (method === 'DELETE') {
          hooks.setTokenHash(name, undefined);
          return ok();
        }
        const token = newToken();
        hooks.setTokenHash(name, sha256Hex(token));
        return ok({ token });
      }
      // The shared token, replaced. The new one is in this answer only; nothing keeps it in clear.
      if (parts.length === 3 && id === 'token' && action === 'rotate') {
        if (method !== 'POST') return methodNotAllowed('POST');
        await jsonBody(req, z.object({}).strict(), true);
        return ok({ token: deps.rotateToken() });
      }
      // Calls the hook as an outside sender would, but with you here to watch it.
      if (parts.length === 3 && action === 'test') {
        if (method !== 'POST') return methodNotAllowed('POST');
        const b = await jsonBody(req, testBody, true);
        const hook = hooks.get(idOf(id));
        if (!hook) throw new HttpFail(404, 'There is no such webhook.');
        const { prompt, data } = webhookPrompt(hook, (b.data ?? '').slice(0, BODY_MAX_BYTES));
        return ok(await startWebhookTask(prompt, data), 201);
      }
      return undefined;
    }
    if (head !== 'schedules' || parts.length > 3) return undefined;
    if (parts.length === 1) {
      if (method === 'GET') return ok(list());
      if (method !== 'POST') return methodNotAllowed('GET', 'POST');
      const b = await jsonBody(req, createBody);
      if (schedules.list().length >= SCHEDULES_MAX)
        throw new HttpFail(400, `Remy keeps at most ${SCHEDULES_MAX} schedules. Remove one first.`);
      try {
        const s = schedules.add(b.when, b.prompt, now());
        return ok({ id: s.id, next: dayClock(s.nextRun) }, 201);
      } catch (e) {
        // The parser's own message says how to write the time; it holds nothing private.
        throw new HttpFail(400, e instanceof Error ? e.message : 'That time was not understood.');
      }
    }
    const sid = idOf(id);
    if (parts.length === 2) {
      if (method !== 'DELETE') return methodNotAllowed('DELETE');
      if (!schedules.remove(sid)) throw new HttpFail(404, 'There is no such schedule.');
      return ok();
    }
    if (action === 'enabled') {
      if (method !== 'POST') return methodNotAllowed('POST');
      const b = await jsonBody(req, enabledBody);
      if (!schedules.setPaused(sid, !b.enabled))
        throw new HttpFail(404, 'There is no such schedule.');
      return ok();
    }
    if (action === 'run') {
      if (method !== 'POST') return methodNotAllowed('POST');
      await jsonBody(req, z.object({}).strict(), true);
      const s = need(sid);
      const started = await startTask(s.prompt);
      // Only the record of the run changes; the next scheduled time stays as it was.
      schedules.update({ ...s, lastRun: now().toISOString(), lastTask: started.taskId });
      return ok(started, 201);
    }
    return undefined;
  });
}
