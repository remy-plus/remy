// A QR code drawn as SVG, so it stays sharp at any size: a thumbnail in a card and a code filling a
// fullscreen display come from the same few hundred rectangles. Dark modules on white, with the
// four-module quiet zone the standard asks for, because that is what a phone camera reads best.
import type { QrCode as QrMatrix } from '@remy/qr';

/** The standard's quiet zone: four light modules on every side. */
const QUIET = 4;

/** One path holding every dark module, which is smaller and faster to paint than one rect each. */
function darkPath(code: QrMatrix): string {
  const parts: string[] = [];
  code.modules.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) parts.push(`M${x + QUIET} ${y + QUIET}h1v1h-1z`);
    });
  });
  return parts.join('');
}

export function QrCode({
  code,
  /** What the code is for, for a screen reader. The code itself is not readable as text. */
  label,
  className = '',
}: {
  code: QrMatrix;
  label: string;
  className?: string;
}) {
  const side = code.size + QUIET * 2;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${side} ${side}`}
      className={className}
      // Modules are whole units, so no smoothing: a blurred edge is what makes a camera struggle.
      shapeRendering="crispEdges"
    >
      <rect width={side} height={side} fill="#fff" />
      <path d={darkPath(code)} fill="#000" />
    </svg>
  );
}
