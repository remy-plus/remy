// Every main route, rendered with the demo server and checked for the common accessibility slips:
// an unnamed control, no single h1, focusable content hidden from screen readers.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from './App.tsx';
import { a11yProblems } from './a11y.testing.ts';
import { ApiProvider } from './api/index.tsx';
import { createMockApi } from './api/mock.ts';

beforeEach(() => {
  window.localStorage.setItem('remy.token', 'test-token');
});
afterEach(() => {
  cleanup();
  window.location.hash = '';
  window.localStorage.clear();
});

const ROUTES = [
  '#/',
  '#/activity',
  '#/browser',
  '#/tasks',
  '#/brain',
  '#/skills',
  '#/skills/find',
  '#/schedules',
  '#/schedules/new',
  '#/connections',
  '#/connections/add',
  '#/connections/address',
  '#/connections/machine',
  '#/review',
  '#/welcome/2',
  '#/settings/trust',
  '#/settings/dock',
  '#/settings/budget',
  '#/settings/model',
  '#/settings/search',
  '#/settings/memory',
  '#/settings/location',
  '#/settings/notifications',
  '#/settings/computer',
] as const;

describe('every route', () => {
  for (const hash of ROUTES) {
    it(`${hash} has no basic accessibility problems`, async () => {
      window.location.hash = hash;
      render(
        <ApiProvider api={createMockApi()}>
          <App />
        </ApiProvider>,
      );
      // The mock answers at once; one macro task settles every screen's first load.
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
      expect(a11yProblems()).toEqual([]);
    });
  }
});
