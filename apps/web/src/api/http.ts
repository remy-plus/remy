// The real adapter: fetch with a bearer token. Streaming uses fetch, not EventSource, because
// EventSource cannot send an Authorization header.

import { GENERIC, statusMessage } from '../lib/errors.ts';
import type {
  ApprovalsData,
  ApproveBody,
  BrainData,
  BrainNote,
  BrowserState,
  CatalogApp,
  ChatSent,
  ChatSummary,
  ChatView,
  ConnectionsData,
  DirectoryResult,
  ExtendBody,
  Health,
  HomeData,
  LiveMessage,
  LocationState,
  MachineInput,
  MachineTest,
  ModelSaved,
  ModelSetup,
  NoteSaveStatus,
  RegistrySearch,
  RemyApi,
  ReviewData,
  SchedulesData,
  SearchStatus,
  SearchTestResult,
  SettingsData,
  SkillDetail,
  SkillItem,
  SkillsData,
  StreamEvent,
  TaskFile,
  TaskListItem,
  TaskView,
  TrustLevel,
  Webhook,
} from './types.ts';

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/** Splits a server-sent-events stream into events. Keeps the partial tail between chunks. */
export function createSseParser(
  onEvent: (e: StreamEvent) => void,
  onLive?: (m: LiveMessage) => void,
) {
  let buffer = '';
  return (chunk: string) => {
    buffer += chunk.replaceAll('\r\n', '\n');
    for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const data = block
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart())
        .join('\n');
      if (!data) continue; // a comment, a retry hint or a keepalive
      try {
        const parsed = JSON.parse(data) as StreamEvent | { live?: LiveMessage };
        // Words on their way have a `live` field and no `seq`; they never reach the event list.
        if ('live' in parsed && parsed.live) onLive?.(parsed.live);
        else if ('seq' in parsed) onEvent(parsed);
      } catch {
        // A damaged line is skipped; the next event carries on.
      }
    }
  };
}

const NOT_YET = 'Not connected to a server yet';
const no = () => Promise.reject(new ApiError(501, NOT_YET));
/** Still mock only: the server has no route for these. */
const notAvailable = {
  // The CLI never suggests skills, so the list says `suggestion: null` and this is never called.
  resolveSuggestion: no,
} satisfies Partial<RemyApi>;

