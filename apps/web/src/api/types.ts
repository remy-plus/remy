// What the web app knows about `remy serve`. These types mirror the JSON that apps/cli/src/serve.ts
// and serve-view.ts send; the web app depends on no workspace package, so they are written out here.
// If a shape there changes, change it here and in the mock.

export type TaskStatus =
  | 'running'
  | 'waiting_approval'
  | 'waiting_user'
  | 'paused'
  | 'succeeded'
  | 'failed'
  | 'cancelled';
export type TrustLevel = 'ask' | 'steady' | 'away';
export type Risk = 'read' | 'write' | 'send_as_user' | 'spend_money' | 'irreversible';

/** GET /api/tasks -> { tasks: TaskListItem[] }. Newest activity first. */
export interface TaskListItem {
  id: string;
  prompt: string;
  status: TaskStatus;
  createdAt: string;
  updatedAt: string;
  costUsd: number;
  /** Mock only for now: a second line, a state word and a time that the server does not send yet. */
  note?: string;
  label?: string;
  when?: string;
}

export interface ApprovalCard {
  callId: string;
  argsHash: string;
  preview: string;
  risk: Risk;
  reason: string;
  parked?: number;
  /** The structured preview the approval dialog shows, made by the server from the call. Without
   * it the dialog shows `preview` as plain text. */
  detail?: ApprovalDetail;
}

export interface CallView {
  callId: string;
  tool: string;
  step: number;
  argsHash: string;
  risk?: Risk;
  attempts: number;
  inFlight: boolean;
  lastError?: string;
  result?: { ok: true; content: string; truncated: boolean } | { ok: false; error: string };
  /** A plain-words name when the server gives one; otherwise the screen names the tool. */
  label?: string;
  /** When the model proposed the call (ISO), for the trace's times. */
  at?: string;
}

/** GET /api/tasks/:id. Strings are text, never markup: render them as text. */
export interface TaskView {
  taskId: string;
  prompt: string;
  status: TaskStatus;
  seq: number;
  step: number;
  createdAt: string;
  costUsd: number;
  tainted: boolean;
  config: {
    model: string;
    trust: TrustLevel;
    budget: { maxSteps: number; maxCostUsd: number; maxWallMs: number };
  };
  pendingApproval?: ApprovalCard;
  pendingQuestion?: { question: string; callId?: string };
  pause?: {
    limit: 'steps' | 'cost' | 'time' | 'model';
    steps: number;
    costUsd: number;
    elapsedMs: number;
  };
  held?: { summary: string };
  final?: { status: 'succeeded' | 'failed' | 'cancelled'; answer?: string; reason?: string };
  /** The person dealt with a finished task; its outcome is unchanged but screens stop showing it. */
  acknowledged?: boolean;
  calls: CallView[];
  running: boolean;
  /** The plan from the model's update_plan call and the helpers from its delegate calls, when
   * the server has them; the failure explanation, the answer with its sources and the draft being
   * made are still mock only. Screens show them only when present. */
  plan?: TaskPlan;
  helpers?: HelperView[];
  found?: string;
  making?: Making;
  failure?: TaskFailure;
  brain?: BrainAnswer;
}

/** One line of GET /api/tasks/:id/stream (server-sent events; `id:` is `seq`). */
export interface StreamEvent {
  seq: number;
  at: string;
  event: { type: string; [key: string]: unknown };
}

/**
 * Words on their way: sent on the same stream as the events, but never stored and with no `seq`.
 * A screen shows them while a model writes, and swaps to the stored answer when the task ends.
 */
export type LiveMessage =
  | { kind: 'start' }
  | { kind: 'text' | 'answer'; delta: string }
  | { kind: 'set'; of: 'text' | 'answer'; text: string };

export interface ApproveBody {
  callId: string;
  argsHash: string;
  granted: boolean;
  note?: string;
  always?: boolean;
}
export interface ExtendBody {
  steps?: number;
  costUsd?: number;
  wallMs?: number;
}

