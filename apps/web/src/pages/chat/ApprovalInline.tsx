import { useEffect, useRef, useState } from 'react';
import { type ApprovalCard, useApi } from '../../api/index.tsx';
import { Icon } from '../../components/Icon.tsx';
import { describeError } from '../../lib/errors.ts';
import { approvalSentence } from '../../lib/feed.ts';
import { useFocusWhenSet } from '../../lib/focus.ts';
import { plainApprovalReason } from '../../lib/reasons.ts';

const pill =
  'cursor-pointer rounded-full border h-10 px-4 sm:h-8 sm:px-3.5 text-[13px] font-medium whitespace-nowrap transition-[transform,background-color] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] disabled:cursor-default disabled:opacity-50';

const editable = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(t.tagName));

/**
 * "Is this OK?" in the flow of the chat. Approve or Not now go to the server with the card's own
 * call id and hash, so the answer binds to exactly what was shown. Enter approves, Esc declines
 * (unless the person is typing).
 */
export function ApprovalInline({
  taskId,
  card,
  onResolved,
}: {
  taskId: string;
  card: ApprovalCard;
  onResolved: () => void;
}) {
  const api = useApi();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [answered, setAnswered] = useState<'yes' | 'no' | null>(null);
  // The buttons are gone once it is answered, so the confirmation takes the focus.
  const answeredText = answered
    ? answered === 'yes'
      ? 'Approved. Remy is carrying on.'
      : 'Not now. Remy carries on without it.'
    : null;
  const answeredFocus = useFocusWhenSet(answeredText);
  const answer = useRef<(granted: boolean) => void>(() => {});
  answer.current = async (granted) => {
    if (busy || answered) return; // one answer per card, even if Enter is pressed again
    setBusy(true);
    setProblem(null);
    try {
      await api.approve(taskId, { callId: card.callId, argsHash: card.argsHash, granted });
      setAnswered(granted ? 'yes' : 'no');
      onResolved();
    } catch (e) {
      setProblem(describeError(e, 'Remy could not send that. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (e.key === 'Escape') answer.current(false);
      else if (e.key === 'Enter' && !editable(e.target)) answer.current(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <section
      aria-label="Is this OK?"
      className="rise mt-3 rounded-[16px] border border-edge bg-surface p-4"
    >
      <h2 className="m-0 text-[14px] font-medium text-muted">Is this OK?</h2>
      <p className="mt-1 mb-0 text-[15px] leading-6 text-text">
        {approvalSentence(card.preview, card.risk)}
      </p>
      {card.reason && (
        <p className="mt-1 mb-0 text-[13px] text-muted">{plainApprovalReason(card.reason)}</p>
      )}
      {answeredText ? (
        <p
          ref={answeredFocus}
          tabIndex={-1}
          role="status"
          className="mt-3 mb-0 flex items-center gap-2 text-[14px] text-text"
        >
          <Icon name="check" className="shrink-0 text-signal" />
          {answeredText}
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => answer.current(true)}
              className={`${pill} border-text btn-solid`}
            >
              Approve
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => answer.current(false)}
              className={`${pill} border-edge-hi bg-transparent text-text hover:bg-raise`}
            >
              Not now
            </button>
            <span
              aria-hidden="true"
              className="ml-1 hidden font-mono text-[12px] text-muted sm:[@media(hover:hover)]:inline"
            >
              Enter to approve, Esc to decline
            </span>
          </div>
          <p className="mt-2 mb-0 text-[13px] text-muted">Remy carries on as soon as you answer.</p>
        </>
      )}
      {problem && (
        <p role="alert" className="mt-3 mb-0 text-[13px] text-muted">
          {problem}
        </p>
      )}
    </section>
  );
}
