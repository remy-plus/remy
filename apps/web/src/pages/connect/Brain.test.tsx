import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App.tsx';
import { ApiProvider } from '../../api/index.tsx';
import { createMockApi } from '../../api/mock.ts';

afterEach(() => {
  window.location.hash = '';
});

const open = () => {
  window.location.hash = '#/brain';
  return render(
    <ApiProvider api={createMockApi()}>
      <App />
    </ApiProvider>,
  );
};
const node = (name: RegExp | string) =>
  screen.getByRole('button', { name: new RegExp(`^${name}, `) });
const panel = () => screen.getByRole('complementary', { name: 'Selected note' });

describe('Brain with no notes', () => {
  it('says what Brain is for, with no search to clear', async () => {
    window.location.hash = '#/brain';
    const api = createMockApi();
    const empty = {
      total: 0,
      newToday: 0,
      counts: { person: 0, project: 0, fact: 0, 'how-to': 0 },
      notes: [],
      selected: '',
    };
    render(
      <ApiProvider api={{ ...api, brain: async () => empty as never }}>
        <App />
      </ApiProvider>,
    );
    expect(await screen.findByText('Remy has not kept any notes yet.')).toBeTruthy();
    expect(screen.getByText(/I'm vegetarian/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add a note' })).toBeTruthy();
    expect(screen.queryByText('No note matches that.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear the search' })).toBeNull();
  });
});

