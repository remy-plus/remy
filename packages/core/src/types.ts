// The contract every Remy package builds on. See PLAN.md "Interfaces".
import type { z } from 'zod';

// ---------- Risk, effects, results ----------
export type Risk = 'read' | 'write' | 'send_as_user' | 'spend_money' | 'irreversible';
export const RISKS: readonly Risk[] = [
  'read',
  'write',
  'send_as_user',
  'spend_money',
  'irreversible',
];
/** Risks that always need a human, whatever the task's permissions say. */
export const HIGH_RISK: readonly Risk[] = ['send_as_user', 'spend_money', 'irreversible'];

export type Effect = 'none' | 'idempotent' | 'reconcilable' | 'unsafe_to_retry';
export type Trust = 'trusted' | 'untrusted';

export type ToolResult =
  | {
      ok: true;
      content: string;
      trust: Trust;
      data?: unknown;
      /** Spent by the tool on the task's behalf (helpers); added to the task's cost. */
      spentUsd?: number;
      /** Pages this call read (addresses as asked and as served). Absent on results that read none. */
      sources?: string[];
    }
  | {
      ok: false;
      error: string;
      retryable: boolean;
      phase: 'before_effect' | 'after_effect' | 'unknown';
      /** `untrusted` when the error text was written by another party (a server's message): it taints the task and is fenced, like any other untrusted output. */
      trust?: Trust;
    };

/**
 * Risks a user may allow for good ("always allow this tool"). Never `spend_money` or
 * `irreversible`: those ask every time, whatever the task's permissions say.
 */
export const STANDING_RISKS: readonly Risk[] = ['write', 'send_as_user'];
export const canStandingAllow = (risk: Risk): boolean => STANDING_RISKS.includes(risk);

/** The higher of two risks, in the order of `RISKS`. */
export const maxRisk = (a: Risk, b: Risk): Risk => (RISKS.indexOf(b) > RISKS.indexOf(a) ? b : a);

export type PolicyDecision =
  /** `via: 'standing'`: the user's standing approval for this tool cleared the call. `via: 'trust'`: the task's trust level did. `via: 'own-words'`: the person said it themselves (a note). */
  | { kind: 'allow'; via?: 'standing' | 'trust' | 'own-words'; reason?: string }
  | { kind: 'require_approval'; reason: string }
  | { kind: 'deny'; reason: string };

// ---------- Task config ----------
export interface Budget {
  maxSteps: number;
  maxCostUsd: number;
  maxWallMs: number;
  maxCallsPerStep: number;
}

/**
 * How much the user lets Remy do without a card. `ask` is the default. `steady` clears a short
 * list of low-risk, reversible work in the workspace; `away` clears a little more, for long runs
 * while the user is gone. Neither ever clears spending, sending, deleting or anything after
 * untrusted content; see `decide`.
 */
export type TrustLevel = 'ask' | 'steady' | 'away';
export const TRUST_LEVELS: readonly TrustLevel[] = ['ask', 'steady', 'away'];
export const isTrustLevel = (v: unknown): v is TrustLevel =>
  typeof v === 'string' && (TRUST_LEVELS as readonly string[]).includes(v);

export interface Permissions {
  autoApprove: Risk[];
  /**
   * The trust level the task started with. Recorded in `task.created`, so recovery and replay see
   * the level the task began with; changing the setting later only affects new tasks. Absent: `ask`.
   */
  trust?: TrustLevel;
  allowTools?: string[];
  denyTools?: string[];
  netAllow?: string[];
  /**
   * Tool names the user has allowed for good. Honoured only for `write` and `send_as_user`
   * tools, and never in a tainted task. denyTools and allowTools still win.
   */
  standing?: string[];
}

export interface TaskConfig {
  model: string;
  permissions: Permissions;
  budget: Budget;
  workspaceDir: string;
  /** Earlier turns of the same conversation, oldest first. Rendered as prior messages; see `buildMessages`. */
  context?: ConversationTurn[];
  /**
   * Segments of the prompt the user pasted rather than typed. They are untrusted data: the task
   * starts tainted and `buildMessages` fences them. Absent in older event logs.
   */
  pasted?: string[];
  /** Set on a helper: the task and tool call that started it. A helper cannot start helpers. */
  parent?: { taskId: string; callId: string };
  /** A helper of a tainted task starts tainted. */
  startTainted?: boolean;
  /** Set on a helper: the role it was given, for approval cards. */
  helperRole?: string;
}

