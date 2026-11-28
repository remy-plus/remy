// The drawing has to be the encoder's matrix, module for module: a code that is off by one square
// does not scan, and nothing else in the page would notice.
import { encodeQr } from '@remy/qr';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { QrCode } from './QrCode.tsx';

const LINK = 'http://10.0.0.57:7790/#/s/po-uH9k6JbpvwoRV1ctfPQ';
const QUIET = 4;

/** The squares the path paints, as "x,y" keys. */
function painted(svg: Element): Set<string> {
  const d = svg.querySelector('path')?.getAttribute('d') ?? '';
  const out = new Set<string>();
  for (const m of d.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) out.add(`${m[1]},${m[2]}`);
  return out;
}

describe('QrCode', () => {
  it('paints exactly the dark modules, inside the quiet zone', () => {
    const code = encodeQr(LINK);
    const { container } = render(<QrCode code={code} label="Sign-in code" />);
    const svg = container.querySelector('svg') as Element;
    const want = new Set<string>();
    code.modules.forEach((row, y) => {
      row.forEach((dark, x) => {
        if (dark) want.add(`${x + QUIET},${y + QUIET}`);
      });
    });
    expect(painted(svg)).toEqual(want);
  });

  it('is square, with the quiet zone on every side', () => {
    const code = encodeQr(LINK);
    const { container } = render(<QrCode code={code} label="Sign-in code" />);
    const svg = container.querySelector('svg') as Element;
    const side = code.size + QUIET * 2;
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${side} ${side}`);
    // The white card behind the modules covers the whole square, quiet zone included.
    const back = svg.querySelector('rect');
    expect(back?.getAttribute('width')).toBe(String(side));
    expect(back?.getAttribute('height')).toBe(String(side));
  });

  it('is named for a screen reader, since the code itself cannot be read', () => {
    const code = encodeQr(LINK);
    const { getByRole } = render(<QrCode code={code} label={`Sign-in code for ${LINK}`} />);
    expect(getByRole('img', { name: `Sign-in code for ${LINK}` })).toBeTruthy();
  });
});
