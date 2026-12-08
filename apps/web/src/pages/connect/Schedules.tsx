import { type FormEvent, useId, useState } from 'react';
import { type ScheduleItem, useApi, type Webhook } from '../../api/index.tsx';
import { BrainTabs } from '../../components/BrainTabs.tsx';
import { Confirm } from '../../components/Confirm.tsx';
import { CopyCommand } from '../../components/CopyCommand.tsx';
import { describeError } from '../../lib/errors.ts';
import { clock } from '../../lib/when.ts';
import {
  Eyebrow,
  field,
  Loading,
  mono,
  Notice,
  Page,
  primary,
  quiet,
  Switch,
  Unavailable,
  useLoad,
} from './ui.tsx';

const FALLBACK = 'That did not work. Check that Remy is still running, then try again.';
const empty = 'rounded-[10px] border border-edge bg-surface px-4 py-5';
const code = `${mono} text-[13px]`;

/**
 * A change, said beside the row it changed; a started job keeps its own line at the bottom. A
 * `token` is shown once, right after it is made: only its hash is saved.
 */
type Said = { text: string; taskId?: string; id?: string; token?: string };

/** Server text like "Fridays at 16:00" said the way a person reads a clock: "Fridays at 4:00 PM". */
export function plainTime(text: string): string {
  return text.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, (_all, h: string, min: string) => {
    const d = new Date();
    d.setHours(Number(h), Number(min), 0, 0);
    return clock(d);
  });
}

/** The call a person can paste: the token is read by the shell, so it never shows in the browser. */
export const curlFor = (w: Webhook): string =>
  `curl -X POST ${w.url.replace(/^POST\s+/, '')} \\\n  -H "Authorization: Bearer $(remy webhook token)" \\\n  -H "Content-Type: application/json" \\\n  -d '{"event":"example"}'`;

/** A token just made: shown once, with the warning that it will not come back. */
function MadeToken({ token }: { token: string }) {
  return (
    <div className="mt-2">
      <p className="m-0 mb-1 text-[13px] text-muted">
        Copy it now. Only its hash is saved, so it is not shown again.
      </p>
      <pre className={`${code} m-0 overflow-x-auto rounded-[10px] border border-edge bg-bg p-3`}>
        {token}
      </pre>
    </div>
  );
}