export interface ConversationTurn {
  prompt: string;
  /** Pasted segments of `prompt`, fenced when the turn is replayed as context. */
  pasted?: string[];
  answer: string;
  /**
   * Tools whose results the answer drew on (no finish or plan), so a later turn knows the answer
   * was checked and does not take it back. Absent in older records.
   */
  tools?: string[];
  /** Tools whose approval card the person declined in that turn, so the model does not redo them. */
  declined?: string[];
  /**
   * A summary of the turns before the ones kept (in `answer`; `prompt` is empty). Written by the
   * model from the user's typed words and Remy's answers, never from pasted text, so it is as
   * trusted as the turns themselves. Only ever the first turn; always kept.
   */
  summary?: boolean;
}

/** What `--long` sets: for big jobs the user expects to take a while. */
export const LONG_BUDGET: Budget = {
  maxSteps: 200,
  maxCostUsd: 5,
  maxWallMs: 4 * 60 * 60_000,
  maxCallsPerStep: 4,
};

/** A progress note is recorded every this many steps. */
export const PROGRESS_EVERY = 10;

export const DEFAULT_BUDGET: Budget = {
  maxSteps: 30,
  maxCostUsd: 1,
  maxWallMs: 30 * 60_000,
  maxCallsPerStep: 4,
};

// ---------- Events ----------
export type TaskStatus =
  | 'running'
  | 'waiting_approval'
  | 'waiting_user'
  /** The budget ran out. The task waits for `budget.extended` (or a cancel) instead of failing. */
  | 'paused'
  | 'succeeded'
  | 'failed'
  | 'cancelled';
export type FinalStatus = 'succeeded' | 'failed' | 'cancelled';

export interface PlannedCall {
  callId: string;
  tool: string;
  args: unknown;
  argsHash: string;
}

export interface Usage {
  inTokens: number;
  outTokens: number;
  /** The part of `inTokens` the provider read from its prompt cache, when it says. Absent in older event logs. */
  cachedInTokens?: number;
}

/** Cost in USD. Cached input is billed at `cachedInPerMTok` when the price is known, else as normal input. */
export function usageCostUsd(usage: Usage, pricing: ModelCaps['pricing']): number {
  const cached = Math.min(usage.cachedInTokens ?? 0, usage.inTokens);
  const cachedRate = pricing.cachedInPerMTok ?? pricing.inPerMTok;
  return (
    ((usage.inTokens - cached) * pricing.inPerMTok +
      cached * cachedRate +
      usage.outTokens * pricing.outPerMTok) /
    1e6
  );
}

export type Event =
  | { type: 'task.created'; prompt: string; config: TaskConfig }
  | {
      type: 'model.responded';
      step: number;
      text?: string;
      calls: PlannedCall[];
      usage: Usage;
      costUsd: number;
      latencyMs: number;
    }
  | { type: 'model.failed'; step: number; error: string; retryable: boolean; attempt: number }
  | { type: 'policy.decided'; callId: string; decision: PolicyDecision; risk?: Risk }
  | {
      type: 'approval.requested';
      callId: string;
      argsHash: string;
      preview: string;
      risk: Risk;
      reason: string;
      /**
       * The task carries on while this card waits (the `away` level). The value is the card's place
       * among the waiting ones, 1 to MAX_WAITING_CARDS. Absent: the task stops here, as at any other level.
       */
      parked?: number;
    }
  | {
      type: 'approval.resolved';
      callId: string;
      argsHash: string;
      granted: boolean;
      by: string;
      /** Approvals still unanswered after this one. Recorded for a parked card, so the cached status needs no state. */
      left?: number;
      /** Why a call was denied, in the user's words. The model sees it as the tool result. */
      note?: string;
      /** Granted with "always allow": later calls of the tool in this task skip the card too. */
      always?: boolean;
    }
  | { type: 'tool.started'; callId: string; idempotencyKey: string; attempt: number }
  | { type: 'tool.completed'; callId: string; result: ToolResult; latencyMs: number }
  /** One attempt failed and will be retried. The final outcome is always `tool.completed`. */
  | { type: 'tool.failed'; callId: string; error: string; retryable: boolean; attempt: number }
  | { type: 'tool.reconciled'; callId: string; outcome: 'already_done' | 'not_done' | 'unknown' }
  | { type: 'user.asked'; question: string; callId?: string }
  | { type: 'user.answered'; answer: string; pasted?: string[] }
  | { type: 'task.cancel_requested'; by: string }
  /** A limit ran out. What was spent is recorded so the pause card can say it. */
  | {
      type: 'budget.exhausted';
      limit: 'steps' | 'cost' | 'time' | 'model';
      steps: number;
      costUsd: number;
      elapsedMs: number;
    }
  /** The user raised the limits. These are the new absolute limits, not increments. */
  | {
      type: 'budget.extended';
      maxSteps: number;
      maxCostUsd: number;
      maxWallMs: number;
      by: string;
    }
  /** A quiet one-line status, recorded every few steps on long tasks. */
  | { type: 'progress'; step: number; text: string }
  /**
   * The model stopped in plain text with plan steps open, or claimed work when no tool ran;
   * `text` goes back to it as a message and it carries on. Once per task, like the plan gate
   * on `finish`.
   */
  /** `source` marks the once-only source check, separate from the plan gate. */
  | { type: 'plan.gated'; text: string; source?: boolean }
  /**
   * The model tried to finish while cards were waiting. The task pauses as waiting for the user
   * instead of ending; `summary` says what is done and what waits.
   */
  | { type: 'approvals.held'; summary: string }
  | { type: 'task.finished'; status: FinalStatus; answer?: string; reason?: string }
  /**
   * A finished task the person has dealt with: it keeps its outcome, but screens stop showing it
   * as something that needs them. Only a terminal task can be acknowledged.
   */
  | { type: 'task.acknowledged'; by?: string };