/** GET /api/home. Lists the server has no source for (suggested questions, alerts, connected notes)
 * come back empty and the screen shows its empty state. */
export interface HomeData {
  status: {
    running: number;
    machinesUp: number | null;
    notes: number | null;
    trust: TrustLevel;
    quiet: boolean;
    time: string;
  };
  briefing: { headline: string; rest: string; stats: string[]; asks: string[] };
  satellites: { label: string }[];
  needsYou: NeedCard[];
  working: WorkItem[];
  noticed: Notice[];
  /** A notice about a connection that needs attention, shown under Needs you. */
  alert: { text: string; action: string } | null;
  brain: {
    notes: number;
    newToday: number;
    connected: { name: string; links: number }[];
  } | null;
}
export interface NeedCard {
  taskId: string;
  kind: string;
  title: string;
  detail: string;
  /** Set when the card is an approval: the buttons act on this call. */
  approval?: { callId: string; argsHash: string; approve: string; decline: string };
  review?: string;
  others?: number;
  waiting?: string;
}
export interface WorkItem {
  taskId: string;
  title: string;
  state: string;
  done: number;
  total: number;
  line: string;
}
export interface Notice {
  at: string;
  text: string;
}

// ---- Added in package 6.3 group A. Types the server does not send yet are marked "mock only".

/** Mock only: what an approval dialog shows beyond the plain preview. */
export interface ApprovalDetail {
  title: string;
  headers?: { k: string; v: string }[];
  body?: string[];
  /** A phrase inside `body` to mark, for example a corrected figure. */
  highlight?: string;
  attachment?: string;
  effects?: { label: string; value: string }[];
  /** True when Remy can change the draft before it goes. */
  canEdit?: boolean;
}

export interface TaskPlan {
  steps: string[];
  /** Index of the step being done. */
  current: number;
}
export interface HelperView {
  name: string;
  status: string;
  note: string;
  live?: string;
  /** 0 to 1 */
  progress: number;
}
export interface Making {
  title: string;
  sub: string;
  paragraphs: string[];
  rows?: string[][];
  files: { name: string; meta: string }[];
  actions: { label: string; kind: 'open' | 'send'; disabled?: boolean }[];
}
export interface TaskFailure {
  title: string;
  body: string;
  notes: string[];
  why: { lead: string; strong: string };
  actions: { label: string; kind: 'retry' | 'done' | 'link'; href?: string }[];
}
export interface BrainAnswer {
  read: string;
  headline: string;
  items: { title: string; text: string; chips: string[] }[];
  contradiction?: {
    text: string;
    left: { label: string; value: string };
    right: { label: string; value: string };
    draft: string;
  };
  footnote?: string;
  used: string;
  sources: { title: string; meta: string }[];
}

/** GET /api/review?since=24h: the overnight review. */
export interface ReviewData {
  span: string;
  headline: string;
  rest: string;
  tiles: { value: string; label: string }[];
  timeline: { at: string; title: string; tag?: string; text: string; waiting?: boolean }[];
  needs: { taskId: string; kind: string; title: string; quote: string } | null;
  awayNote: { trust: TrustLevel; text: string } | null;
}

// --- Settings, sign-in and first run (6.3 group C). `remy serve` has no routes for these yet. ---

