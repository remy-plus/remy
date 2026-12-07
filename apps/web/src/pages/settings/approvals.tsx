// Standing approvals: the tools Remy may use without asking again ("always allow"), and taking one
// back. The policy in core still ignores a name for a tool that spends money or cannot be undone,
// so this list is what was saved, not a promise that every name counts.
import { useCallback, useEffect, useState } from 'react';
import { type ApprovalsData, useApi } from '../../api/index.tsx';
import { Skeleton } from '../../components/Skeleton.tsx';
import { buttonQuiet } from '../../components/ui.ts';
import { describeError } from '../../lib/errors.ts';
import { Row, RowError } from './controls.tsx';

const day = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

export function StandingApprovalsRow() {
  const api = useApi();
  const [data, setData] = useState<ApprovalsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const [n, setN] = useState(0);
  const reload = useCallback(() => setN((x) => x + 1), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `n` is the reload counter
  useEffect(() => {
    let live = true;
    setError(null);
    api.standingApprovals().then(
      (d) => live && setData(d),
      (e: unknown) => live && setError(describeError(e, 'The list could not be read.')),
    );
    return () => {
      live = false;
    };
  }, [api, n]);

  const remove = async (tool: string) => {
    setBusy(tool);
    setSaid('');
    try {
      await api.removeStandingApproval(tool);
      setSaid(`${tool} will ask again from now on.`);
      reload();
    } catch (e) {
      setError(describeError(e, 'That could not be removed. Try again.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Row
      title="Always allowed"
      help="Tools Remy does not ask about again. Removing one makes it ask the next time it wants to use it."
    >
      {error ? (
        <RowError message={error} onRetry={reload} />
      ) : data === null ? (
        <Skeleton label="Reading what is allowed" lines={2} />
      ) : (
        <>
          {data.entries.length === 0 ? (
            <p className="m-0 max-w-[520px] text-[15px] leading-relaxed text-muted">
              Nothing is allowed for good. Remy asks before every tool it uses.
            </p>
          ) : (
            <ul className="m-0 max-w-[520px] list-none p-0">
              {data.entries.map((e) => (
                <li
                  key={e.tool}
                  className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-edge py-3 last:border-b-0"
                >
                  <div className="min-w-0">
                    <p className="m-0 font-mono text-[14px] break-all">{e.tool}</p>
                    {day(e.since) && (
                      <p className="mt-0.5 mb-0 text-[13px] text-muted">
                        Allowed since {day(e.since)}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    className={`${buttonQuiet} py-2.5`}
                    disabled={busy !== null}
                    aria-label={`Remove the always-allow for ${e.tool}`}
                    onClick={() => remove(e.tool)}
                  >
                    {busy === e.tool ? 'Removing' : 'Remove'}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {data.note && (
            <p className="mt-3 mb-0 max-w-[520px] text-[13px] leading-snug text-muted">
              {data.note}
            </p>
          )}
          {said && (
            <p role="status" className="mt-3 mb-0 text-[13px] text-muted">
              {said}
            </p>
          )}
        </>
      )}
    </Row>
  );
}
