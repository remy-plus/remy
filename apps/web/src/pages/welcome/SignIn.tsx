// Sign in to a Remy server. The token is saved in this browser only after the server has accepted it
// in a test call, so a wrong token is never stored. Nothing here sends the token anywhere but the
// address the page was loaded from.
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { createHttpApi } from '../../api/http.ts';
import { type Health, type RemyApi, useApi } from '../../api/index.tsx';
import { AsciiMark, DotField } from '../../components/AsciiMark.tsx';
import { Logo } from '../../components/Logo.tsx';
import { buttonPrimary, field } from '../../components/ui.ts';
import { describeError } from '../../lib/errors.ts';
import { setSetting } from '../../settings.ts';

export const TOKEN_STORAGE_KEY = 'remy.token';

/** The mock answers when the page was opened with ?mock=1; otherwise the real server is asked. */
function probeFor(api: RemyApi): RemyApi {
  const demo = new URLSearchParams(window.location.search).get('mock') === '1';
  return api.kind === 'http' || demo ? api : createHttpApi({ token: () => null });
}

/**
 * The one-time code in the address, taken out of the address bar at once so it is not left in the
 * history, a screenshot or a shared link. Undefined when there is none.
 *
 * Two shapes are read: `#/s/<code>`, which `remy serve` prints now because a short link makes a
 * smaller QR code, and the older `#/sign-in?code=<code>`, so a link printed before an upgrade still
 * works.
 */
export function takeCodeFromAddress(): string | undefined {
  const hash = window.location.hash;
  const short = /^#\/s\/([^/?#]+)/.exec(hash);
  if (short) {
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}#/sign-in`,
    );
    return short[1] || undefined;
  }
  const at = hash.indexOf('?');
  if (at < 0) return undefined;
  const params = new URLSearchParams(hash.slice(at + 1));
  const code = params.get('code')?.trim();
  if (code === undefined) return undefined;
  params.delete('code');
  const rest = params.toString();
  window.history.replaceState(
    null,
    '',
    `${window.location.pathname}${window.location.search}${hash.slice(0, at)}${rest ? `?${rest}` : ''}`,
  );
  return code || undefined;
}

/**
 * Why the last one-time link failed, kept across the remount that happens when the code is taken
 * out of the address bar: the route is keyed by path, so the new path starts with fresh state.
 */
let linkProblem = '';

const reload = () => {
  window.location.hash = '#/';
  window.location.reload();
};