export type EventType = Event['type'];
export type EventOf<T extends EventType> = Extract<Event, { type: T }>;

export interface StoredEvent {
  taskId: string;
  seq: number;
  at: string;
  event: Event;
}

// ---------- Persistence ----------
export interface Lease {
  taskId: string;
  owner: string;
  expiresAt: number;
}

export interface TaskSummary {
  taskId: string;
  status: TaskStatus;
  prompt: string;
  createdAt: string;
  updatedAt: string;
}

export class ConcurrencyError extends Error {
  override name = 'ConcurrencyError';
}

export interface EventStore {
  /** Creates the task and appends its `task.created` event as seq 1. */
  createTask(taskId: string, prompt: string, config: TaskConfig): Promise<void>;
  read(taskId: string, fromSeq?: number): Promise<StoredEvent[]>;
  /** Atomic. Throws ConcurrencyError if expectedSeq is stale or the lease isn't held. Returns the new last seq. */
  append(taskId: string, expectedSeq: number, events: Event[], lease: Lease): Promise<number>;
  acquireLease(taskId: string, owner: string, ttlMs: number): Promise<Lease | null>;
  renewLease(lease: Lease): Promise<boolean>;
  releaseLease(lease: Lease): Promise<void>;
  listTasks(filter?: { status?: TaskStatus }): Promise<TaskSummary[]>;
}

// ---------- Models ----------
export interface ModelCall {
  callId: string;
  tool: string;
  args: unknown;
}

export type Message =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content?: string; calls?: ModelCall[] }
  | { role: 'tool'; callId: string; tool: string; content: string };

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ModelCaps {
  nativeTools: boolean;
  jsonSchema: boolean;
  contextTokens: number;
  /** The real context window, when known. Unlike `contextTokens` it has no default, so UIs can omit a meter rather than guess. */
  contextWindow?: number;
  /** Tokens per minute the provider allows this key, when known (e.g. a free tier). Requests are sized to fit it. */
  tpm?: number;
  /** USD per million tokens. `cachedInPerMTok` is the price of input read from the provider's prompt cache. */
  pricing: { inPerMTok: number; outPerMTok: number; cachedInPerMTok?: number };
}

export interface ModelRequest {
  system: string;
  messages: Message[];
  tools: ToolSpec[];
  maxOutputTokens: number;
  temperature: number;
}

export interface ModelResponse {
  text?: string;
  calls: { tool: string; args: unknown }[];
  usage: Usage;
}

