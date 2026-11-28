// What `remy serve` shows so a phone on the same network can sign in by scanning: a page in the
// browser with the link drawn as a QR code, and the same link as text. The code is made here and
// shown only on a terminal or in that page; it is never logged or saved (see serve-signin.ts).
import { encodeQr, type QrCode, renderQr } from '@remy/qr';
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
 * The page on this computer that shows a phone's sign-in code. A browser draws the code as large as
 * the screen and can fill it with one click, which a terminal cannot, so this is what `remy serve`
 * opens when it can. The link to draw and the moment it stops working sit after the "#", so neither
 * is ever sent to the server.
 */
export function phonePageUrl(localOrigin: string, phoneLink: string, until: number): string {
  const params = new URLSearchParams({ to: phoneLink, until: String(until) });
  return `${localOrigin.replace(/\/+$/, '')}/#/phone?${params.toString()}`;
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