/** GET /api/health: the one route that needs no token. */
export interface Health {
  ok: boolean;
  version: string;
}
export interface Provider {
  id: string;
  name: string;
  note: string;
  /** What the status column says, in plain words. */
  state: 'key_in_use' | 'key_saved' | 'running' | 'no_key';
}
/** The values the server keeps (web-prefs.json). PUT /api/settings takes any part of this. */
export interface ServerPrefs {
  trust: TrustLevel;
  budget: { monthly: number; perTask: number };
  /** Amounts are kept in US dollars; this is only how they are shown. */
  currency: { code: string; perUsd: number };
  remember: boolean;
  quiet: boolean;
  quietHours: { from: string; to: string };
  notifications: { approvals: boolean; finished: boolean; noticed: boolean; reviewAt: string };
  /** The voice Remy speaks with: a Fish Audio voice model id. */
  voice: { id: string };
  appearance: 'dark';
}
export type SettingsPatch = {
  [K in keyof ServerPrefs]?: ServerPrefs[K] extends object
    ? Partial<ServerPrefs[K]>
    : ServerPrefs[K];
} & {
  /** The folder every task may use (an absolute path, or ~/...); null goes back to an empty folder per task. */
  workspace?: string | null;
};

/** Which folder tasks work in and why (GET /api/settings). */
export interface WorkspaceInfo {
  /** The folder in use; null when each task gets its own new empty folder. */
  path: string | null;
  /** `flag`: the server was started with --workspace, so the setting cannot change it. */
  source: 'flag' | 'setting' | 'task';
  /** What is saved in Settings, even when the flag is in use. */
  saved: string | null;
}

/** GET /api/settings: what Settings shows and the person cannot change here, and the saved values
 * in `prefs` (the browser keeps a copy in the settings store and writes changes back). */
export interface SettingsData {
  prefs?: ServerPrefs;
  currency: string;
  providers: Provider[];
  models: { everyday: string; hard: string; everydayCost: string; hardCost: string };
  budget: { usedMonth: number; daysLeft: number };
  notes: number;
  /** Whether the server has a voice key. Without one, spoken replies use the browser's voice. */
  voice?: { ready: boolean };
  /** The folder Remy may use. Absent on an older server. */
  workspace?: WorkspaceInfo;
  server: {
    address: string;
    lastSignIns: { at: string; where: string }[];
  };
  about: { version: string; licences: string; dataDir: string };
}

/** GET /api/location: the rough place Remy keeps. The coordinates never come back. */
export interface LocationState {
  /** "Philadelphia, Pennsylvania, US", or "near 39.95, -75.16" when no name was found; null when not set. */
  place: string | null;
  /** When it was set (ISO). */
  setAt: string | null;
  /** The person said no or turned it off: the chat does not ask again until Settings turns it on. */
  declined: boolean;
}
/** One provider offered for the model key, from GET /api/setup/model. Cheapest first. */
export interface ModelChoice {
  id: string;
  label: string;
  /** The model Remy uses with it. */
  model: string;
  note: string;
  needsKey: boolean;
  /** Where to get a key, without the scheme. */
  keyUrl?: string;
}
/** GET /api/setup/model: whether Remy has a model, and what can be set up. Never holds a key. */
export interface ModelSetup {
  ready: boolean;
  current: { provider: string | null; label: string | null; model: string } | null;
  choices: ModelChoice[];
}
/** POST /api/setup/model, when the key passed a real request and was saved. */
export interface ModelSaved {
  ok: true;
  current: { provider: string; label: string; model: string };
  /** Where the key went, in words: "in the macOS Keychain on this computer". */
  saved: string;
}

/** Everything the screens may ask of the server. Components use this and nothing else. */
// ---- Browser ----
/** Remy's own browser, from GET /api/browser/state. */
export interface BrowserState {
  open: boolean;
  url?: string;
  title?: string;
}

/** One service Remy can search, read pages or browse with. `key` says where its key is, never what it is. */
export interface SearchService {
  id: string;
  label: string;
  key: 'env' | 'keychain' | 'file' | 'none';
  kind: 'search' | 'reader' | 'browser';
  note?: string;
}
/** GET /api/search: which service answers web search now, and the choices. */
export interface SearchStatus {
  chosen: string | null;
  why?: string;
  step?: string;
  order: string[];
  services: SearchService[];
  /** REMY_SEARCH or remy.config.json: it beats the saved choice. */
  override: string | null;
  /** The service the person chose in Settings; null is automatic. */
  prefer?: string | null;
}
export interface SearchTestResult {
  ok: boolean;
  ms: number;
  titles: string[];
  error?: string;
}