export interface ModelClient {
  readonly id: string;
  readonly caps: ModelCaps;
  /**
   * `onText` receives assistant text as it arrives. The returned response is the same either way.
   * `onReasoning` receives reasoning summaries, only from providers that stream them; it is never
   * part of the response and never stored. `onAnswer` receives the `answer` of a `finish` call as
   * the model writes it (the arguments of no other tool); it is likewise never stored.
   */
  complete(
    req: ModelRequest,
    signal: AbortSignal,
    onText?: (delta: string) => void,
    onReasoning?: (delta: string) => void,
    onAnswer?: (delta: string) => void,
  ): Promise<ModelResponse>;
}

/** Thrown by model clients. `retryable` covers network errors, 429, 5xx and timeouts. */
export class ModelError extends Error {
  override name = 'ModelError';
  readonly retryable: boolean;
  /** The provider said "too many requests"; worth waiting longer than a glitch. */
  readonly rateLimited: boolean;
  /** How long the provider asked us to wait, when it said. */
  readonly retryAfterMs?: number;
  /** The request itself was bigger than the provider accepts (HTTP 413, or a tokens-per-minute cap smaller than the request). Sending less can help. */
  readonly tooLarge: boolean;
  /**
   * The model could not be reached or the provider failed on its side (no network, a timeout, a
   * 5xx, a busy provider, a cut-off reply). Nothing is wrong with the task: it can carry on later.
   */
  readonly unreachable: boolean;
  /** The provider took too long to answer. A second try is fair; five would leave the person waiting many minutes. */
  readonly timedOut: boolean;
  constructor(
    message: string,
    retryable: boolean,
    rate?: {
      rateLimited?: true;
      retryAfterMs?: number;
      tooLarge?: true;
      unreachable?: true;
      timedOut?: true;
    },
  ) {
    super(message);
    this.retryable = retryable;
    this.rateLimited = rate?.rateLimited ?? false;
    this.tooLarge = rate?.tooLarge ?? false;
    this.unreachable = rate?.unreachable ?? false;
    this.timedOut = rate?.timedOut ?? false;
    if (rate?.retryAfterMs !== undefined) this.retryAfterMs = rate.retryAfterMs;
  }
}

// ---------- Tools ----------
export interface ScopedFs {
  readText(path: string): Promise<string>;
  writeText(path: string, content: string): Promise<void>;
  list(path: string): Promise<{ name: string; dir: boolean }[]>;
}

export interface FetchResult {
  url: string;
  status: number;
  contentType: string;
  body: string;
  /** The body stopped at the size limit; what is there is the start of the page. */
  truncated?: boolean;
}

export interface ScopedFetch {
  get(url: string, opts?: { signal?: AbortSignal }): Promise<FetchResult>;
}

export interface SecretReader {
  get(name: string): string | undefined;
}

export interface Clock {
  now(): number;
}

export interface IdGen {
  next(prefix: string): string;
}

export interface ToolContext {
  taskId: string;
  callId: string;
  idempotencyKey: string;
  signal: AbortSignal;
  fs: ScopedFs;
  net: ScopedFetch;
  secrets: SecretReader;
  clock: Clock;
  /**
   * Whether this task's allow and deny lists let the model use a tool. Set by the runtime; tools that
   * list other tools (find_tools) use it so they do not reveal what the task cannot call.
   */
  permits?: (tool: string) => boolean;
  /**
   * `'trust'` when the task's trust level cleared this call rather than the user's own approval.
   * Read from the recorded policy decision, so a recovered call sees the same value.
   */
  clearedBy?: 'trust';
  /** Runs helpers, one child task each, together. Absent inside a helper. */
  delegate?: (requests: HelperRequest[]) => Promise<HelperResult[]>;
}

export interface HelperRequest {
  /** What kind of helper, in a word or two ("researcher"). */
  role?: string;
  task: string;
  /** What the helper needs to know: it does not see the conversation. */
  context?: string;
}

/**
 * A change a helper made, or may have made. The parent cannot see the helper's own calls, so this
 * is how it learns that something already happened: "done", or "unknown" when the helper was
 * interrupted mid-call and could not confirm.
 */
export interface HelperAction {
  tool: string;
  /** What the call would show a person, e.g. `Send an email to me@example.test with subject "X"`. */
  preview: string;
  argsHash: string;
  outcome: 'done' | 'unknown';
}

