// What `remy serve` prints so a phone on the same network can sign in by scanning: for each address
// the phone can reach, a one-time link and the same link as a QR code. The code is made here and
// shown on the terminal only; it is never logged or saved (see serve-signin.ts).
import { encodeQr, type QrCode, renderQr } from './qr.ts';
import { type SignInCodes, signInLinkAt } from './serve-signin.ts';

export const NETWORK_WARNING =
  'There is no encryption on this network. Use it only on a home network you trust; for anything else, use Tailscale.';

/**
 * Twice the size when the terminal has room for it, else the compact form. A phone camera reads the
 * bigger one in seconds; the compact one can take a minute or more, so it is only the fallback.
 */
function fitScale(code: QrCode): number {
  const side = code.size + 8;
  const cols = process.stdout.columns ?? 0;
  const rows = process.stdout.rows ?? 0;
  return cols >= side * 2 && rows >= side ? 2 : 1;
}

/** A code's QR block and link as lines of text. A link too long for a QR code is shown as text only. */
export function qrLines(link: string, color: boolean, scale?: number): string[] {
  try {
    const code = encodeQr(link);
    return renderQr(code, { color, scale: scale ?? fitScale(code) });
  } catch {
    return [];
  }
}

/** One address's lines: what to do, the QR code, and the link as text. */
export function phoneBlock(origin: string, code: string, color: boolean, scale?: number): string[] {
  const link = signInLinkAt(origin, code);
  return [
    '',
    `To sign in on your phone, scan this with its camera (${origin}). It works once, for 10 minutes.`,
    ...qrLines(link, color, scale),
    `Or open: ${link}`,
  ];
}

/**
 * The lines to print for the given addresses (`http://host:port`), each with its own code. Another
 * code is kept valid alongside, so scanning one does not spoil the rest. Empty with no address.
 * `scale` pins the QR size; without it each code picks the size the terminal has room for.
 */
export function phoneSignInLines(
  origins: readonly string[],
  codes: SignInCodes,
  opts: { color: boolean; scale?: number },
): string[] {
  const lines: string[] = [];
  for (const origin of origins) {
    lines.push(...phoneBlock(origin, codes.mint({ keep: true }), opts.color, opts.scale));
  }
  if (lines.length > 0) lines.push('', NETWORK_WARNING);
  return lines;
}