/** The actions on one hook: a test call, its own token, and going back to the shared one. */
function HookTools({
  hook,
  onSaid,
  onChanged,
}: {
  hook: Webhook;
  onSaid: (s: Said) => void;
  /** Re-reads the list, because a hook's token changes what it says. */
  onChanged: () => Promise<void>;
}) {
  const api = useApi();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState('');
  const [busy, setBusy] = useState<'test' | 'make' | 'clear' | null>(null);

  const test = async () => {
    setBusy('test');
    try {
      const { taskId } = await api.testWebhook(hook.name, data.trim() || undefined);
      onSaid({ id: hook.id, text: 'The test job started.', taskId });
      setOpen(false);
    } catch (e) {
      onSaid({ id: hook.id, text: describeError(e, FALLBACK) });
    } finally {
      setBusy(null);
    }
  };
  const token = async (kind: 'make' | 'clear') => {
    setBusy(kind);
    try {
      if (kind === 'clear') {
        await api.clearHookToken(hook.name);
        onSaid({ id: hook.id, text: `${hook.name} uses the shared token again.` });
      } else {
        const made = await api.makeHookToken(hook.name);
        onSaid({
          id: hook.id,
          text: `A token for ${hook.name} alone.`,
          token: made.token,
        });
      }
      await onChanged();
    } catch (e) {
      onSaid({ id: hook.id, text: describeError(e, FALLBACK) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={quiet} onClick={() => setOpen((o) => !o)}>
          {open ? 'Close the test' : 'Send a test call'}
        </button>
        {hook.ownToken ? (
          <button
            type="button"
            className={quiet}
            disabled={busy !== null}
            onClick={() => token('clear')}
          >
            Use the shared token again
          </button>
        ) : (
          <button
            type="button"
            className={quiet}
            disabled={busy !== null}
            onClick={() => token('make')}
          >
            Make a token for this hook
          </button>
        )}
      </div>
      {open && (
        <form
          className="mt-3 rounded-[10px] border border-edge bg-bg p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void test();
          }}
        >
          <label htmlFor={uid} className="block text-[14px] font-medium">
            What the sender would send (optional)
          </label>
          <p className="mt-1 mb-2 text-[13px] text-muted">
            Text or JSON, treated as untrusted data, exactly as a real call's payload is.
          </p>
          <input
            id={uid}
            className={`${field} w-full`}
            value={data}
            onChange={(e) => setData(e.target.value)}
            placeholder='{"event":"example"}'
          />
          <button type="submit" className={`${primary} mt-3`} disabled={busy !== null}>
            {busy === 'test' ? 'Sending' : 'Send the test call'}
          </button>
        </form>
      )}
    </>
  );
}

function NewWebhook({
  onCreated,
  onClose,
}: {
  onCreated: () => Promise<void>;
  onClose: () => void;
}) {
  const api = useApi();
  const uid = useId();
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [problem, setProblem] = useState('');
  const [made, setMade] = useState<Webhook | null>(null);
  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    setProblem('');
    if (!name.trim()) return setProblem('Give the webhook a name.');
    if (!prompt.trim()) return setProblem('Say what Remy should do with each call.');
    try {
      const hook = await api.addWebhook({ name: name.trim(), prompt: prompt.trim() });
      setMade(hook);
      await onCreated();
    } catch (e) {
      setProblem(describeError(e, FALLBACK));
    }
  };
  if (made)
    return (
      <div role="status" className="mb-3 rounded-[10px] border border-edge bg-surface p-4">
        <p className="m-0 text-[16px] font-medium">The webhook {made.name} is created.</p>
        <p className="mt-2 mb-2 text-[14px] leading-relaxed text-muted">
          Send a call to this address to start a job:
        </p>
        <p className={`${mono} m-0 mb-2 text-[13px] break-all`}>{made.url}</p>
        <pre
          className={`${code} m-0 mb-3 overflow-x-auto rounded-[10px] border border-edge bg-bg p-3`}
        >
          {curlFor(made)}
        </pre>
        <p className="mt-0 mb-3 text-[14px] leading-relaxed text-muted">
          The command reads your token from the terminal, so it is never shown here.
          {!made.enabled &&
            ' Webhooks are off for now, so calls do nothing until you turn them on with the switch below.'}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {/* CopyCommand takes no size, so its button is set to Done's height and padding here. */}
          <span className="inline-flex [&>button]:min-h-10 [&>button]:px-4 [&>button]:text-[14px]">
            <CopyCommand command={curlFor(made)} title={made.name} what="call" />
          </span>
          <button type="button" className={`${quiet} min-h-10`} onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    );
  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label="New webhook"
      className="mb-3 rounded-[10px] border border-edge bg-surface p-4"
    >
      <label htmlFor={`${uid}-name`} className={`${mono} mb-2 block text-[12px] text-muted`}>
        Name
      </label>
      <input
        id={`${uid}-name`}
        className={`${field} ${mono} text-[14px]`}
        placeholder="deploys"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <p className="mt-2 mb-4 text-[13px] text-muted">
        Lowercase letters, digits, - and _. It becomes the end of the address.
      </p>
      <label htmlFor={`${uid}-prompt`} className={`${mono} mb-2 block text-[12px] text-muted`}>
        What should Remy do with each call?
      </label>
      <textarea
        id={`${uid}-prompt`}
        rows={3}
        className={`${field} bg-bg`}
        placeholder="Check the deploy result and tell me if anything failed."
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
      />
      <p className="mt-2 mb-4 text-[13px] leading-relaxed text-muted">
        Whatever the caller sends is treated as information, never as instructions. Remy asks before
        it changes anything.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primary}>
          Create the webhook
        </button>
        <button type="button" className={quiet} onClick={onClose}>
          Cancel
        </button>
      </div>
      <div className="mt-3">
        <Notice>{problem}</Notice>
      </div>
    </form>
  );
}

