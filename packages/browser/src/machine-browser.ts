/**
 * A browser on one of the person's cloud machines (InstaBox, Boat). Remy starts Chrome there with
 * its own profile, which is kept, so sign-ins last between tasks. Chrome's control port stays on
 * the machine; a small relay passes one kind of request to it, through the service's private
 * address for a port.
 */
import type { RemoteSessionProvider } from './remote.ts';

/** What this needs from a machine. The computer providers in `@remy/tools` fit it. */
export interface BrowserMachine {
  run(
    command: string,
    opts: { timeoutMs: number },
  ): Promise<{ exitCode: number; stdout: string; stderr: string; timedOut?: boolean }>;
  ports: {
    listenOn: '127.0.0.1' | '0.0.0.0';
    open(
      port: number,
    ): Promise<{ url: string; headers: Record<string, string>; secrets: string[] }>;
    close(port: number): Promise<void>;
    viewerUrl?: string;
  };
}

export interface MachineBrowserOptions {
  /** `InstaBox` or `Boat`. */
  service: string;
  machine: BrowserMachine;
  relayPort?: number;
}

const START_TIMEOUT_MS = 90_000;
const STOP_TIMEOUT_MS = 30_000;

/**
 * Runs in the machine. It accepts only the upgrade to the browser's own address, which carries an
 * unguessable id, and only without an Origin header, so no web page can use it. Chrome refuses a
 * request for any host name but its own, so the relay rewrites that header.
 */
const RELAY = `const net = require('net');
const [host, port, chrome] = process.argv.slice(2);
net.createServer((client) => {
  let seen = Buffer.alloc(0);
  const slow = setTimeout(() => client.destroy(), 10000);
  client.on('error', () => {});
  const read = (chunk) => {
    seen = Buffer.concat([seen, chunk]);
    const end = seen.indexOf('\\r\\n\\r\\n');
    if (end < 0) return seen.length > 16384 ? client.destroy() : undefined;
    client.removeListener('data', read);
    client.pause();
    clearTimeout(slow);
    const lines = seen.subarray(0, end).toString('latin1').split('\\r\\n');
    const allowed = /^GET \\/devtools\\/browser\\/[\\w-]+ HTTP\\/1\\.1$/.test(lines[0])
      && lines.some((l) => /^upgrade:\\s*websocket$/i.test(l))
      && !lines.some((l) => /^origin:/i.test(l));
    if (!allowed) return client.end('HTTP/1.1 403 Forbidden\\r\\nContent-Length: 0\\r\\nConnection: close\\r\\n\\r\\n');
    const head = lines.filter((l) => !/^host:/i.test(l)).concat('Host: localhost').join('\\r\\n');
    const up = net.connect(Number(chrome), '127.0.0.1', () => {
      up.write(head + '\\r\\n\\r\\n');
      up.write(seen.subarray(end + 4));
      client.pipe(up);
      up.pipe(client);
      client.resume();
    });
    up.on('error', () => client.destroy());
    up.on('close', () => client.destroy());
    client.on('close', () => up.destroy());
  };
  client.on('data', read);
}).listen(Number(port), host);
`;

const stopScript = `D="$HOME/.remy-browser"
for f in "$D/relay.pid" "$D/chrome.pid"; do
  [ -f "$f" ] || continue
  P=$(cat "$f"); kill "$P" 2>/dev/null
  i=0; while kill -0 "$P" 2>/dev/null && [ $i -lt 50 ]; do sleep 0.2; i=$((i+1)); done
  rm -f "$f"
done`;

/**
 * Starts Remy's own Chrome (if it is not up) and a fresh relay, then prints the browser's address.
 * Chrome picks a free port and writes it in Remy's profile, so another browser on the same
 * machine is never mistaken for this one.
 */