export interface HelperResult {
  taskId: string;
  /** False when it stopped without an answer; `answer` then says why. */
  ok: boolean;
  answer: string;
  /** It read untrusted content, so its answer is untrusted too. */
  tainted: boolean;
  costUsd: number;
  steps: number;
  /** It stopped to ask the user to approve a call. The parent task carries the card. */
  waiting?: ApprovalRequest;
  /** Every call it made that changes something, and whether it happened. */
  actions?: HelperAction[];
}

/** Name of the built-in tool that searches selectable tools. Its results feed `TaskState.discovered`. */
export const FIND_TOOLS = 'find_tools';

export interface Tool<A = unknown> {
  name: string;
  /**
   * Selectable tools (e.g. from MCP servers) are offered to the model only when relevant to the task
   * once there are many of them; see `selectToolNames`. Absent or false: always offered.
   */
  selectable?: boolean;
  description: string;
  args: z.ZodType<A>;
  risk: Risk;
  /**
   * The risk of one call, when it depends on what the call touches (a browser button that pays).
   * It can only raise `risk`, never lower it; see `callRisk`.
   */
  riskFor?(args: A): Risk;
  /**
   * The lowest trust level at which a `write` call to this tool clears without a card. Absent:
   * never. A tool opts in on purpose, only when its work stays in the workspace or Remy's own
   * notes and can be undone. MCP tools never set it.
   */
  trustFrom?: Exclude<TrustLevel, 'ask'>;
  /**
   * The addresses one call would contact, for a tool that reaches out to the network. In a task
   * that read untrusted content, an address nobody has shown the task (the person did not type
   * it and no tool result listed it) needs approval, because a page can tell Remy to open
   * `https://evil.test/?q=<something private>` and a read needs no card.
   */
  egress?(args: A): string[];
  /**
   * Words one call sends to a place the page chose (a search box's Enter), when it sends any. In
   * a task that read untrusted content, words the person did not give need approval, because a
   * page can ask Remy to type something private into its own form.
   */
  typedOut?(args: A): string | undefined;
  /**
   * Text one call would save about the person (a note). When every meaningful word of each is one
   * the person typed themselves, the call needs no card, even in a tainted task: it is their own
   * statement, and a page cannot put words in their mouth.
   */
  fromPerson?(args: A): string[];
  effect: Effect;
  outputTrust: Trust;
  timeoutMs: number;
  maxOutputChars: number;
  preview(args: A): string;
  execute(args: A, ctx: ToolContext): Promise<ToolResult>;
  reconcile?(
    args: A,
    ctx: ToolContext,
  ): Promise<{ done: true; result: ToolResult } | { done: false }>;
}

// ---------- Runtime API ----------
export interface ApprovalRequest {
  callId: string;
  argsHash: string;
  preview: string;
  risk: Risk;
  reason: string;
  parked?: number;
}

/** Cards that may wait at once while a task carries on (the `away` level). The next one stops the task. */
export const MAX_WAITING_CARDS = 3;

export type RunOutcome =
  | { status: 'waiting_approval'; request: ApprovalRequest; summary?: string }
  | { status: 'waiting_user'; question: string }
  | { status: 'paused'; limit: 'steps' | 'cost' | 'time' | 'model'; steps: number; costUsd: number }
  | { status: FinalStatus; answer?: string; reason?: string };

export interface Runtime {
  start(prompt: string, config: TaskConfig): Promise<string>;
  advance(taskId: string): Promise<RunOutcome>;
  approve(
    taskId: string,
    callId: string,
    argsHash: string,
    granted: boolean,
    by: string,
    /** With a denial: guidance the model reads as the tool result. Ignored when granted. */
    note?: string,
    /** With a grant: "always allow" this tool for the rest of the task (the caller saves it for later tasks). */
    always?: boolean,
  ): Promise<void>;
  /** `pasted`: segments of the answer the user pasted. They are untrusted and taint the task. */
  answer(taskId: string, answer: string, pasted?: string[]): Promise<void>;
  cancel(taskId: string, by: string): Promise<void>;
  /**
   * The person is done with a task: an open task is finished as succeeded, and a terminal one is
   * only acknowledged (its outcome never changes).
   */
  markDone(taskId: string, by?: string): Promise<void>;
  /**
   * Raises the limits of a paused task by these amounts (`wallMs` counts from now) and lets it run
   * again. Call `advance` afterwards.
   */
  extend(
    taskId: string,
    more: { steps?: number; costUsd?: number; wallMs?: number },
    by?: string,
  ): Promise<void>;
}
