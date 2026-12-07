// The runner: advance() loops nextAction(state) → act → commit events until the task pauses
// or finishes. PLAN.md "The runner" and "Persistence, recovery, retries, duplicate protection".
import { randomUUID } from 'node:crypto';
import { argsHash, idempotencyKey } from './hash.ts';
import {
  DELEGATE,
  HELPERS_AT_ONCE,
  helperActs,
  helperBudget,
  helperId,
  helperPermissions,
  helperPrompt,
} from './helpers.ts';
import { buildMessages, fencePasted, SYSTEM_PROMPT, toolResultBudgetChars } from './messages.ts';
import {
  type Action,
  heldSummary,
  MAX_MODEL_ATTEMPTS,
  MAX_RATE_LIMIT_WAIT_MS,
  MAX_RATE_LIMITED_ATTEMPTS,
  MAX_TIMEOUT_ATTEMPTS,
  MAX_TOOL_ATTEMPTS,
  nextAction,
  temperatureFor,
} from './next.ts';
import {
  CLAIM_GATE_ERROR,
  CLAIM_GATE_MESSAGE,
  openPlanSteps,
  planGateMessage,
  planGateTextMessage,
  progressLine,
} from './plan.ts';
import { authorize, callRisk, decide, reconcileTool, runTool } from './policy.ts';
import type { ToolRegistry } from './registry.ts';
import type { HelperRole } from './roles.ts';
import {
  createFindTools,
  FIND_TOOLS_HINT,
  needsSelection,
  selectToolNames,
  stickyToolNames,
} from './select.ts';
import { type CallState, canPark, fold, reduce, type TaskState, waitingCards } from './state.ts';
import {
  type ApprovalRequest,
  type Clock,
  ConcurrencyError,
  type Event,
  type EventStore,
  FIND_TOOLS,
  type HelperAction,
  type HelperRequest,
  type HelperResult,
  type IdGen,
  type Lease,
  type ModelClient,
  ModelError,
  type RunOutcome,
  type Runtime,
  type StoredEvent,
  type TaskConfig,
  type Tool,
  type ToolContext,
  type ToolResult,
  usageCostUsd,
} from './types.ts';

export interface RuntimeDeps {
  store: EventStore;
  model: ModelClient;
  tools: ToolRegistry;
  /** Capabilities for a task's tools: workspace fs, guarded network, secrets. */
  capabilities: (config: TaskConfig) => Pick<ToolContext, 'fs' | 'net' | 'secrets'>;
  clock?: Clock;
  ids?: IdGen;
  owner?: string;
  leaseMs?: number;
  redact?: (text: string) => string;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  systemPrompt?: string;
  maxOutputTokens?: number;
  onEvent?: (e: StoredEvent) => void;
  /**
   * Assistant text as it streams in. Deltas are never persisted; the final reply is
   * still stored in `model.responded`. A model call can be retried, so a UI should
   * reset its streaming buffer on every `onModelStart`.
   */
  onText?: (delta: string) => void;
  /** Reasoning summaries, where the provider streams them. Like `onText`, never persisted. */
  onReasoning?: (delta: string) => void;
  /**
   * What a model is writing right now, per task: plain text and the `answer` of a `finish` call,
   * with `start` before every model call (and every retry), when a screen should empty its buffer.
   * Transient like `onText`: nothing here is stored, and the stored events remain the truth.
   */
  onLive?: (taskId: string, e: LiveEvent) => void;
  /** Called before each model call, including retries. */
  onModelStart?: () => void;
  /** Narrows the read tools helpers get, e.g. tools that cannot run side by side. */
  helperTools?: (tool: Tool) => boolean;
  /** Named roles a `delegate` call may use. A name not here is just a label. */
  helperRoles?: HelperRole[];
  /** The host lets helpers whose role says `act` ask to change things (with approval each time). */
  helpersAct?: boolean;
}

/** One piece of a reply as it is written; see `RuntimeDeps.onLive`. */
export type LiveEvent =
  | { kind: 'start' }
  | { kind: 'text'; delta: string }
  | { kind: 'answer'; delta: string };

