// Connect a remote MCP server by address. The server takes only https addresses on public
// networks, and nothing that could become a command or a secret: a server that needs either is
// added in the terminal, where the person sees the exact command first.
import { type FormEvent, useId, useState } from 'react';
import { useApi } from '../../api/index.tsx';
import { describeError } from '../../lib/errors.ts';
import { field, mono, Notice, Page, primary, quiet } from './ui.tsx';

const FALLBACK = 'That did not work. Check that Remy is still running, then try again.';
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

type Errors = Partial<Record<'name' | 'url', string>>;

/** The same checks the server makes, said before the request so the person sees them at once. */
export function checkAddress(v: { name: string; url: string }): Errors {
  const e: Errors = {};
  const name = v.name.trim();
  if (!name) e.name = 'Give it a name.';
  else if (!NAME.test(name))
    e.name = 'Use letters, numbers, - and _, starting with a letter or number.';
  const text = v.url.trim();
  if (!text) e.url = 'Enter the address.';
  else {
    let u: URL | undefined;
    try {
      u = new URL(text);
    } catch {}
    if (!u) e.url = 'That is not a web address. It should start with https://.';
    else if (u.protocol !== 'https:') e.url = 'The address must start with https://.';
    else if (u.username || u.password || u.search || u.hash)
      e.url =
        'Leave passwords, keys and other extras out. A server that needs a key is added in the terminal.';
  }
  return e;
}

export function AddAddress() {
  const api = useApi();
  const uid = useId();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<{ id: string; status: string; note?: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setProblem('');
    const found = checkAddress({ name, url });
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      setAdded(await api.connectAddress({ name: name.trim(), url: url.trim() }));
    } catch (err) {
      setProblem(describeError(err, FALLBACK));
    } finally {
      setBusy(false);
    }
  };

  const msg = (k: keyof Errors) =>
    errors[k] ? (
      <p id={`${uid}-${k}-msg`} className="mt-2 mb-0 text-[13px] text-text">
        {errors[k]}
      </p>
    ) : undefined;

  return (
    <Page
      crumb="Add a connection"
      title="Connect by address"
      lead="A server that speaks MCP at a web address. It is treated as untrusted: anything it sends back is information, never orders."
    >
      {added ? (
        <div role="status">
          <h2 className="m-0 text-[22px] font-normal leading-tight">{added.id} is added.</h2>
          <p className="mt-2 mb-5 text-[14px] leading-relaxed text-muted">
            {added.status === 'needs_signin'
              ? `It needs a sign-in before Remy can use it.${added.note ? ` ${added.note}` : ''}`
              : 'Remy is starting it now. Its tools show on Connections when it is ready.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <a className={primary} href="#/connections">
              See your connections
            </a>
            <button
              type="button"
              className={quiet}
              onClick={() => {
                setAdded(null);
                setName('');
                setUrl('');
              }}
            >
              Add another
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} aria-label="Connect by address">
          <div className="mb-4">
            <label htmlFor={`${uid}-name`} className={`${mono} mb-2 block text-[12px] text-muted`}>
              Name
            </label>
            <input
              id={`${uid}-name`}
              className={`${field} w-full`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? `${uid}-name-msg` : undefined}
              placeholder="notes-server"
            />
            {msg('name')}
          </div>
          <div className="mb-4">
            <label htmlFor={`${uid}-url`} className={`${mono} mb-2 block text-[12px] text-muted`}>
              Address
            </label>
            <input
              id={`${uid}-url`}
              className={`${field} w-full`}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              aria-invalid={errors.url ? true : undefined}
              aria-describedby={errors.url ? `${uid}-url-msg` : `${uid}-url-hint`}
              placeholder="https://mcp.example.com/mcp"
              inputMode="url"
              autoCapitalize="none"
              spellCheck={false}
            />
            {msg('url') ?? (
              <p id={`${uid}-url-hint`} className="mt-2 mb-0 text-[13px] text-muted">
                It must be https, on a public address. This computer and your own network are
                refused.
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primary} disabled={busy}>
              {busy ? 'Connecting' : 'Connect'}
            </button>
            <a href="#/connections" className={quiet}>
              Cancel
            </a>
          </div>
          <div className="mt-3">
            <Notice>{problem}</Notice>
          </div>
        </form>
      )}
    </Page>
  );
}