describe('Brain', () => {
  it('selects Dana first and shows her note and her links', async () => {
    open();
    expect(await screen.findByRole('heading', { level: 2, name: 'Dana Ferreira' })).toBeTruthy();
    expect(within(panel()).getByText(/Prefers email before 10:00/)).toBeTruthy();
    expect(within(panel()).getByText('41 links')).toBeTruthy();
    const linked = within(panel()).getByRole('region', { name: 'Linked to' });
    expect(within(linked).getByRole('button', { name: /Audit 2026/ })).toBeTruthy();
    expect(node('Dana Ferreira').getAttribute('aria-pressed')).toBe('true');
  });

  it('every node is a named button and selecting one fills the panel', async () => {
    open();
    await screen.findByRole('heading', { level: 2, name: 'Dana Ferreira' });
    fireEvent.click(node('Acme'));
    expect(screen.getByRole('heading', { level: 2, name: 'Acme' })).toBeTruthy();
    expect(within(panel()).getByText(/Largest vendor/)).toBeTruthy();
    expect(within(panel()).getByRole('button', { name: 'Ask about Acme' })).toBeTruthy();
    expect(node('Acme').getAttribute('aria-pressed')).toBe('true');
    expect(node('Dana Ferreira').getAttribute('aria-pressed')).toBe('false');
  });

  it('on a phone only the selected note is named on the map, so labels cannot pile up', async () => {
    open();
    await screen.findByRole('heading', { level: 2, name: 'Dana Ferreira' });
    const label = (name: string) => node(name).querySelector('span.absolute');
    // Linked notes are named from sm up; the list under "Linked to" names them on a phone.
    expect(label('Dana Ferreira')?.className).toMatch(/\bblock\b/);
    expect(label('Priya Nair')?.className).toMatch(/\bhidden sm:block\b/);
  });

  it('a button takes a phone to the selected note, which sits far below the map', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    open();
    await screen.findByRole('heading', { level: 2, name: 'Dana Ferreira' });
    fireEvent.click(screen.getByRole('button', { name: 'Read “Dana Ferreira”' }));
    expect(scroll).toHaveBeenCalled();
    expect(document.activeElement).toBe(panel());
  });

  it('moves between linked notes with the arrow keys', async () => {
    open();
    await screen.findByRole('heading', { level: 2, name: 'Dana Ferreira' });
    const dana = node('Dana Ferreira');
    dana.focus();
    fireEvent.keyDown(dana, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(node('Priya Nair'));
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(node('Working hours 09:00 to 17:30'));
    // Working hours links only to Priya, who is up and to the left: nothing to the right.
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(node('Working hours 09:00 to 17:30'));
    // Enter or Space presses the button, which selects it.
    fireEvent.click(document.activeElement as Element);
    expect(
      screen.getByRole('heading', { level: 2, name: 'Working hours 09:00 to 17:30' }),
    ).toBeTruthy();
  });

  it('filters by kind with the chips', async () => {
    open();
    await screen.findByRole('heading', { level: 2, name: 'Dana Ferreira' });
    const graphNodes = () =>
      screen.getAllByRole('button', { name: /, (Person|Project|How-to|Fact), \d+ links$/ });
    expect(graphNodes()).toHaveLength(12);
    fireEvent.click(screen.getByRole('button', { name: /^People 38$/ }));
    expect(graphNodes()).toHaveLength(2);
    expect(screen.getByRole('button', { name: /^People 38$/ }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: /^How-tos 17$/ }));
    expect(graphNodes()).toHaveLength(3);
    // Dana is hidden, so the panel moves to the first note that is shown.
    expect(screen.queryByRole('heading', { level: 2, name: 'Dana Ferreira' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^All 1,204$/ }));
    expect(graphNodes()).toHaveLength(12);
  });

  it('searches and says when nothing matches', async () => {
    open();
    await screen.findByRole('heading', { level: 2, name: 'Dana Ferreira' });
    const box = screen.getByRole('searchbox', { name: 'Search notes' });
    fireEvent.change(box, { target: { value: 'lisbon' } });
    expect(
      screen.getAllByRole('button', { name: /, (Person|Project|How-to|Fact), \d+ links$/ }).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /^Priya Nair, / })).toBeNull();
    fireEvent.change(box, { target: { value: 'zzzz' } });
    expect(screen.getByText('No note matches that.')).toBeTruthy();
    expect(screen.getByText('No note is selected.')).toBeTruthy();
    // A search that hides everything always has a way back.
    fireEvent.click(screen.getByRole('button', { name: 'Clear the search' }));
    expect((box as HTMLInputElement).value).toBe('');
    expect(screen.queryByText('No note matches that.')).toBeNull();
  });

  it('edits and deletes a note', async () => {
    open();
    await screen.findByRole('heading', { level: 2, name: 'Dana Ferreira' });
    fireEvent.click(within(panel()).getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Note text' }), {
      target: { value: 'Leads finance.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    expect(await screen.findByText('Leads finance.')).toBeTruthy();
    fireEvent.click(within(panel()).getByRole('button', { name: 'Delete note' }));
    expect(screen.getByRole('alert').textContent).toMatch(/Delete “Dana Ferreira”/);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete it' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /^Dana Ferreira, / })).toBeNull(),
    );
  });

  it('adds a note the person writes', async () => {
    open();
    await screen.findByRole('heading', { level: 2, name: 'Dana Ferreira' });
    fireEvent.click(screen.getByRole('button', { name: 'Add a note' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'What should Remy remember?' }), {
      target: { value: 'My accountant is Dana' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Person' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    expect(await screen.findByText('Note saved. Remy reads it before later jobs.')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'My accountant is Dana' })).toBeTruthy();
  });

  it('shows why a note was not saved and keeps the form', async () => {
    window.location.hash = '#/brain';
    const api = createMockApi();
    render(
      <ApiProvider
        api={{
          ...api,
          addNote: async () => {
            throw new Error('Remember things about me is off, so Remy keeps no notes.');
          },
        }}
      >
        <App />
      </ApiProvider>,
    );
    await screen.findByRole('heading', { level: 2, name: 'Dana Ferreira' });
    fireEvent.click(screen.getByRole('button', { name: 'Add a note' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'What should Remy remember?' }), {
      target: { value: 'Lives in Porto' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    expect(await screen.findByText(/Remember things about me is off/)).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'What should Remy remember?' })).toBeTruthy();
  });

  it('asks about a note in a chat, not the old task page', async () => {
    open();
    await screen.findByRole('heading', { level: 2, name: 'Dana Ferreira' });
    fireEvent.click(node('Acme'));
    fireEvent.click(within(panel()).getByRole('button', { name: 'Ask about Acme' }));
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/chat\/chat_mock\d+$/));
    expect(await screen.findByText('What do I know about Acme?')).toBeTruthy();
  });

  it('has landmarks and no unnamed button', async () => {
    open();
    await screen.findByRole('heading', { level: 2, name: 'Dana Ferreira' });
    expect(screen.getByRole('main')).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Brain' })).toBeTruthy();
    for (const b of screen.getAllByRole('button')) {
      expect(b.getAttribute('aria-label') || b.textContent?.trim()).toBeTruthy();
    }
  });
});