export interface RemyApi {
  readonly kind: 'mock' | 'http';
  browserState(): Promise<BrowserState>;
  /** An object URL for the current frame (the caller revokes it), or null when nothing is open. */
  browserFrame(): Promise<string | null>;
  listTasks(q?: { status?: TaskStatus; limit?: number }): Promise<TaskListItem[]>;
  startTask(prompt: string, trust?: TrustLevel): Promise<{ taskId: string }>;
  getTask(id: string): Promise<TaskView>;
  /** Replays the task's events, then follows new ones. Resolves when the task ends or `signal` aborts. */
  streamTask(
    id: string,
    onEvent: (e: StreamEvent) => void,
    /** `onOpen` runs once the connection is up, so a caller knows the stream (not a poll) is carrying updates. */
    opts?: {
      lastEventId?: number;
      signal?: AbortSignal;
      onOpen?: () => void;
      /** Words on their way (see `LiveMessage`); a server that sends none just never calls it. */
      onLive?: (m: LiveMessage) => void;
    },
  ): Promise<void>;
  /** The files a task wrote in its workspace and that are still there. */
  taskFiles(id: string): Promise<TaskFile[]>;
  /** One of them, to save. Goes through the sign-in, so it cannot be a plain link. */
  downloadTaskFile(id: string, path: string): Promise<{ blob: Blob; name: string }>;
  approve(id: string, body: ApproveBody): Promise<void>;
  answer(id: string, answer: string): Promise<void>;
  cancel(id: string): Promise<void>;
  extend(id: string, body?: ExtendBody): Promise<void>;
  /** Picks up a task the server is not running and carries on from its events. */
  resume(id: string): Promise<void>;
  settings(): Promise<SettingsData>;
  /**
   * Audio for a short piece of text, in Remy's voice (POST /api/voice/speak). Rejects with an
   * ApiError whose status says why (503: no voice key). Not on the mock, which has no voice.
   */
  speakAudio?(text: string, signal?: AbortSignal): Promise<Blob>;
  /** The rough location Remy keeps (GET /api/location). Absent on an older server and on the mock's older paths. */
  location?(): Promise<LocationState>;
  /** Saves a position (rounded to two decimals here and on the server); the server names the place. */
  setLocation?(lat: number, lon: number): Promise<LocationState>;
  /** The person refused the browser's question: do not ask again. */
  declineLocation?(): Promise<LocationState>;
  /** Turns location off and deletes the place. */
  clearLocation?(): Promise<LocationState>;
  /** Saves some of the values in `ServerPrefs`. Rejects with a message safe to show. */
  updateSettings(patch: SettingsPatch): Promise<void>;
  /** Web search status and choices (GET /api/search). Absent on an older server. */
  searchStatus?(): Promise<SearchStatus>;
  /** Saves which service to prefer; 'auto' goes back to the first service with a key. */
  setSearchPrefer?(prefer: string): Promise<SearchStatus>;
  /** Runs one real search through a service that has a key. */
  testSearchService?(id: string): Promise<SearchTestResult>;
  /** Saves a key for a search service where the terminal's `remy search key` would. Never read back. */
  saveSearchKey?(id: string, key: string): Promise<void>;
  health(): Promise<Health>;
  /** Resolves when `token` is accepted; rejects with a message safe to show. Does not store the token. */
  testToken(token: string): Promise<{ running: number }>;
  /** Trades a one-time sign-in code for a session token; rejects with a message safe to show. Stores nothing. */
  exchangeCode(code: string): Promise<{ token: string }>;
  /** `confirm` is the note count the person was shown; the server refuses if it has changed. */
  deleteNotes(confirm: number): Promise<{ deleted: number }>;
  rotateToken(): Promise<{ token: string }>;
  testModels(): Promise<{ ok: boolean; detail: string }>;
  /** Whether Remy has a model, and the short list to set one up. Absent on an older server. */
  modelSetup?(): Promise<ModelSetup>;
  /**
   * Checks a key with one small real request, saves it on the machine that runs Remy and starts using
   * it. The key goes up once and never comes back. Rejects with a plain sentence.
   */
  saveModelKey?(provider: string, key: string): Promise<ModelSaved>;
  /** Asks the server for a test notification; `detail` says honestly what was sent. */
  sendTestNotification(): Promise<{ detail?: string }>;
  home(): Promise<HomeData>;
  review(since?: string): Promise<ReviewData>;
  /** No server route yet: marks a stopped task as done after the person checked by hand. */
  markDone(id: string): Promise<void>;
  // Connections, skills, schedules and the brain (package 6.3 group B). `remy serve` serves all of
  // these except `signInApp` and `resolveSuggestion`, which only the mock answers.
  connections(): Promise<ConnectionsData>;
  setPermission(appId: string, permissionId: string, on: boolean): Promise<void>;
  /** Tools allowed for good, and taking one back (it asks again from then on). */
  standingApprovals(): Promise<ApprovalsData>;
  removeStandingApproval(tool: string): Promise<void>;
  disconnectApp(appId: string): Promise<void>;
  removeMachine(name: string): Promise<void>;
  /** Starts the app's browser sign-in and returns the link to open on the machine running Remy. */
  signInApp(appId: string): Promise<{ url: string; note?: string }>;
  appCatalog(): Promise<CatalogApp[]>;
  /** What the official registry has for these words. Read-only: it adds nothing. */
  searchApps(query: string): Promise<RegistrySearch>;
  connectApp(appId: string, level: PermissionLevel): Promise<void>;
  /** Adds a remote MCP server by https address (public addresses only). */
  connectAddress(input: { name: string; url: string }): Promise<{
    id: string;
    status: string;
    note?: string;
  }>;
  testMachine(input: MachineInput): Promise<MachineTest>;
  addMachine(input: MachineInput): Promise<void>;
  skills(): Promise<SkillsData>;
  /** One skill, with its text. */
  skill(name: string): Promise<SkillDetail>;
  /** Rewrites the text of one of yours (a built-in cannot change). */
  updateSkill(name: string, input: { body: string; description?: string }): Promise<void>;
  /** Deletes one of yours. */
  removeSkill(name: string): Promise<void>;
  setSkillEnabled(name: string, enabled: boolean): Promise<void>;
  /** Starts a task that uses the skill; `detail` says what to do it on, so it need not ask. */
  runSkill(name: string, detail?: string): Promise<{ taskId: string }>;
  resolveSuggestion(accept: boolean): Promise<void>;
  /** Skills from skills.sh or ready-made bots from botdirectory.ai. Read-only: it installs nothing. */
  searchSkillDirectory(
    q: string,
    from: 'skills' | 'bots',
  ): Promise<{ results: DirectoryResult[]; note: string }>;
  /** Saves one directory result as a skill, as text at a fixed version. */
  installFromDirectory(source: DirectoryResult['source'], id: string): Promise<SkillItem>;
  schedules(): Promise<SchedulesData>;
  setScheduleEnabled(id: string, enabled: boolean): Promise<void>;
  runScheduleNow(id: string): Promise<{ taskId: string }>;
  setWebhookEnabled(id: string, enabled: boolean): Promise<void>;
  addWebhook(input: { name: string; prompt: string }): Promise<Webhook>;
  /** Calls a hook as an outside sender would, but with you here to watch. `data` is the payload. */
  testWebhook(name: string, data?: string): Promise<{ taskId: string }>;
  /** A token that opens only this hook. Returned once; only its hash is kept. */
  makeHookToken(name: string): Promise<{ token: string }>;
  /** Back to the shared token. */
  clearHookToken(name: string): Promise<void>;
  /** A new shared token. Returned once; every sender using the old one stops working. */
  rotateWebhookToken(): Promise<{ token: string }>;
  /** Starts the webhook listener in the serve process (needs hooks on and at least one hook). */
  startWebhookListener(): Promise<void>;
  stopWebhookListener(): Promise<void>;
  removeWebhook(name: string): Promise<void>;
  createSchedule(input: NewScheduleInput): Promise<{ id: string }>;
  brain(): Promise<BrainData>;
  updateNote(id: string, body: string): Promise<void>;
  deleteNote(id: string): Promise<void>;
  /** Saves a note the person wrote. `status` says whether it was new or already known. */
  addNote(
    text: string,
    kind: 'person' | 'fact' | 'how-to',
  ): Promise<{ status: NoteSaveStatus; note: BrainNote }>;
  // Chats (`GET /api/chats` and the routes beside it).
  listChats(): Promise<ChatSummary[]>;
  getChat(id: string): Promise<ChatView>;
  /** Sends a message; without `chatId` a new chat is made from it. */
  sendMessage(text: string, chatId?: string, trust?: TrustLevel): Promise<ChatSent>;
  renameChat(id: string, title: string): Promise<void>;
  /** Removes the chat only; its jobs stay in Activity. */
  deleteChat(id: string): Promise<void>;
}

