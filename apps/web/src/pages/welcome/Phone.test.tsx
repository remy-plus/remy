// The page `remy serve` opens so a phone can scan a code. It draws the link it was given, says how
// long the code has left, and fills the screen when asked.
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App.tsx';
import { a11yProblems } from '../../a11y.testing.ts';
import { createHttpApi } from '../../api/http.ts';
import { ApiProvider } from '../../api/index.tsx';
import { Phone } from './Phone.tsx';

const LINK = 'http://10.0.0.57:7790/#/s/po-uH9k6JbpvwoRV1ctfPQ';

/** Puts the page's address in the bar, the way `remy serve` opens it. */
const at = (params: Record<string, string>) => {
  window.location.hash = `#/phone?${new URLSearchParams(params).toString()}`;
};

const show = () => render(<Phone />);
const qr = () => screen.queryByRole('img', { name: /Sign-in code/ });

afterEach(() => {
  window.location.hash = '';
  vi.restoreAllMocks();
});

describe('the phone sign-in page', () => {
  it('draws the link it was given as a code, and shows the link as text too', () => {
    at({ to: LINK, until: String(Date.now() + 9 * 60_000) });
    show();
    expect(qr()).toBeTruthy();
    expect(screen.getByText(LINK)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Sign in on your phone.' })).toBeTruthy();
  });

  it('says how long the code has left, so nobody scans one that quietly died', () => {
    at({ to: LINK, until: String(Date.now() + 9 * 60_000) });
    show();
    expect(screen.getByRole('status').textContent).toMatch(/another 9 minutes/);
  });

  it('says a code has expired once its time is up', () => {
    at({ to: LINK, until: String(Date.now() - 1000) });
    show();
    expect(screen.getByRole('status').textContent).toMatch(/has expired/);
    expect(screen.getByRole('status').textContent).toMatch(/remy serve link/);
  });

  it('says a code works once when it was given no time', () => {
    at({ to: LINK });
    show();
    expect(screen.getByRole('status').textContent).toBe('This code works once.');
  });

  it('asks for a code when the page was opened without one', () => {
    window.location.hash = '#/phone';
    show();
    expect(qr()).toBeNull();
    expect(screen.getByRole('alert').textContent).toMatch(/needs a code/);
  });

  it('falls back to the link as text when it is too long to draw', () => {
    const long = `http://10.0.0.57:7790/#/s/${'a'.repeat(400)}`;
    at({ to: long, until: String(Date.now() + 60_000) });
    show();
    expect(qr()).toBeNull();
    expect(screen.getByText(long)).toBeTruthy();
    expect(screen.getByText(/too long to draw as a code/)).toBeTruthy();
  });

  it('warns that the network is not encrypted', () => {
    at({ to: LINK, until: String(Date.now() + 60_000) });
    show();
    expect(screen.getByText(/no encryption on this network/)).toBeTruthy();
  });

  it('fills the screen when the fullscreen button is pressed', () => {
    Object.defineProperty(document, 'fullscreenEnabled', { value: true, configurable: true });
    const asked = vi.fn(async () => {});
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
      value: asked,
      configurable: true,
    });
    at({ to: LINK, until: String(Date.now() + 60_000) });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Fullscreen' }));
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('stays put on a browser that has not signed in, instead of bouncing to sign-in', () => {
    // The page is opened before anyone has signed in, so nothing on it may ask the server for
    // something that needs a token: a 401 would send the page to sign-in and the code would vanish.
    const asked: string[] = [];
    const fetch = vi.fn(async (url: RequestInfo | URL) => {
      asked.push(String(url));
      return new Response(JSON.stringify({ error: 'A valid bearer token is required.' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    });
    at({ to: LINK, until: String(Date.now() + 60_000) });
    const hash = window.location.hash;
    render(
      <ApiProvider
        api={createHttpApi({
          token: () => null,
          // What the app does on a 401: forget the token and go to sign-in.
          onUnauthorized: () => {
            window.location.hash = '#/sign-in';
          },
          fetch,
        })}
      >
        <App />
      </ApiProvider>,
    );
    expect(window.location.hash).toBe(hash);
    expect(qr()).toBeTruthy();
    expect(asked).toEqual([]);
  });

  it('has no accessibility slips', () => {
    at({ to: LINK, until: String(Date.now() + 60_000) });
    show();
    expect(a11yProblems()).toEqual([]);
  });
});
