// `remy search`: which route answers web search and why, `remy search key <service>` to save a
// key in the Keychain, `remy search test [<service>]` to run one real search. A key is never printed.
import { type Exec, keychainOff } from './credentials.ts';
import {
  describeOrder,
  type KeyRoute,
  type KeySource,
  makeService,
  type Route,
  routeLabel,
  SERVICES,
  type SearchPlan,
} from './search.ts';
import { EXTRA_KEYS, isExtraKey, saveServiceKey } from './service-keys.ts';

export const TEST_QUERY = 'current Node.js LTS release';

export interface SearchCommandContext {
  rest: string[];
  keyStdin: boolean;
  env: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  /** REMY_HOME, where a machine key is saved off macOS. */
  home?: string;
  isTTY: boolean;
  out: (text: string) => void;
  plan: SearchPlan;
  sources: Record<KeyRoute, KeySource>;
  /** Extra lines for the status: page readers and the cloud browser. */
  extra?: string[];
  readStdin?: (() => Promise<string>) | undefined;
  askSecret?: ((question: string) => Promise<string | null>) | undefined;
  exec?: Exec;
  /** Overrides the service call (tests). */
  makeProvider?: typeof makeService;
  now?: () => number;
}

const ids = Object.keys(SERVICES) as KeyRoute[];
const isService = (v: string | undefined): v is KeyRoute => !!v && (ids as string[]).includes(v);
const where = (r: KeyRoute, src: KeySource) =>
  src === 'env' ? `env (${SERVICES[r].env})` : src === 'keychain' ? 'Keychain' : 'none';

function status(c: SearchCommandContext): string[] {
  const p = c.plan;
  const lines: string[] = [];
  if (p.off) lines.push('Search is off (REMY_SEARCH=off).');
  else if (!p.chosen) {
    lines.push(`Search is off: ${p.why ?? 'no route works here'}.`);
    if (p.step) lines.push(`Next step: ${p.step}`);
  } else {
    const why = p.override
      ? 'REMY_SEARCH or remy.config.json picked it'
      : p.preferred
        ? 'your saved choice in Settings'
        : p.chosen in SERVICES
          ? 'the first service with a key'
          : 'no service key is set';
    lines.push(`Web search uses ${routeLabel(p.chosen)}: ${why}.`);
    if (p.order.length > 1) lines.push(`Order: ${describeOrder(p.order)}.`);
    if (p.step) lines.push(`Next step: ${p.step}`);
  }
  lines.push('', 'Services, in the order they are tried:');
  for (const r of ids)
    lines.push(`  ${r.padEnd(11)} ${SERVICES[r].label.padEnd(12)} key: ${where(r, c.sources[r])}`);
  if (c.extra?.length) lines.push('', 'Page readers and cloud browser:', ...c.extra);
  lines.push(
    '',
    'Save a key with remy search key <id> (a service above, or firecrawl, cloudflare, cloudflare-account, steel, browserbase, browserbase-project, boat). Check a search service with remy search test <service>.',
  );
  return lines;
}

async function saveKey(c: SearchCommandContext, id: string | undefined): Promise<number> {
  const extra = isExtraKey(id) ? EXTRA_KEYS[id] : undefined;
  if (!extra && (!isService(id) || id === 'searxng'))
    throw new Error(
      `Usage: remy search key <id>. Search services: ${ids.filter((i) => i !== 'searxng').join(', ')}. Page readers and browsers: ${Object.keys(EXTRA_KEYS).join(', ')}.`,
    );
  const target = extra ?? SERVICES[id as KeyRoute];
  const platform = c.platform ?? process.platform;
  const fileKey = platform !== 'darwin' && (id === 'instabox' || id === 'boat') && c.home;
  if (!fileKey && (platform !== 'darwin' || keychainOff(c.env, Boolean(c.exec)))) {
    c.out(`The Keychain is not used here. Set ${target.env} in the environment instead.\n`);
    return 1;
  }
  let value: string | null | undefined;
  if (c.keyStdin || !c.isTTY) value = (await c.readStdin?.()) ?? '';
  else if (c.askSecret) value = await c.askSecret(`${target.label} (hidden): `);
  else
    throw new Error('Run this in a terminal, or pipe the key: remy search key <id> --key-stdin.');
  value = value?.trim();
  if (!value) throw new Error('No key was given. Nothing was saved.');
  const store = saveServiceKey(id as string, value, {
    env: c.env,
    home: c.home ?? '',
    platform,
    exec: c.exec,
  });
  if (store === 'file') {
    c.out(`Saved the ${target.label} in a private file on this computer.\n`);
    return 0;
  }
  c.out(
    extra
      ? `Saved the ${extra.label} in the Keychain. It ${extra.use}. Check it with remy search.\n`
      : `Saved the ${target.label} key in the Keychain. Check it with remy search test ${id}.\n`,
  );
  return 0;
}

async function test(c: SearchCommandContext, id: string | undefined): Promise<number> {
  let route: Route | undefined;
  if (id) {
    if (!isService(id)) throw new Error(`Unknown service "${id}". Services: ${ids.join(', ')}.`);
    route = id;
  } else route = c.plan.chosen;
  if (!route || !(route in SERVICES))
    throw new Error(
      `Name a service to test: remy search test <service>. Services: ${ids.join(', ')}.`,
    );
  const svc = route as KeyRoute;
  if (c.sources[svc] === 'none')
    throw new Error(
      svc === 'searxng'
        ? `SearXNG needs SEARXNG_URL, which is not set.`
        : `No ${SERVICES[svc].label} key found. Run remy search key ${svc} or set ${SERVICES[svc].env}.`,
    );
  const now = c.now ?? Date.now;
  const t0 = now();
  const results = await (c.makeProvider ?? makeService)(svc, c.env).search(TEST_QUERY, 3);
  const ms = now() - t0;
  if (results.length === 0) {
    c.out(`${SERVICES[svc].label} answered in ${ms} ms with no results.\n`);
    return 1;
  }
  c.out(`${SERVICES[svc].label} answered in ${ms} ms:\n`);
  results.slice(0, 3).forEach((r, i) => {
    c.out(`${i + 1}. ${r.title || '(no title)'}\n   ${r.url}\n`);
  });
  return 0;
}

export async function searchCommand(c: SearchCommandContext): Promise<number> {
  const [sub, id] = c.rest;
  if (!sub) {
    c.out(`${status(c).join('\n')}\n`);
    return 0;
  }
  if (sub === 'key') return saveKey(c, id);
  if (sub === 'test') return test(c, id);
  throw new Error('Use remy search, remy search key <id> or remy search test [<service>].');
}