export class TaskBusyError extends Error {
  override name = 'TaskBusyError';
}

export const backoffMs = (attempt: number, random: () => number) =>
  Math.min(8000, 500 * 2 ** (attempt - 1)) * (0.5 + random() / 2);

/** A rate limit that names no wait: long enough for a provider's window to pass, up to a minute. */
export const rateLimitBackoffMs = (attempt: number, random: () => number) =>
  Math.min(60_000, 5000 * 2 ** (attempt - 1)) * (0.5 + random() / 2);

const RETRY_WORDS = /^\s*(retry|yes|y|again|do it)\b/i;

export interface RemyRuntime extends Runtime {
  state(taskId: string): Promise<TaskState>;
}

export function createRuntime(deps: RuntimeDeps): RemyRuntime {
  const clock = deps.clock ?? { now: Date.now };
  const ids = deps.ids ?? { next: (p: string) => `${p}_${randomUUID().slice(0, 12)}` };
  const owner = deps.owner ?? ids.next('runner');
  const leaseMs = deps.leaseMs ?? 15_000;
  const redact = deps.redact ?? ((t: string) => t);
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = deps.random ?? Math.random;
  const { store, model, tools } = deps;

  const load = async (taskId: string) => fold(await store.read(taskId));

  /** Runs fn holding the task's lease, with a commit() that validates events before appending. */
  async function withLease<T>(
    taskId: string,
    fn: (session: {
      state: () => TaskState;
      commit: (events: Event[]) => Promise<void>;
    }) => Promise<T>,
  ): Promise<T> {
    const lease = await store.acquireLease(taskId, owner, leaseMs);
    if (!lease) throw new TaskBusyError(`task ${taskId} is being run elsewhere`);
    let current: Lease = lease;
    // Heartbeat: keep the lease through long model or tool calls, so leases can be short and a
    // crashed runner's task frees up quickly.
    const beat = setInterval(() => {
      store.renewLease(current).then(
        (ok) => {
          if (ok) current = { ...current, expiresAt: clock.now() + leaseMs };
        },
        () => {},
      );
    }, leaseMs / 3);
    beat.unref?.();
    try {
      let s = await load(taskId);
      const commit = async (events: Event[]) => {
        const at = new Date(clock.now()).toISOString();
        const stored = events.map((event, i) => ({ taskId, seq: s.seq + 1 + i, at, event }));
        let next = s;
        for (const e of stored) next = reduce(next, e); // throws on an invalid transition
        await store.append(taskId, s.seq, events, current);
        s = next;
        for (const e of stored) deps.onEvent?.(e);
        if (clock.now() > current.expiresAt - leaseMs / 2) {
          if (!(await store.renewLease(current))) throw new ConcurrencyError('lost the task lease');
          current = { ...current, expiresAt: clock.now() + leaseMs };
        }
      };
      return await fn({ state: () => s, commit });
    } finally {
      clearInterval(beat);
      await store.releaseLease(current);
    }
  }

  function outcome(s: TaskState): RunOutcome {
    if (s.status === 'waiting_approval' && s.pendingApproval)
      return {
        status: 'waiting_approval',
        request: s.pendingApproval,
        ...(s.held && { summary: s.held.summary }),
      };
    if (s.status === 'waiting_user' && s.pendingQuestion)
      return { status: 'waiting_user', question: s.pendingQuestion.question };
    if (s.status === 'paused' && s.pause)
      return {
        status: 'paused',
        limit: s.pause.limit,
        steps: s.pause.steps,
        costUsd: s.pause.costUsd,
      };
    if (s.final) return { ...s.final };
    throw new Error(`task ${s.taskId} is still running`);
  }

  function toolFor(c: CallState): Tool {
    const t = tools.get(c.tool);
    if (!t) throw new Error(`tool ${c.tool} disappeared from the registry`);
    return t;
  }

  /** The task's allow and deny lists as a test on one tool name. */
  const permitsFor = (s: TaskState) => {
    const { allowTools, denyTools } = s.config.permissions;
    return (n: string) => (!allowTools || allowTools.includes(n)) && !denyTools?.includes(n);
  };

  // Helpers run on their own runtime: same store, model and tools, none of the parent's streams.
  let helperRuntime: RemyRuntime | undefined;
  const helpers = () =>
    (helperRuntime ??= createRuntime({
      ...deps,
      onEvent: undefined,
      onText: undefined,
      onReasoning: undefined,
      onModelStart: undefined,
      onLive: undefined,
    }));

  async function runHelper(
    s: TaskState,
    c: CallState,
    request: HelperRequest,
    index: number,
    count: number,
  ): Promise<HelperResult> {
    const taskId = helperId(idempotencyKey(s.taskId, c.callId), index);
    const role = request.role
      ? deps.helperRoles?.find((r) => r.name === request.role?.toLowerCase())
      : undefined;
    const acts = helperActs(role, deps.helpersAct === true);
    // A helper from before a crash has events already: carry on with it.
    if (!(await store.read(taskId)).length)
      await store.createTask(taskId, redact(helperPrompt(request, role, acts)), {
        ...s.config,
        context: undefined,
        pasted: undefined,
        parent: { taskId: s.taskId, callId: c.callId },
        // A role written in a project folder is text anyone could have put there: it starts tainted.
        startTainted: s.tainted || role?.source === 'project',
        ...(request.role && { helperRole: request.role }),
        permissions: helperPermissions(tools, s.config.permissions, deps.helperTools, role, acts),
        budget: helperBudget(s.config.budget, s, count),
      });
    const done = await helpers().advance(taskId);
    const h = await load(taskId);
    const answer =
      done.status === 'succeeded'
        ? (done.answer ?? '')
        : done.status === 'waiting_user'
          ? `Stopped with a question: ${done.question}`
          : `Stopped without an answer (${done.status}).`;
    const waiting =
      done.status === 'waiting_approval'
        ? {
            ...done.request,
            preview: `Helper${request.role ? ` (${request.role})` : ''} asks: ${done.request.preview}`,
          }
        : undefined;
    const actions: HelperAction[] = [];
    for (const call of Object.values(h.calls)) {
      if (!call.risk || call.risk === 'read' || call.tool === 'finish') continue;
      const outcome = call.result
        ? call.result.ok
          ? 'done'
          : call.result.phase === 'before_effect'
            ? undefined
            : 'unknown'
        : call.attempts > 0
          ? 'unknown'
          : undefined;
      if (!outcome) continue;
      let preview = call.tool;
      try {
        const tool = tools.get(call.tool);
        if (tool) preview = tool.preview(call.args as never);
      } catch {}
      actions.push({ tool: call.tool, preview, argsHash: call.argsHash, outcome });
    }
    return {
      taskId,
      ...(waiting && { waiting }),
      ...(actions.length && { actions }),
      ok: done.status === 'succeeded',
      answer,
      tainted: h.tainted,
      costUsd: h.costUsd,
      steps: h.step,
    };
  }

  /** Parents with a helper waiting for the user's approval, until the host has been told. */
  const helperWaits = new Map<string, ApprovalRequest>();

  /** Helpers run together. One that needs approval holds the parent's call open (see `advance`). */
  async function runHelpers(s: TaskState, c: CallState, requests: HelperRequest[]) {
    const acting = requests.filter((r) =>
      helperActs(
        r.role ? deps.helperRoles?.find((x) => x.name === r.role?.toLowerCase()) : undefined,
        deps.helpersAct === true,
      ),
    ).length;
    if (acting > 1) throw new Error('only one helper that can act may run in one delegate call');
    const results = await Promise.all(
      requests.map((r, i) => runHelper(s, c, r, i, requests.length)),
    );
    const waiting = results.find((r) => r.waiting)?.waiting;
    if (waiting) helperWaits.set(s.taskId, waiting);
    return results;
  }

  /** The helper of this task that is waiting on this approval, if any. */
  async function helperAwaiting(s: TaskState, callId: string): Promise<string | undefined> {
    for (const c of Object.values(s.calls)) {
      if (c.tool !== DELEGATE || c.result) continue;
      for (let i = 0; i < HELPERS_AT_ONCE; i++) {
        const id = helperId(idempotencyKey(s.taskId, c.callId), i);
        const events = await store.read(id);
        if (events.length && fold(events).pendingApproval?.callId === callId) return id;
      }
    }
    return undefined;
  }

  const ctxFor = (s: TaskState, c: CallState, signal: AbortSignal): ToolContext => ({
    ...deps.capabilities(s.config),
    permits: permitsFor(s),
    taskId: s.taskId,
    callId: c.callId,
    idempotencyKey: idempotencyKey(s.taskId, c.callId),
    ...(c.decision?.kind === 'allow' &&
      c.decision.via === 'trust' && { clearedBy: 'trust' as const }),
    signal,
    clock,
    ...(!s.config.parent && {
      delegate: (requests: HelperRequest[]) => runHelpers(s, c, requests),
    }),
  });

  const clean = (r: ToolResult): ToolResult =>
    r.ok ? { ...r, content: redact(r.content) } : { ...r, error: redact(r.error) };

  /** The tool names last offered to each task's model, for `stickyToolNames`. */
  const offered = new Map<string, string[]>();

  async function advance(taskId: string): Promise<RunOutcome> {
    return withLease(taskId, async ({ state, commit }) => {
      const signal = new AbortController().signal;

      const callModel = async (s: TaskState) => {
        const permits = permitsFor(s);
        // With many selectable (MCP) tools, find_tools joins the registry and each step offers a subset.
        if (needsSelection(tools) && !tools.get(FIND_TOOLS)) tools.add(createFindTools(tools));
        const picked = selectToolNames(
          tools,
          s,
          tools
            .list()
            .map((t) => t.name)
            .filter(permits),
        );
        // In memory only: after a restart the first request rebuilds the list once.
        const names = needsSelection(tools)
          ? stickyToolNames(tools, offered.get(s.taskId), picked, permits)
          : picked;
        offered.set(s.taskId, names);
        const t0 = clock.now();
        let res: Awaited<ReturnType<ModelClient['complete']>>;
        // Streamed text goes to the CLI's hook and to live screens of this task.
        const live = deps.onLive;
        const textOut =
          deps.onText || live
            ? (d: string) => {
                deps.onText?.(d);
                live?.(s.taskId, { kind: 'text', delta: d });
              }
            : undefined;
        const answerOut = live
          ? (d: string) => live(s.taskId, { kind: 'answer', delta: d })
          : undefined;
        try {
          deps.onModelStart?.();
          live?.(s.taskId, { kind: 'start' });
          const base = deps.systemPrompt ?? SYSTEM_PROMPT;
          // Only when the model is really offered a subset and has find_tools to widen it.
          const system =
            needsSelection(tools) && names.includes(FIND_TOOLS)
              ? `${base}\n\n${FIND_TOOLS_HINT}`
              : base;
          const specs = tools.specs(names);
          const maxOutputTokens = deps.maxOutputTokens ?? 2048;
          const baseBudget = toolResultBudgetChars({
            caps: model.caps,
            system,
            toolSpecsChars: JSON.stringify(specs).length,
            maxOutputTokens,
          });
          // A request the provider calls too large is retried once with tool results halved.
          let toolBudgetChars = baseBudget;
          for (let shrunk = false; ; shrunk = true) {
            try {
              res = await model.complete(
                {
                  system,
                  messages: buildMessages(s, tools, { toolBudgetChars }),
                  tools: specs,
                  maxOutputTokens,
                  temperature: temperatureFor(s.modelAttempts),
                },
                signal,
                textOut,
                deps.onReasoning,
                answerOut,
              );
              break;
            } catch (e) {
              if (shrunk || !(e instanceof ModelError && e.tooLarge)) {
                if (shrunk && e instanceof ModelError && e.tooLarge)
                  throw new ModelError(
                    `the request is still too large after shortening tool results (${e.message})`,
                    e.rateLimited,
                    e.rateLimited
                      ? {
                          rateLimited: true,
                          ...(e.retryAfterMs ? { retryAfterMs: e.retryAfterMs } : {}),
                        }
                      : undefined,
                  );
                throw e;
              }
              toolBudgetChars = Math.max(500, Math.floor(baseBudget / 2));
              deps.onModelStart?.();
              live?.(s.taskId, { kind: 'start' });
            }
          }
          // Nothing to act on or report: a glitch, not an answer.
          if (!res.text?.trim() && res.calls.length === 0)
            throw new ModelError('the model returned an empty reply', true);
        } catch (e) {
          const retryable = e instanceof ModelError && e.retryable;
          const attempt = s.modelAttempts + 1;
          const failed: Event = {
            type: 'model.failed',
            step: s.step + 1,
            error: redact(String((e as Error)?.message ?? e)),
            retryable,
            attempt,
          };
          // A rate limit is the provider asking us to wait, so it gets more patience,
          // and at least the wait it asked for (within reason).
          const limited = e instanceof ModelError && e.rateLimited;
          const cap = limited
            ? MAX_RATE_LIMITED_ATTEMPTS
            : e instanceof ModelError && e.timedOut
              ? MAX_TIMEOUT_ATTEMPTS
              : MAX_MODEL_ATTEMPTS;
          if (retryable && attempt < cap) {
            await commit([failed]);
            const asked = limited ? Math.min(MAX_RATE_LIMIT_WAIT_MS, e.retryAfterMs ?? 0) : 0;
            const unnamed = limited && e.retryAfterMs === undefined;
            const backoff = (unnamed ? rateLimitBackoffMs : backoffMs)(attempt, random);
            await sleep(Math.max(asked, backoff));
          } else if (e instanceof ModelError && e.unreachable) {
            // The model is out of reach, not the task at fault: keep it, and let the person carry on later.
            await commit([
              failed,
              {
                type: 'budget.exhausted',
                limit: 'model',
                steps: s.step,
                costUsd: s.costUsd,
                elapsedMs: clock.now() - s.createdAt,
              },
            ]);
          } else {
            const reason = `The model failed: ${failed.error}`;
            await commit([failed, { type: 'task.finished', status: 'failed', reason }]);
          }
          return;
        }
        const { pricing } = model.caps;
        await commit([
          {
            type: 'model.responded',
            step: s.step + 1,
            text: res.text,
            calls: res.calls.slice(0, s.config.budget.maxCallsPerStep).map((c) => ({
              callId: ids.next('call'),
              tool: c.tool,
              args: c.args,
              argsHash: argsHash(c.args),
            })),
            usage: res.usage,
            costUsd: usageCostUsd(res.usage, pricing),
            latencyMs: clock.now() - t0,
          },
        ]);
      };

      const execute = async (s: TaskState, c: CallState) => {
        const tool = toolFor(c);
        const call = authorize(c, tool);
        const attempt = c.attempts + 1;
        await commit([
          {
            type: 'tool.started',
            callId: c.callId,
            idempotencyKey: idempotencyKey(s.taskId, c.callId),
            attempt,
          },
        ]);
        const t0 = clock.now();
        const result = clean(await runTool(call, tool, ctxFor(s, c, signal)));
        // A helper is waiting for the user: leave the call open, `advance` hands the card up.
        if (helperWaits.has(s.taskId)) return;
        const safeToRetry =
          !result.ok &&
          result.retryable &&
          (tool.effect === 'none' ||
            tool.effect === 'idempotent' ||
            result.phase === 'before_effect');
        if (!result.ok && safeToRetry && attempt < MAX_TOOL_ATTEMPTS) {
          await commit([
            {
              type: 'tool.failed',
              callId: c.callId,
              error: result.error,
              retryable: true,
              attempt,
            },
          ]);
          await sleep(backoffMs(attempt, random));
        } else {
          await commit([
            { type: 'tool.completed', callId: c.callId, result, latencyMs: clock.now() - t0 },
          ]);
        }
      };

      const askAboutUncertain = (c: CallState, why: string): Event => ({
        type: 'user.asked',
        callId: c.callId,
        question:
          `I was interrupted while doing this: ${toolFor(c).preview(c.args as never)}. ` +
          `${why} Check, then reply "retry" to do it again or "skip" to move on.`,
      });

      // A helper cannot ask the user, so an interrupted call it cannot confirm ends as unknown.
      // The model reads that and the policy refuses a repeat; nothing is run twice.
      const uncertain = (s: TaskState, c: CallState, why: string): Event[] =>
        s.config.parent
          ? [
              {
                type: 'tool.completed',
                callId: c.callId,
                result: {
                  ok: false,
                  error:
                    'Interrupted while running. It may or may not have happened; do not repeat it, and say so in your answer.',
                  retryable: false,
                  phase: 'unknown',
                },
                latencyMs: 0,
              },
            ]
          : [askAboutUncertain(c, why)];

      const recover = async (s: TaskState, c: CallState) => {
        const tool = toolFor(c);
        if (c.reconciled === 'unknown')
          return commit(uncertain(s, c, 'I could not confirm whether it happened.'));
        if (tool.effect === 'none' || tool.effect === 'idempotent') {
          if (c.attempts >= MAX_TOOL_ATTEMPTS)
            return commit([
              {
                type: 'tool.completed',
                callId: c.callId,
                result: {
                  ok: false,
                  error: 'Interrupted too many times.',
                  retryable: false,
                  phase: 'unknown',
                },
                latencyMs: 0,
              },
            ]);
          return commit([
            {
              type: 'tool.failed',
              callId: c.callId,
              error: 'interrupted',
              retryable: true,
              attempt: c.attempts,
            },
          ]);
        }
        if (tool.effect === 'reconcilable') {
          const r = await reconcileTool(authorize(c, tool), tool, ctxFor(s, c, signal));
          if (helperWaits.has(s.taskId)) return;
          if ('unknown' in r)
            return commit([
              { type: 'tool.reconciled', callId: c.callId, outcome: 'unknown' },
              ...uncertain(s, c, 'I could not confirm whether it happened.'),
            ]);
          if (r.done)
            return commit([
              { type: 'tool.reconciled', callId: c.callId, outcome: 'already_done' },
              { type: 'tool.completed', callId: c.callId, result: clean(r.result), latencyMs: 0 },
            ]);
          return commit([{ type: 'tool.reconciled', callId: c.callId, outcome: 'not_done' }]);
        }
        return commit(uncertain(s, c, 'It may or may not have happened.'));
      };

      for (;;) {
        const s = state();
        const a: Action = nextAction(s, clock.now());
        const c = 'callId' in a && a.callId ? s.calls[a.callId] : undefined;
        switch (a.kind) {
          case 'done':
          case 'pause':
            return outcome(s);
          case 'finish':
            await commit([
              { type: 'task.finished', status: a.status, answer: a.answer, reason: a.reason },
            ]);
            break;
          case 'call_model':
            await callModel(s);
            break;
          case 'exhaust':
            await commit([
              {
                type: 'budget.exhausted',
                limit: a.limit,
                steps: s.step,
                costUsd: s.costUsd,
                elapsedMs: clock.now() - s.createdAt,
              },
            ]);
            break;
          case 'progress':
            await commit([{ type: 'progress', step: s.step, text: progressLine(s) }]);
            break;
          case 'gate_text':
            await commit([{ type: 'plan.gated', text: planGateTextMessage(openPlanSteps(s)) }]);
            break;
          case 'gate_claim':
            await commit([{ type: 'plan.gated', text: CLAIM_GATE_MESSAGE }]);
            break;
          case 'gate_sources':
            if (a.callId) {
              if (!c) break;
              await commit([
                {
                  type: 'tool.completed',
                  callId: c.callId,
                  result: { ok: false, error: a.message, retryable: false, phase: 'before_effect' },
                  latencyMs: 0,
                },
              ]);
            } else {
              await commit([
                {
                  type: 'plan.gated',
                  text: `(From Remy, not the user.) ${a.message}`,
                  source: true,
                },
              ]);
            }
            break;
          case 'gate_finish':
            if (!c) break;
            await commit([
              {
                type: 'tool.completed',
                callId: c.callId,
                result: {
                  ok: false,
                  error: openPlanSteps(s).length
                    ? planGateMessage(openPlanSteps(s))
                    : CLAIM_GATE_ERROR,
                  retryable: false,
                  phase: 'before_effect',
                },
                latencyMs: 0,
              },
            ]);
            break;
          case 'decide': {
            if (!c) break;
            const tool = tools.get(c.tool);
            const decision = decide(c, tool, s);
            const risk = tool ? callRisk(tool, c.args) : undefined;
            const events: Event[] = [
              { type: 'policy.decided', callId: c.callId, decision, ...(risk ? { risk } : {}) },
            ];
            if (decision.kind === 'require_approval' && tool)
              events.push(approvalRequest(c, tool, decision.reason, parkAt(s)));
            await commit(events);
            break;
          }
          case 'request_approval': {
            if (!c) break;
            const reason = c.decision?.kind === 'require_approval' ? c.decision.reason : '';
            await commit([approvalRequest(c, toolFor(c), reason, parkAt(s))]);
            break;
          }
          case 'hold': {
            const said = c
              ? String((c.args as { answer?: unknown })?.answer ?? '')
              : (s.log.at(-1) as { text?: string } | undefined)?.text;
            const events: Event[] = c
              ? [
                  {
                    type: 'tool.completed',
                    callId: c.callId,
                    result: {
                      ok: false,
                      error: HOLD_ERROR,
                      retryable: false,
                      phase: 'before_effect',
                    },
                    latencyMs: 0,
                  },
                ]
              : [];
            // The held event is folded after the result, so the summary reads the state as it will be.
            await commit([
              ...events,
              { type: 'approvals.held', summary: heldSummary(s, said ?? '') },
            ]);
            break;
          }
          case 'execute':
            if (c) await execute(s, c);
            break;
          case 'ask_user': {
            if (!c) break;
            const q = (c.args as { question?: unknown })?.question;
            await commit([{ type: 'user.asked', callId: c.callId, question: String(q) }]);
            break;
          }
          case 'ask':
            await commit([{ type: 'user.asked', question: a.question }]);
            break;
          case 'answer_call':
            if (!c) break;
            await commit([
              {
                type: 'tool.completed',
                callId: c.callId,
                result: {
                  ok: true,
                  content: `The user answered: ${fencePasted(c.userAnswer ?? '', c.userAnswerPasted)}`,
                  trust: 'trusted',
                },
                latencyMs: 0,
              },
            ]);
            break;
          case 'recover':
            if (c) await recover(s, c);
            break;
          case 'resolve_uncertain':
            if (!c) break;
            if (RETRY_WORDS.test(c.userAnswer ?? '')) await execute(s, c);
            else
              await commit([
                {
                  type: 'tool.completed',
                  callId: c.callId,
                  result: {
                    ok: false,
                    error:
                      'Skipped by the user. It may or may not have happened; do not repeat it.',
                    retryable: false,
                    phase: 'unknown',
                  },
                  latencyMs: 0,
                },
              ]);
            break;
        }
        const waiting = helperWaits.get(taskId);
        if (waiting) {
          helperWaits.delete(taskId);
          return { status: 'waiting_approval', request: waiting };
        }
      }
    });
  }

  /** The place a new card would take among the waiting ones, or undefined when the task stops for it. */
  const parkAt = (s: TaskState) => (canPark(s) ? waitingCards(s).length + 1 : undefined);

  const HOLD_ERROR =
    'Not finished: actions are still waiting for the user. The task pauses until they answer.';

  const approvalRequest = (
    c: CallState,
    tool: Tool,
    reason: string,
    parked: number | undefined,
  ): Event => ({
    type: 'approval.requested',
    ...(parked !== undefined && { parked }),
    callId: c.callId,
    argsHash: c.argsHash,
    preview: tool.preview(tool.args.safeParse(c.args).data as never),
    risk: callRisk(tool, c.args),
    reason,
  });

  const self: RemyRuntime = {
    state: load,
    advance,

    async start(prompt, config) {
      const taskId = ids.next('task');
      await store.createTask(taskId, prompt, config);
      return taskId;
    },

    async approve(taskId, callId, hash, granted, by, note, always) {
      // The card may be a helper's, carried by this task. The decision goes to the helper, which
      // checks the arguments hash and uses the approval once, like any other.
      const own = await load(taskId);
      if (
        own.pendingApproval?.callId !== callId &&
        !waitingCards(own).some((c) => c.callId === callId)
      ) {
        const helper = await helperAwaiting(own, callId);
        if (helper) return self.approve(helper, callId, hash, granted, by, note, always);
      }
      await withLease(taskId, async ({ state, commit }) => {
        const s = state();
        const card = waitingCards(s).find((c) => c.callId === callId);
        const p = s.pendingApproval?.callId === callId ? s.pendingApproval : card?.approvalRequest;
        if (!p) throw new Error(`no pending approval for ${callId}`);
        if (p.argsHash !== hash) throw new Error('approval is for different arguments');
        const others = waitingCards(s).filter((c) => c.callId !== callId).length;
        const stop =
          s.pendingApproval &&
          s.pendingApproval.callId !== callId &&
          !waitingCards(s).some((c) => c.callId === s.pendingApproval?.callId);
        const left = others + (stop ? 1 : 0);
        const said = !granted && note?.trim() ? note.trim() : undefined;
        await commit([
          {
            type: 'approval.resolved',
            callId,
            argsHash: hash,
            granted,
            by,
            ...(said && { note: said }),
            ...(granted && always && { always: true }),
            ...(card && { left }),
          },
        ]);
      });
    },

    async answer(taskId, answer, pasted) {
      await withLease(taskId, async ({ state, commit }) => {
        if (!state().pendingQuestion) throw new Error('the task is not waiting for an answer');
        await commit([{ type: 'user.answered', answer, ...(pasted?.length && { pasted }) }]);
      });
    },

    async extend(taskId, more, by = 'user') {
      await withLease(taskId, async ({ state, commit }) => {
        const s = state();
        if (s.status !== 'paused') throw new Error('the task is not paused');
        const b = s.config.budget;
        const elapsed = clock.now() - s.createdAt;
        // Paused because the model could not be reached: no budget ran out, so none is added,
        // except time that passed while the person was away.
        const added =
          s.pause?.limit === 'model'
            ? elapsed >= b.maxWallMs
              ? { wallMs: s.initialBudget.maxWallMs }
              : {}
            : more;
        await commit([
          {
            type: 'budget.extended',
            maxSteps: b.maxSteps + (added.steps ?? 0),
            maxCostUsd: b.maxCostUsd + (added.costUsd ?? 0),
            // Time is counted from now, so a long pause does not eat the new allowance.
            maxWallMs: added.wallMs ? elapsed + added.wallMs : Math.max(b.maxWallMs, elapsed),
            by,
          },
        ]);
      });
    },

    async cancel(taskId, by) {
      await withLease(taskId, async ({ state, commit }) => {
        if (state().final) return;
        await commit([
          { type: 'task.cancel_requested', by },
          { type: 'task.finished', status: 'cancelled', reason: `Cancelled by ${by}.` },
        ]);
      });
    },

    async markDone(taskId, by = 'user') {
      await withLease(taskId, async ({ state, commit }) => {
        const s = state();
        if (s.acknowledged) return;
        // An open task has not ended: it ends here as succeeded. A finished one keeps its outcome
        // (a failed task did fail) and is only acknowledged, so no screen shows it again.
        await commit([
          s.final
            ? { type: 'task.acknowledged', by }
            : { type: 'task.finished', status: 'succeeded', reason: `Marked done by ${by}.` },
        ]);
      });
    },
  };
  return self;
}
