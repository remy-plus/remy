// The page `remy serve` opens on the computer, so a phone can sign in by scanning a code instead of
// typing a link. The code is drawn here rather than in the terminal: a browser can make it as large
// as the screen, which is what a camera needs, and one click fills the display with it.
//
// The link to draw arrives in the address after the "#", so it is never sent to a server, and the
// page never mints a code of its own: only the computer running Remy can do that.
import { encodeQr } from '@remy/qr';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AsciiMark, DotField } from '../../components/AsciiMark.tsx';
import { Logo } from '../../components/Logo.tsx';
import { QrCode } from '../../components/QrCode.tsx';
import { buttonPrimary } from '../../components/ui.ts';

/** The query after the "#", which the router ignores and the server never sees. */
function hashParams(): URLSearchParams {
  const at = window.location.hash.indexOf('?');
  return new URLSearchParams(at < 0 ? '' : window.location.hash.slice(at + 1));
}

/** "9 minutes", "1 minute", "under a minute". */
function minutesLeft(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes <= 0) return 'under a minute';
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}

export function Phone() {
  const [link, until] = useMemo(() => {
    const params = hashParams();
    const to = params.get('to') ?? '';
    const at = Number(params.get('until'));
    return [to, Number.isFinite(at) && at > 0 ? at : 0];
  }, []);

  const code = useMemo(() => {
    if (!link) return null;
    try {
      return encodeQr(link);
    } catch {
      return null; // too long for a code: the link below is still there to type
    }
  }, [link]);

  // A code works once and then stops, so the page says how long is left rather than letting someone
  // hold up a phone at a code that quietly died.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [until]);
  const left = until > 0 ? Math.max(0, until - now) : 0;
  const expired = until > 0 && left === 0;

  const card = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const sync = () => setFull(document.fullscreenElement === card.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  const canFullscreen = document.fullscreenEnabled === true;
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void card.current?.requestFullscreen();
  };

  const insecure = link.startsWith('http://');
  return (
    <div className="relative grid min-h-dvh place-items-center overflow-hidden px-5 py-12">
      <DotField className="absolute inset-0 h-full w-full [mask-image:radial-gradient(ellipse_52%_52%_at_50%_46%,#000_14%,transparent_76%)] [-webkit-mask-image:radial-gradient(ellipse_52%_52%_at_50%_46%,#000_14%,transparent_76%)]" />
      <div className="relative w-full max-w-[460px]">
        <AsciiMark fallback={<Logo size="min(11px, 2.8vw)" />} />
        <h1 className="mt-10 mb-0 text-[28px] leading-tight font-medium tracking-tight">
          Sign in on your phone.
        </h1>
        <p className="mt-2 mb-0 text-[16px] text-muted">
          Point your phone's camera at this code. It signs you in once, and then the phone is yours
          to use.
        </p>

        {!link && (
          <p role="alert" className="mt-7 mb-0 text-[15px] text-text">
            This page needs a code. On the computer running Remy, run{' '}
            <code className="font-mono">remy serve</code> and it will open here with one.
          </p>
        )}

        {link && code && (
          <>
            <div
              ref={card}
              className={
                full
                  ? 'grid h-dvh w-screen place-items-center bg-white'
                  : 'mt-7 w-fit rounded-[14px] bg-white p-4'
              }
            >
              <QrCode
                code={code}
                label={`Sign-in code for ${link}`}
                className={
                  full ? 'h-[min(92vh,92vw)] w-[min(92vh,92vw)]' : 'block w-[min(70vw,300px)]'
                }
              />
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-3">
              {canFullscreen && (
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  className={`${buttonPrimary} py-2.5`}
                >
                  {full ? 'Leave fullscreen' : 'Fullscreen'}
                </button>
              )}
              <p
                role="status"
                className={`m-0 text-[14px] ${expired ? 'text-text' : 'text-muted'}`}
              >
                {until === 0 && 'This code works once.'}
                {until > 0 && !expired && `This code works once, for another ${minutesLeft(left)}.`}
                {expired &&
                  'This code has expired. Run remy serve link on the computer for a new one.'}
              </p>
            </div>

            <p className="mt-5 mb-0 text-[13px] leading-relaxed text-muted">
              Or type this on your phone:
              <br />
              <span className="font-mono break-all text-text">{link}</span>
            </p>
          </>
        )}

        {link && !code && (
          <p className="mt-7 mb-0 text-[15px] text-text">
            That link is too long to draw as a code. Type it on your phone instead:
            <br />
            <span className="font-mono break-all">{link}</span>
          </p>
        )}

        {insecure && (
          <p className="mt-6 mb-0 border-t border-edge pt-4 text-[13px] leading-relaxed text-muted">
            There is no encryption on this network. Use it only on a home network you trust; for
            anything else, use Tailscale.
          </p>
        )}
      </div>
    </div>
  );
}