// ---- Chats ----
export type ChatState = 'working' | 'waiting' | 'resting';
export interface ChatSummary {
  id: string;
  title: string;
  /** ISO time of the last message. */
  updatedAt: string;
  preview: string;
  state: ChatState;
}
export type ChatTurnState = 'working' | 'waiting' | 'done' | 'failed' | 'stopped';
export interface ChatTurn {
  taskId: string;
  prompt: string;
  state: ChatTurnState;
  /** Set once the turn has finished. */
  answer?: string;
  /** ISO time the turn started. */
  at: string;
}
export interface ChatView {
  id: string;
  title: string;
  turns: ChatTurn[];
}
/** A file a task wrote. `path` is relative to the task's workspace. */
export interface TaskFile {
  path: string;
  name: string;
  size: number;
}
export interface ChatSent {
  chatId: string;
  taskId: string;
}

// ---- Connections ----
export type AppStatus = 'connected' | 'needs_signin' | 'not_connected';
export type PermissionLevel = 'read' | 'draft' | 'act';
export interface AppPermission {
  id: string;
  label: string;
  detail: string;
  on: boolean;
}
export interface ConnectedApp {
  id: string;
  name: string;
  blurb: string;
  status: AppStatus;
  /** Extra words after the status, for example "read only". */
  statusNote?: string;
  permissions: AppPermission[];
  /** What Remy does with text that comes in through this app. */
  untrusted: string;
}
export interface Machine {
  name: string;
  detail: string;
  /** `unchecked` until the person runs a test: a list never makes an ssh call. */
  status: 'reachable' | 'unreachable' | 'unchecked';
}
export interface ConnectionsData {
  apps: ConnectedApp[];
  machines: Machine[];
}
/** One tool allowed for good ("always allow"). */
export interface StandingApproval {
  tool: string;
  /** When it was allowed, ISO, when known. */
  since?: string;
}
/** GET /api/approvals. */
export interface ApprovalsData {
  entries: StandingApproval[];
  /** Set when the saved file was damaged or partly unreadable: what was skipped and what to do. */
  note?: string;
}
export interface CatalogApp {
  id: string;
  name: string;
  blurb: string;
  spendsMoney?: boolean;
  levels: { id: PermissionLevel; label: string; detail: string }[];
  /** Connecting it opens the app's own sign-in page. Absent on an older server. */
  signsIn?: boolean;
}
/** One app from the official registry, as the web app shows it. */
export interface RegistryApp {
  /** The registry's own name, e.g. `app.linear/linear`. */
  name: string;
  title: string;
  description: string;
  version: string;
  /** `remote` is a hosted address; `package` is a program this machine runs. */
  kind: 'remote' | 'package';
  /** The address, or the command line, that would be added. */
  where: string;
  /** The exact command that adds it, for the person to run in their terminal. */
  command: string;
  /** An https image the server already vetted, when the record has one. */
  icon?: string;
}
export interface RegistrySearch {
  apps: RegistryApp[];
  /** Why adding one happens in the terminal, not here. */
  note: string;
}
export interface MachineInput {
  name: string;
  host: string;
  port: number;
  user: string;
  /** A key file path, or empty for the key Remy makes for this machine. */
  keyPath: string;
}
export interface MachineTest {
  ok: boolean;
  lines: string[];
}