export function SignIn({
  probe,
  onSignedIn = reload,
}: {
  /** Which server to ask. Tests pass one; the page picks it otherwise. */
  probe?: RemyApi;
  onSignedIn?: () => void;
}) {
  const context = useApi();
  const [api] = useState(() => probe ?? probeFor(context));
  const id = useId();
  const [token, setToken] = useState('');
  const [error, setError] = useState(() => {
    const said = linkProblem;
    linkProblem = '';
    return said;
  });
  const [busy, setBusy] = useState(false);
  const [health, setHealth] = useState<Health | 'down' | null>(null);
  const [running, setRunning] = useState<number | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const linkTried = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  // A one-time link from `remy serve`: trade the code once, keep the session, drop the code.
  useEffect(() => {
    if (linkTried.current) return;
    linkTried.current = true;
    const code = takeCodeFromAddress();
    if (!code) return;
    setSigningIn(true);
    api
      .exchangeCode(code)
      .then(({ token: session }) => {
        try {
          window.localStorage.setItem(TOKEN_STORAGE_KEY, session);
        } catch {
          setError('This browser would not keep the sign-in. Allow site data, then try again.');
          return;
        }
        linkProblem = '';
        setSetting('onboarded', true);
        onSignedIn();
      })
      .catch((err) => {
        // Kept for the remount too: the code is already out of the address bar by now.
        linkProblem = describeError(
          err,
          'That sign-in link did not work. Paste your access token.',
        );
        setError(linkProblem);
      })
      .finally(() => setSigningIn(false));
  }, [api, onSignedIn]);

  useEffect(() => {
    let live = true;
    api
      .health()
      .then((h) => live && setHealth(h))
      .catch(() => live && setHealth('down'));
    return () => {
      live = false;
    };
  }, [api]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const given = token.trim();
    if (!given) {
      setError('Enter the token first.');
      input.current?.focus(); // the button that was pressed is no place to read an error from
      return;
    }
    setBusy(true);
    setError('');
    try {
      const r = await api.testToken(given);
      setRunning(r.running);
      try {
        window.localStorage.setItem(TOKEN_STORAGE_KEY, given); // only now that the server said yes
      } catch {
        setError('This browser would not keep the token. Allow site data, then try again.');
        return;
      }
      setSetting('onboarded', true);
      onSignedIn();
    } catch (err) {
      setError(
        describeError(err, 'That did not work. Check that Remy is still running, then try again.'),
      );
      input.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const host = window.location.host || 'this server';
  const secure = window.location.protocol === 'https:';
  return (
    <div className="relative grid min-h-dvh place-items-center overflow-hidden px-5 py-12">
      <DotField className="absolute inset-0 h-full w-full [mask-image:radial-gradient(ellipse_52%_52%_at_50%_46%,#000_14%,transparent_76%)] [-webkit-mask-image:radial-gradient(ellipse_52%_52%_at_50%_46%,#000_14%,transparent_76%)]" />
      <div className="relative w-full max-w-[460px]">
        <AsciiMark fallback={<Logo size="min(11px, 2.8vw)" />} />
        <h1 className="mt-10 mb-0 text-[28px] leading-tight font-medium tracking-tight">
          Sign in to your Remy.
        </h1>
        <p className="mt-2 mb-0 text-[16px] text-muted">
          Your assistant, anywhere. This one runs on your home server.
        </p>

        {/* Always in the page, so a screen reader hears the text arrive. */}
        <p role="status" className={signingIn ? 'mt-7 mb-0 text-[14px] text-muted' : 'sr-only'}>
          {signingIn && 'Signing you in.'}
        </p>
        <form onSubmit={submit} noValidate className="mt-7">
          <label htmlFor={`${id}-token`} className="font-mono block text-[12px] text-muted">
            Access token
          </label>
          <p id={`${id}-help`} className="mt-1.5 mb-0 text-[13px] leading-snug text-muted">
            Remy prints this once, when you run{' '}
            <code className="font-mono text-text">remy serve</code> on the server. On the same
            machine, or on your phone, use the sign-in link or the code it opens instead.
          </p>
          <input
            id={`${id}-token`}
            ref={input}
            type="password"
            autoComplete="current-password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error ${id}-help` : `${id}-help`}
            className={`${field} mt-2 block w-full py-3 ${error ? 'border-text' : ''}`}
          />
          {error && (
            <p id={`${id}-error`} role="alert" className="mt-2 mb-0 text-[14px] text-text">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={busy}
            className={`${buttonPrimary} mt-4 block w-full py-3.5 text-[13px]`}
          >
            Sign in
          </button>
        </form>

        <section
          aria-label="Server status"
          className="font-mono mt-6 rounded-[10px] border border-edge bg-surface px-4 py-3.5 text-[12px] leading-relaxed"
        >
          <p className="m-0 flex items-center gap-2 text-text">
            <span
              aria-hidden="true"
              className={`size-1.5 rounded-full ${health && health !== 'down' ? 'bg-signal' : 'bg-stone'}`}
            />
            {host}
          </p>
          <p aria-live="polite" className="mt-1 mb-0 text-muted">
            {health === null && 'Checking the server'}
            {health === 'down' &&
              'Remy could not be reached at this address. Check the address and that Remy is running.'}
            {health && health !== 'down' && (
              <>
                Remy {health.version}
                {running !== null && ` · ${running} ${running === 1 ? 'job' : 'jobs'} running`}
              </>
            )}
          </p>
          <p className="mt-1 mb-0 text-muted">
            {secure
              ? 'The connection is encrypted.'
              : 'The connection is not encrypted. Use it only on a network you trust.'}
          </p>
        </section>

        <p className="mt-6 mb-0 text-[14px] text-muted">
          Lost it? On the server, run{' '}
          <code className="whitespace-nowrap font-mono text-text">remy serve token --rotate</code>.
          For a new sign-in link and code, run{' '}
          <code className="whitespace-nowrap font-mono text-text">remy serve link</code>.
        </p>
        <p className="mt-4 mb-0 border-t border-edge pt-4 text-[13px] leading-relaxed text-muted">
          Your chats, notes and keys are kept on this server. To answer, Remy sends what you ask,
          and what it reads for the task, to the model you chose, and your searches to a search
          service.
        </p>
      </div>
    </div>
  );
}