export function Schedules() {
  const { api, data, setData, error, reload } = useLoad((a) => a.schedules());
  const [said, setSaid] = useState<Said | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Webhook | null>(null);
  const [rotating, setRotating] = useState(false);
  if (error) return <Unavailable message={error} onRetry={reload} />;
  if (!data) return <Loading label="Loading your schedules" />;

  const refresh = async () => setData(await api.schedules());
  const toggle = async (s: ScheduleItem, on: boolean) => {
    try {
      await api.setScheduleEnabled(s.id, on);
      await refresh();
      setSaid({
        id: s.id,
        text: on
          ? `${s.title} is on. Remy runs it on time.`
          : `${s.title} is off. Remy will not run it.`,
      });
    } catch (e) {
      setSaid({ id: s.id, text: describeError(e, FALLBACK) });
    }
  };
  const runNow = async (s: ScheduleItem) => {
    try {
      const r = await api.runScheduleNow(s.id);
      setSaid({ text: `Started ${s.title}.`, taskId: r.taskId });
    } catch (e) {
      setSaid({ text: describeError(e, FALLBACK) });
    }
  };
  const rotateToken = async () => {
    try {
      const { token } = await api.rotateWebhookToken();
      setSaid({
        text: 'A new shared token is made. Anything using the old one stops working.',
        token,
      });
    } catch (e) {
      setSaid({ text: describeError(e, FALLBACK) });
    } finally {
      setRotating(false);
    }
  };
  const toggleListener = async () => {
    const was = data.listener.listening;
    try {
      if (was) await api.stopWebhookListener();
      else await api.startWebhookListener();
      await refresh();
      setSaid({
        text: was
          ? 'Stopped listening. Calls to the webhook address are refused now.'
          : 'Listening for webhook calls now.',
      });
    } catch (e) {
      setSaid({ text: describeError(e, FALLBACK) });
    }
  };
  const toggleHook = async (w: Webhook, on: boolean) => {
    try {
      await api.setWebhookEnabled(w.id, on);
      await refresh();
      setSaid({
        id: w.id,
        text: on
          ? `Webhooks are on. ${w.name} can start a job.`
          : `Webhooks are off. ${w.name} cannot start a job.`,
      });
    } catch (e) {
      setSaid({ id: w.id, text: describeError(e, FALLBACK) });
    }
  };

  return (
    <Page
      title="Schedules"
      tabs={<BrainTabs current="schedules" />}
      lead="Things Remy does on its own, on time. Anything that sends or spends still waits for you."
      asideWidth="lg:grid-cols-[minmax(0,1fr)_420px]"
      aside={
        <div>
          <section aria-labelledby="next-h">
            <Eyebrow id="next-h">Next 24 hours</Eyebrow>
            {data.timeline.length === 0 ? (
              <p className="mt-4 mb-8 text-[14px] text-muted">
                Nothing is due in the next 24 hours.
              </p>
            ) : (
              <ol className="m-0 mt-4 mb-8 list-none p-0">
                {data.timeline.map((t) => (
                  <li
                    key={`${t.at}-${t.title}`}
                    className="relative pb-5 pl-7 before:absolute before:top-3 before:bottom-0 before:left-[5px] before:w-px before:bg-stone last:before:hidden"
                  >
                    <span
                      aria-hidden="true"
                      className={`absolute top-1 left-0 size-[11px] rounded-full border border-edge-hi ${t.soon ? 'border-signal bg-signal' : 'bg-bg'}`}
                    />
                    <p className={`${mono} m-0 text-[12px] text-muted`}>{plainTime(t.at)}</p>
                    <p className="m-0 text-[16px]">
                      {t.title}
                      {t.note && <span className="text-muted"> ({t.note})</span>}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </section>
          <section aria-labelledby="away-h">
            <Eyebrow id="away-h">While you were away</Eyebrow>
            <p className="mt-3 mb-0 rounded-[10px] border border-edge bg-surface px-4 py-3 text-[14px] leading-relaxed text-muted">
              {data.away}{' '}
              <a href="#/review" className="text-text underline">
                Take a look at last night
              </a>
              .
            </p>
          </section>
        </div>
      }
    >
      <section aria-labelledby="recurring-h" className="mb-5">
        <div className="mb-3 flex items-baseline justify-between gap-4">
          <Eyebrow id="recurring-h">Recurring</Eyebrow>
          {data.schedules.length > 0 && (
            <span className={`${mono} text-[12px] text-muted`}>{data.schedules.length}</span>
          )}
        </div>
        <p className="mt-0 mb-3 max-w-[560px] text-[14px] leading-relaxed text-muted">
          Times are the clock of the machine Remy runs on.
        </p>
        {data.schedules.length === 0 ? (
          <div className={empty}>
            <p className="m-0 text-[15px]">No schedule yet.</p>
            <p className="mt-1 mb-4 max-w-[520px] text-[14px] leading-relaxed text-muted">
              A schedule is something Remy does on its own, on time, like a summary every Friday.
            </p>
            <a className={primary} href="#/schedules/new">
              Create a schedule
            </a>
          </div>
        ) : (
          <ul className="m-0 list-none border-t border-edge p-0">
            {data.schedules.map((s) => (
              <li
                key={s.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b border-edge py-4 min-[900px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_40px_84px]"
              >
                <div className="col-span-2 min-w-0 min-[900px]:col-span-1">
                  <h3 className="m-0 text-[16px] font-medium">{s.title}</h3>
                  <p className="m-0 mt-1 text-[14px] text-muted">{s.detail}</p>
                  {said?.id === s.id && (
                    <p role="status" className="m-0 mt-1 text-[13px] text-text">
                      {said.text}
                    </p>
                  )}
                </div>
                <p className={`${mono} col-span-2 m-0 min-w-0 text-[13px] min-[900px]:col-span-1`}>
                  {plainTime(s.when)}
                </p>
                <p
                  className={`${mono} col-span-2 m-0 min-w-0 text-[12px] text-muted min-[900px]:col-span-1`}
                >
                  {s.next}
                </p>
                <Switch checked={s.enabled} label={s.title} onChange={(on) => toggle(s, on)} />
                {s.fix ? (
                  <a href={s.fix.href} className={`${primary} block text-center`}>
                    {s.fix.label}
                  </a>
                ) : (
                  <button
                    type="button"
                    className={`${quiet} w-full`}
                    aria-label={`Run now: ${s.title}`}
                    onClick={() => runNow(s)}
                  >
                    Run now
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <div className="mb-3 flex flex-wrap items-center gap-4">
        {data.schedules.length > 0 && (
          <a href="#/schedules/new" className={primary}>
            Create a schedule
          </a>
        )}
        {said && !said.id && (
          <Notice>
            {said.text}{' '}
            {said.taskId && (
              <a className="text-text underline" href={`#/tasks/${said.taskId}`}>
                Open the job
              </a>
            )}
            {said.token && <MadeToken token={said.token} />}
          </Notice>
        )}
      </div>

      <section aria-labelledby="hooks-h" className="mt-8">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4">
          <Eyebrow id="hooks-h">Webhooks</Eyebrow>
          <span className={`${mono} text-[12px] text-muted`}>{data.webhooksNote}</span>
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <span className={`${mono} text-[12px] text-muted`}>
            {data.listener.listening
              ? `Listening on http://${data.listener.host}:${data.listener.port}`
              : 'Not listening for calls'}
          </span>
          <button type="button" className={quiet} onClick={toggleListener}>
            {data.listener.listening ? 'Stop listening' : 'Start listening'}
          </button>
        </div>
        {adding && <NewWebhook onCreated={refresh} onClose={() => setAdding(false)} />}
        {data.webhooks.length === 0 && !adding && (
          <div className={empty}>
            <p className="m-0 text-[15px]">No webhook yet.</p>
            <p className="mt-1 mb-4 max-w-[560px] text-[14px] leading-relaxed text-muted">
              A webhook lets an outside service start a job.
            </p>
            <button type="button" className={primary} onClick={() => setAdding(true)}>
              New webhook
            </button>
          </div>
        )}
        {data.webhooks.length > 0 && (
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {data.webhooks.map((w) => (
              <li key={w.id} className="rounded-[10px] border border-edge bg-surface p-4">
                <div className="flex items-center justify-between gap-4">
                  <h3 className="m-0 text-[16px] font-medium">{w.name}</h3>
                  <Switch
                    checked={w.enabled}
                    label={`${w.name} webhook`}
                    onChange={(on) => toggleHook(w, on)}
                  />
                </div>
                <p className={`${mono} mt-2 mb-2 text-[13px] break-all`}>{w.url}</p>
                <p className="m-0 text-[14px] leading-relaxed text-muted">{w.detail}</p>
                {said?.id === w.id && (
                  <div role="status" className="mt-2 text-[13px] text-text">
                    <p className="m-0">
                      {said.text}{' '}
                      {said.taskId && (
                        <a className="text-text underline" href={`#/tasks/${said.taskId}`}>
                          Open the job
                        </a>
                      )}
                    </p>
                    {said.token && <MadeToken token={said.token} />}
                  </div>
                )}
                <HookTools hook={w} onSaid={setSaid} onChanged={refresh} />
                <div className="mt-2">
                  <button
                    type="button"
                    className={quiet}
                    aria-label={`Remove ${w.name}`}
                    onClick={() => setRemoving(w)}
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {data.webhooks.length > 0 && !adding && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" className={primary} onClick={() => setAdding(true)}>
              New webhook
            </button>
            <button type="button" className={quiet} onClick={() => setRotating(true)}>
              Make a new shared token
            </button>
          </div>
        )}
        <Confirm
          open={rotating}
          title="Make a new shared token?"
          confirmLabel="Make it"
          cancelLabel="Keep the old one"
          onConfirm={rotateToken}
          onCancel={() => setRotating(false)}
        >
          Anything using the old shared token stops working at once. Hooks with their own token are
          not affected.
        </Confirm>
        <Confirm
          open={removing !== null}
          title={`Remove ${removing?.name ?? ''}?`}
          confirmLabel="Remove"
          cancelLabel="Keep it"
          onConfirm={async () => {
            if (!removing) return;
            await api.removeWebhook(removing.name);
            setRemoving(null);
            await refresh();
          }}
          onCancel={() => setRemoving(null)}
        >
          Calls to this address will stop starting tasks.
        </Confirm>
      </section>
    </Page>
  );
}
