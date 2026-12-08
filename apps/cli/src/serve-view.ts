// What `remy serve` sends out. Everything goes through `redactDeep` first, and tool output is only
// ever a JSON string: the server never returns HTML, and the pages that read it must not treat a
// string as markup either.
import type { CallState, TaskState, TaskSummary } from '@remy/core';
import { explainModelError } from './provider-error.ts';

export type Redact = (text: string) => string;

/** Applies `redact` to every string in a JSON-like value, keys included. */
export function redactDeep<T>(value: T, redact: Redact): T {
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return redact(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object')
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [redact(k), walk(x)]));
    return v;
  };
  return walk(value) as T;
}

const RESULT_CHARS = 4000;
const ARGS_CHARS = 4000;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

function callView(c: CallState) {
  const args = JSON.stringify(c.args ?? null);
  return {
    callId: c.callId,
    tool: c.tool,
    step: c.step,
    argsHash: c.argsHash,
    ...(c.at && { at: c.at }),
    ...(args.length <= ARGS_CHARS ? { args: c.args } : { argsOmitted: true }),
    ...(c.risk && { risk: c.risk }),
    ...(c.decision && { decision: c.decision }),
    ...(c.approval && { approval: c.approval }),
    attempts: c.attempts,
    inFlight: c.inFlight,
    ...(c.lastError && { lastError: clip(c.lastError, 500) }),
    ...(c.result &&
      (c.result.ok
        ? {
            result: {
              ok: true,
              trust: c.result.trust,
              content: clip(c.result.content, RESULT_CHARS),
              truncated: c.result.content.length > RESULT_CHARS,
            },
          }
        : { result: { ok: false, error: clip(c.result.error, 500) } })),
  };
}

/** A failed task's reason in plain words when it is a model failure; the raw text stays in the log. */
const plainReason = (reason: string | undefined) =>
  reason === undefined ? undefined : (explainModelError(reason, 'web') ?? reason);

/** The outcome of a run, with a failed reason in plain words. */
function plainOutcome(outcome: unknown): unknown {
  const o = outcome as { status?: unknown; reason?: unknown } | null;
  if (o?.status === 'failed' && typeof o.reason === 'string')
    return { ...o, reason: plainReason(o.reason) };
  return outcome;
}

/** The folded state as a safe JSON view: no pasted text, no conversation context, no secrets. */
/** What a risk means for the person deciding, in one line. */
const RISK_EFFECT: Record<string, string> = {
  read: 'Nothing: it only reads.',
  write: 'Changes a file or an app.',
  send_as_user: 'Sends as you, and cannot be taken back.',
  spend_money: 'Spends money.',
  irreversible: 'Cannot be undone.',
};

/** The words over an approval, by the kind of tool it is. */
const DETAIL_TITLES: [RegExp, string][] = [
  [/file|write|edit/i, 'Change a file'],
  [/email|mail|message|send/i, 'Send something as you'],
  [/browser|fetch|url|open/i, 'Open a page'],
  [/computer|ssh|shell|terminal|command/i, 'Run a command'],
];

/**
 * The structured card for a pending approval, from the call it waits on: what it touches
 * (file, address, person), the text it would write or send, and what its risk means. Only what is
 * really in the call; a tool with nothing to show gets no detail, and the dialog shows the preview.
 */
function approvalDetail(c: CallState) {
  const a = (c.args && typeof c.args === 'object' ? c.args : {}) as Record<string, unknown>;
  const text = (...keys: string[]) => {
    for (const k of keys) {
      const v = a[k];
      if (typeof v === 'string' && v.trim()) return v;
    }
    return undefined;
  };
  const headers: { k: string; v: string }[] = [];
  const path = text('path', 'file', 'filePath', 'filename');
  if (path) headers.push({ k: 'File', v: clip(path, 200) });
  const url = text('url', 'href', 'link');
  if (url) headers.push({ k: 'Address', v: clip(url, 200) });
  const to = text('to', 'recipient', 'email');
  if (to) headers.push({ k: 'To', v: clip(to, 200) });
  const subject = text('subject');
  if (subject) headers.push({ k: 'Subject', v: clip(subject, 200) });
  const big = text(
    'command',
    'content',
    'body',
    'text',
    'message',
    'draft',
    'new_string',
    'answer',
  );
  const body = big
    ?.split('\n')
    .slice(0, 20)
    .map((l) => clip(l, 200));
  if (!headers.length && !body) return undefined;
  return {
    title: DETAIL_TITLES.find(([re]) => re.test(c.tool))?.[1] ?? `Use ${c.tool}`,
    ...(headers.length && { headers }),
    ...(body && { body }),
    ...(c.risk && {
      effects: [{ label: 'What it does', value: RISK_EFFECT[c.risk] ?? c.risk }],
    }),
  };
}