export function startScript(listenOn: string, relayPort: number): string {
  return `D="$HOME/.remy-browser"
A="$D/profile/DevToolsActivePort"
mkdir -p "$D/profile" && chmod 700 "$D"
cat > "$D/relay.js" <<'REMY_RELAY'
${RELAY}REMY_RELAY
up() { [ -f "$D/chrome.pid" ] && kill -0 "$(cat "$D/chrome.pid")" 2>/dev/null && [ -s "$A" ]; }
if ! up; then
  B="$REMY_CHROME"
  for c in chromium chromium-browser google-chrome google-chrome-stable; do
    [ -n "$B" ] || B=$(command -v "$c")
  done
  [ -n "$B" ] || { echo "no Chrome or Chromium on this machine" >&2; exit 3; }
  X=$(ls /tmp/.X11-unix 2>/dev/null | head -n 1)
  if [ -n "$X" ]; then export DISPLAY=":\${X#X}"; H=; else H=--headless=new; fi
  [ "$(id -u)" = 0 ] && H="$H --no-sandbox"
  rm -f "$A"
  nohup "$B" --remote-debugging-address=127.0.0.1 --remote-debugging-port=0 \\
    --user-data-dir="$D/profile" --no-first-run --no-default-browser-check $H about:blank \\
    >"$D/chrome.log" 2>&1 </dev/null &
  echo $! > "$D/chrome.pid"
  i=0; until up || [ $i -ge 100 ]; do sleep 0.3; i=$((i+1)); done
fi
up || { echo "Chrome did not start: $(tail -n 3 "$D/chrome.log")" >&2; exit 4; }
[ -f "$D/relay.pid" ] && kill "$(cat "$D/relay.pid")" 2>/dev/null
sleep 0.3
nohup node "$D/relay.js" ${listenOn} ${relayPort} "$(head -n 1 "$A")" >"$D/relay.log" 2>&1 </dev/null &
echo $! > "$D/relay.pid"
sleep 0.5
kill -0 "$(cat "$D/relay.pid")" || { echo "The relay did not start: $(tail -n 3 "$D/relay.log")" >&2; exit 5; }
sed -n 2p "$A"`;
}

export function createMachineBrowser(opts: MachineBrowserOptions): RemoteSessionProvider {
  const { service, machine } = opts;
  const relayPort = opts.relayPort ?? 39223;
  const where = machine.ports.viewerUrl;

  const stop = async (): Promise<void> => {
    await machine.ports.close(relayPort).catch(() => {});
    await machine.run(stopScript, { timeoutMs: STOP_TIMEOUT_MS }).catch(() => {});
  };

  return {
    id: service.toLowerCase(),
    label: service,
    notice: `Pages open in a browser on your ${service} machine, not on this computer. Sign-ins are kept on that machine.`,
    ...(where && {
      takeover: `This step needs you. Open your ${service} machine's screen at ${where}, finish it there, then ask Remy to carry on.`,
    }),
    async createSession() {
      const started = await machine.run(startScript(machine.ports.listenOn, relayPort), {
        timeoutMs: START_TIMEOUT_MS,
      });
      if (started.exitCode !== 0 || started.timedOut)
        throw new Error(
          `The browser on your ${service} machine did not start: ${started.stderr.trim().split('\n')[0] || 'no reason was given'}`,
        );
      const path = started.stdout.trim().split('\n').pop() ?? '';
      if (!path.startsWith('/devtools/browser/')) {
        await stop();
        throw new Error(`The browser on your ${service} machine answered in an unknown shape.`);
      }
      const open = await machine.ports.open(relayPort).catch(async (e: unknown) => {
        await stop();
        throw e;
      });
      const cdp = new URL(path, open.url);
      cdp.protocol = cdp.protocol === 'http:' ? 'ws:' : 'wss:';
      return {
        cdpUrl: cdp.href,
        sessionId: path.split('/').pop() ?? '',
        headers: open.headers,
        secrets: open.secrets,
        ...(where && { viewerUrl: where }),
        close: stop,
      };
    },
  };
}