export function createHttpApi(opts: {
  token: () => string | null;
  /** Called when the server says 401, so the app can ask for a token again. */
  onUnauthorized?: () => void;
  base?: string;
  fetch?: typeof fetch;
}): RemyApi {
  const base = opts.base ?? '';
  const doFetch: typeof fetch = (...a) => (opts.fetch ?? fetch)(...a);

  async function call(path: string, init: RequestInit = {}): Promise<Response> {
    const token = opts.token();
    // With no token yet, a protected route can only answer 401: go to sign-in without asking,
    // so opening the app signed out does not fill the console with failed requests.
    if (!token && path !== '/api/health') {
      opts.onUnauthorized?.();
      throw new ApiError(401, statusMessage(401) ?? GENERIC);
    }
    const headers = new Headers(init.headers);
    if (token) headers.set('authorization', `Bearer ${token}`);
    if (init.body) headers.set('content-type', 'application/json');
    const res = await doFetch(`${base}${path}`, { ...init, headers });
    if (res.status === 401) opts.onUnauthorized?.();
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      // The server's own sentence when it sent one; otherwise the status says what happened.
      throw new ApiError(res.status, body.error ?? statusMessage(res.status) ?? GENERIC);
    }
    return res;
  }
  const json = async <T>(path: string, init?: RequestInit) =>
    (await (await call(path, init)).json()) as T;
  const post = async (path: string, body: unknown = {}) => {
    await call(path, { method: 'POST', body: JSON.stringify(body) });
  };
  const send = async (method: string, path: string, body?: unknown) => {
    await call(path, { method, ...(body !== undefined && { body: JSON.stringify(body) }) });
  };
  const machineBody = (m: MachineInput) => ({
    name: m.name,
    host: m.host,
    user: m.user,
    ...(m.port ? { port: m.port } : {}),
  });
  const machineRequest = (m: MachineInput): RequestInit => ({
    method: 'POST',
    body: JSON.stringify(machineBody(m)),
  });
  const task = (id: string) => `/api/tasks/${encodeURIComponent(id)}`;

  const api: RemyApi = {
    kind: 'http',
    async listTasks(q) {
      const p = new URLSearchParams();
      if (q?.status) p.set('status', q.status);
      if (q?.limit) p.set('limit', String(q.limit));
      const qs = p.size ? `?${p}` : '';
      return (await json<{ tasks: TaskListItem[] }>(`/api/tasks${qs}`)).tasks;
    },
    startTask: (prompt, trust?: TrustLevel) =>
      json('/api/tasks', { method: 'POST', body: JSON.stringify({ prompt, trust }) }),
    getTask: (id) => json<TaskView>(task(id)),
    async streamTask(id, onEvent, o) {
      const headers: Record<string, string> = {};
      if (o?.lastEventId) headers['last-event-id'] = String(o.lastEventId);
      const res = await call(`${task(id)}/stream`, { headers, signal: o?.signal ?? null });
      if (!res.body) return;
      o?.onOpen?.();
      const feed = createSseParser(onEvent, o?.onLive);
      const decoder = new TextDecoder();
      const reader = res.body.getReader(); // not `for await`: Safari cannot iterate a stream
      try {
        for (let r = await reader.read(); !r.done; r = await reader.read())
          feed(decoder.decode(r.value, { stream: true }));
      } catch (e) {
        if (!(e instanceof DOMException && e.name === 'AbortError')) throw e;
      }
    },
    taskFiles: async (id) => (await json<{ files: TaskFile[] }>(`${task(id)}/files`)).files,
    async downloadTaskFile(id, path) {
      const res = await call(`${task(id)}/files/download?path=${encodeURIComponent(path)}`);
      return { blob: await res.blob(), name: path.split('/').at(-1) ?? path };
    },
    approve: (id, body: ApproveBody) => post(`${task(id)}/approve`, body),
    answer: (id, answer) => post(`${task(id)}/answer`, { answer }),
    cancel: (id) => post(`${task(id)}/cancel`),
    extend: (id, body: ExtendBody = {}) => post(`${task(id)}/extend`, body),
    resume: (id) => post(`${task(id)}/resume`),
    listChats: async () => (await json<{ chats: ChatSummary[] }>('/api/chats')).chats,
    getChat: (id) => json<ChatView>(`/api/chats/${encodeURIComponent(id)}`),
    sendMessage: (text, chatId, trust) =>
      json<ChatSent>('/api/chats/messages', {
        method: 'POST',
        body: JSON.stringify({ text, ...(chatId && { chatId }), ...(trust && { trust }) }),
      }),
    renameChat: (id, title) => send('PUT', `/api/chats/${encodeURIComponent(id)}`, { title }),
    deleteChat: (id) => send('DELETE', `/api/chats/${encodeURIComponent(id)}`),
    home: () => json<HomeData>('/api/home'),
    review(since) {
      const qs = since ? `?since=${encodeURIComponent(since)}` : '';
      return json<ReviewData>(`/api/review${qs}`);
    },
    markDone: (id) => post(`${task(id)}/done`),
    // Connections, machines, skills, schedules, webhooks and the brain are served by remy serve.
    connections: () => json<ConnectionsData>('/api/connections'),
    setPermission: (appId, permissionId, on) =>
      post(`/api/connections/${encodeURIComponent(appId)}/permissions`, { permissionId, on }),
    standingApprovals: () => json<ApprovalsData>('/api/approvals'),
    // A tool name may hold '/', which stays a path separator on the server: encode each part.
    removeStandingApproval: (tool) =>
      send('DELETE', `/api/approvals/${tool.split('/').map(encodeURIComponent).join('/')}`),
    disconnectApp: (appId) => send('DELETE', `/api/connections/${encodeURIComponent(appId)}`),
    signInApp: (appId) =>
      json<{ url: string; note?: string }>(`/api/connections/${encodeURIComponent(appId)}/auth`, {
        method: 'POST',
        body: '{}',
      }),
    async appCatalog() {
      return (await json<{ apps: CatalogApp[] }>('/api/catalog')).apps;
    },
    connectApp: (catalogId, level) => post('/api/connections', { catalogId, level }),
    connectAddress: (input) =>
      json<{ id: string; status: string; note?: string }>('/api/connections', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    searchApps: (query) =>
      json<RegistrySearch>(`/api/connections/search?q=${encodeURIComponent(query)}`),
    // The key is never sent: the server uses the keys of the account Remy runs under.
    testMachine: (m) => json<MachineTest>('/api/machines/test', machineRequest(m)),
    removeMachine: (name) => send('DELETE', `/api/machines/${encodeURIComponent(name)}`),
    addMachine: (m) => post('/api/machines', machineBody(m)),
    skills: () => json<SkillsData>('/api/skills'),
    skill: (name) => json<SkillDetail>(`/api/skills/${encodeURIComponent(name)}`),
    updateSkill: (name, input) => send('PUT', `/api/skills/${encodeURIComponent(name)}`, input),
    removeSkill: (name) => send('DELETE', `/api/skills/${encodeURIComponent(name)}`),
    setSkillEnabled: (name, enabled) =>
      post(`/api/skills/${encodeURIComponent(name)}/enabled`, { enabled }),
    searchSkillDirectory: (q, from) =>
      json<{ results: DirectoryResult[]; note: string }>(
        `/api/skills/directory?q=${encodeURIComponent(q)}&from=${from}`,
      ),
    async installFromDirectory(source, id) {
      return (
        await json<{ skill: SkillItem }>('/api/skills/directory/install', {
          method: 'POST',
          body: JSON.stringify({ source, id }),
        })
      ).skill;
    },
    runSkill: (name, detail) =>
      json<{ taskId: string }>(`/api/skills/${encodeURIComponent(name)}/run`, {
        method: 'POST',
        body: JSON.stringify(detail?.trim() ? { detail } : {}),
      }),
    schedules: () => json<SchedulesData>('/api/schedules'),
    setScheduleEnabled: (id, enabled) =>
      post(`/api/schedules/${encodeURIComponent(id)}/enabled`, { enabled }),
    runScheduleNow: (id) =>
      json<{ taskId: string }>(`/api/schedules/${encodeURIComponent(id)}/run`, {
        method: 'POST',
        body: '{}',
      }),
    setWebhookEnabled: (id, enabled) =>
      post(`/api/webhooks/${encodeURIComponent(id)}/enabled`, { enabled }),
    addWebhook: (input) =>
      json<Webhook>('/api/webhooks', { method: 'POST', body: JSON.stringify(input) }),
    removeWebhook: (name) => send('DELETE', `/api/webhooks/${encodeURIComponent(name)}`),
    testWebhook: (name, data) =>
      json<{ taskId: string }>(`/api/webhooks/${encodeURIComponent(name)}/test`, {
        method: 'POST',
        body: JSON.stringify(data === undefined ? {} : { data }),
      }),
    makeHookToken: (name) =>
      json<{ token: string }>(`/api/webhooks/${encodeURIComponent(name)}/token`, {
        method: 'POST',
        body: '{}',
      }),
    clearHookToken: (name) => send('DELETE', `/api/webhooks/${encodeURIComponent(name)}/token`),
    rotateWebhookToken: () =>
      json<{ token: string }>('/api/webhooks/token/rotate', { method: 'POST', body: '{}' }),
    startWebhookListener: () => post('/api/webhooks/listener'),
    stopWebhookListener: () => send('DELETE', '/api/webhooks/listener'),
    // The server runs on this machine in its own time zone, so only the text and the phrase go.
    createSchedule: (s) =>
      json<{ id: string }>('/api/schedules', {
        method: 'POST',
        body: JSON.stringify({ prompt: s.prompt, when: s.when }),
      }),
    brain: () => json<BrainData>('/api/brain'),
    updateNote: (id, text) => send('PUT', `/api/brain/${encodeURIComponent(id)}`, { text }),
    deleteNote: (id) => send('DELETE', `/api/brain/${encodeURIComponent(id)}`),
    addNote: (text, kind) =>
      json<{ status: NoteSaveStatus; note: BrainNote }>('/api/brain', {
        method: 'POST',
        body: JSON.stringify({ text, kind }),
      }),
    ...notAvailable,
    settings: () => json<SettingsData>('/api/settings'),
    updateSettings: async (patch) => {
      await call('/api/settings', { method: 'PUT', body: JSON.stringify(patch) });
    },
    async speakAudio(text, signal) {
      const res = await call('/api/voice/speak', {
        method: 'POST',
        body: JSON.stringify({ text }),
        signal: signal ?? null,
      });
      return res.blob();
    },
    location: () => json<LocationState>('/api/location'),
    setLocation: (lat, lon) =>
      json<LocationState>('/api/location', { method: 'PUT', body: JSON.stringify({ lat, lon }) }),
    declineLocation: () =>
      json<LocationState>('/api/location/decline', { method: 'POST', body: '{}' }),
    clearLocation: () => json<LocationState>('/api/location', { method: 'DELETE' }),
    searchStatus: () => json<SearchStatus>('/api/search'),
    setSearchPrefer: (prefer) =>
      json<SearchStatus>('/api/search', { method: 'PUT', body: JSON.stringify({ prefer }) }),
    testSearchService: (id) =>
      json<SearchTestResult>('/api/search/test', { method: 'POST', body: JSON.stringify({ id }) }),
    async saveSearchKey(id, key) {
      await call('/api/search/key', { method: 'POST', body: JSON.stringify({ id, key }) });
    },
    health: () => json<Health>('/api/health'),
    browserState: () => json<BrowserState>('/api/browser/state'),
    async browserFrame() {
      const res = await call('/api/browser/frame', { cache: 'no-store' });
      if (res.status === 204) return null;
      return URL.createObjectURL(await res.blob());
    },
    async exchangeCode(code) {
      let res: Response;
      try {
        res = await doFetch(`${base}/api/session/exchange`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code }),
        });
      } catch {
        throw new Error(
          'Remy could not be reached at this address. Check the address and that Remy is running.',
        );
      }
      const body = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
      if (res.ok && typeof body.token === 'string') return { token: body.token };
      throw new Error(
        res.status === 429
          ? 'Too many tries. Wait a minute, then paste your access token.'
          : 'That sign-in link has expired or was already used. Paste your access token instead.',
      );
    },
    async testToken(token) {
      let res: Response;
      try {
        res = await doFetch(`${base}/api/tasks?limit=50`, {
          headers: { authorization: `Bearer ${token.trim()}` },
        });
      } catch {
        throw new Error(
          'Remy could not be reached at this address. Check the address and that Remy is running.',
        );
      }
      if (res.status === 401 || res.status === 403)
        throw new Error(
          'That token was not accepted. Check it for a missing character, then try again.',
        );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? 'The server did not accept that.');
      }
      const body = (await res.json().catch(() => ({}))) as { tasks?: TaskListItem[] };
      return { running: (body.tasks ?? []).filter((t) => t.status === 'running').length };
    },
    deleteNotes: (confirm) =>
      json<{ deleted: number }>('/api/notes/delete-all', {
        method: 'POST',
        body: JSON.stringify({ confirm }),
      }),
    modelSetup: () => json<ModelSetup>('/api/setup/model'),
    saveModelKey: (provider, key) =>
      json<ModelSaved>('/api/setup/model', {
        method: 'POST',
        body: JSON.stringify({ provider, ...(key && { key }) }),
      }),
    rotateToken: () => json<{ token: string }>('/api/token/rotate', { method: 'POST', body: '{}' }),
    testModels: () =>
      json<{ ok: boolean; detail: string }>('/api/models/test', { method: 'POST', body: '{}' }),
    sendTestNotification: () =>
      json<{ detail?: string }>('/api/notifications/test', { method: 'POST', body: '{}' }),
  };
  return api;
}