/**
 * The plan the model last showed with update_plan: the step texts, and where it is.
 * Nothing is invented: without an update_plan call there is no plan.
 */
function planOf(s: TaskState) {
  const last = Object.values(s.calls)
    .filter((c) => c.tool === 'update_plan')
    .sort((a, b) => a.step - b.step)
    .at(-1);
  const steps = (last?.args as { steps?: { text?: unknown; status?: unknown }[] } | undefined)
    ?.steps;
  if (!Array.isArray(steps) || steps.length === 0) return undefined;
  const texts = steps.map((x, i) =>
    typeof x.text === 'string' && x.text ? x.text : `Step ${i + 1}`,
  );
  const doing = steps.findIndex((x) => x.status === 'doing');
  const done = steps.filter((x) => x.status === 'done' || x.status === 'skipped').length;
  return { steps: texts, current: doing >= 0 ? doing : Math.min(done, texts.length - 1) };
}

/** Helpers this task started, from its own delegate calls: the parent cannot see inside them. */
function helpersOf(s: TaskState) {
  return Object.values(s.calls)
    .filter((c) => c.tool === 'delegate')
    .sort((a, b) => a.step - b.step)
    .map((c, i) => {
      const args = c.args as { role?: unknown; task?: unknown } | undefined;
      const r = c.result;
      const note = r
        ? clip((r.ok ? r.content : r.error).trim() || 'It could not finish.', 200)
        : typeof args?.task === 'string'
          ? clip(args.task, 200)
          : '';
      return {
        name: typeof args?.role === 'string' && args.role ? args.role : `Helper ${i + 1}`,
        status: r ? (r.ok ? 'done' : 'stopped') : c.inFlight ? 'working' : 'waiting',
        note,
        progress: r ? 1 : c.inFlight ? 0.5 : 0,
      };
    });
}

export function taskView(
  s: TaskState,
  redact: Redact,
  extra: { running: boolean; outcome?: unknown },
) {
  const plan = planOf(s);
  const helpers = helpersOf(s);
  const pending = s.pendingApproval;
  const pendingCall = pending ? s.calls[pending.callId] : undefined;
  const pendingDetail = pendingCall ? approvalDetail(pendingCall) : undefined;
  const view = {
    taskId: s.taskId,
    prompt: s.prompt,
    status: s.status,
    seq: s.seq,
    step: s.step,
    createdAt: new Date(s.createdAt).toISOString(),
    costUsd: s.costUsd,
    usage: s.usage,
    tainted: s.tainted,
    config: {
      model: s.config.model,
      trust: s.config.permissions.trust ?? 'ask',
      autoApprove: s.config.permissions.autoApprove,
      budget: s.config.budget,
    },
    ...(pending && {
      pendingApproval: { ...pending, ...(pendingDetail && { detail: pendingDetail }) },
    }),
    ...(s.pendingQuestion && { pendingQuestion: s.pendingQuestion }),
    ...(s.pause && { pause: s.pause }),
    ...(s.held && { held: s.held }),
    ...(s.final && { final: { ...s.final, reason: plainReason(s.final.reason) } }),
    ...(s.acknowledged && { acknowledged: true }),
    ...(plan && { plan }),
    ...(helpers.length && { helpers }),
    calls: Object.values(s.calls).map(callView),
    running: extra.running,
    ...(extra.outcome !== undefined && { outcome: plainOutcome(extra.outcome) }),
  };
  return redactDeep(view, redact);
}

export function listItem(t: TaskSummary, costUsd: number, redact: Redact) {
  return redactDeep(
    {
      id: t.taskId,
      prompt: t.prompt.slice(0, 120),
      status: t.status,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      costUsd,
    },
    redact,
  );
}