// ---- Skills ----
export interface SkillItem {
  name: string;
  blurb: string;
  source: 'yours' | 'learned' | 'builtin';
  enabled: boolean;
  used: number;
  lastRun: string | null;
  /** For a learned skill: where it came from, in words. */
  origin: string | null;
  steps: { title: string; detail: string }[];
  why: string | null;
}
/** One result from a public directory of skills or bots. */
export interface DirectoryResult {
  source: 'skills.sh' | 'botdirectory';
  id: string;
  name: string;
  description: string;
  detail: string;
  url: string;
  /** For a bot: the start of its prompt, so the person can read what they would install. */
  preview?: string;
}
export interface SkillsData {
  skills: SkillItem[];
  suggestion: { text: string } | null;
}
/** GET /api/skills/:name: one skill with the text that can be edited. */
export interface SkillDetail extends SkillItem {
  body: string;
  tools: string[];
  connections: string[];
}

// ---- Schedules ----
export interface ScheduleItem {
  id: string;
  title: string;
  detail: string;
  when: string;
  /** "next in 4 days · last ok", or why it is paused. */
  next: string;
  enabled: boolean;
  /** Set when the schedule is stopped by something to fix. */
  fix?: { label: string; href: string };
}
export interface Webhook {
  id: string;
  name: string;
  url: string;
  detail: string;
  enabled: boolean;
  /** It has a token of its own, so the shared token does not open it. */
  ownToken?: boolean;
}
export interface SchedulesData {
  schedules: ScheduleItem[];
  timeline: { at: string; title: string; note?: string; soon?: boolean }[];
  webhooks: Webhook[];
  webhooksNote: string;
  /** The webhook listener in the serve process (the daemon may hold the port instead). */
  listener: { listening: boolean; host: string; port: number };
  away: string;
  /** For the new-schedule form. */
  runsOn: string[];
  /** The server's time zone: schedule times are read on its clock. Absent on an older server. */
  timeZone?: string;
  policy: { trust: TrustLevel; stopAbove: string };
}
export interface NewScheduleInput {
  prompt: string;
  /** A phrase the scheduler reads, like "every Monday at 08:30", on the server's clock. */
  when: string;
  /** Kept for older callers; the server reads a time on its own clock and runs on this machine. */
  timezone?: string;
  runsOn?: string;
}

// ---- Brain ----
export type NoteKind = 'person' | 'project' | 'how-to' | 'fact';
/** What saving a note did: it was new, added to one Remy had, or already known. */
export type NoteSaveStatus = 'added' | 'merged' | 'exists';
export interface BrainNote {
  id: string;
  title: string;
  kind: NoteKind;
  body: string;
  /** Ids of the notes it links to (both ways are drawn). */
  links: string[];
  linkCount: number;
  origin: string;
  /** Place in the graph, 0 to 100 each way. */
  x: number;
  y: number;
}
export interface BrainData {
  total: number;
  newToday: number;
  counts: Record<NoteKind, number>;
  notes: BrainNote[];
  selected: string;
}
