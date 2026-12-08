import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../App.tsx';
import { ApiProvider } from '../../api/index.tsx';
import { createMockApi } from '../../api/mock.ts';
import { checkAddress } from './AddAddress.tsx';

afterEach(() => {
  window.location.hash = '';
});

const open = () => {
  window.location.hash = '#/connections/address';
  return render(
    <ApiProvider api={createMockApi()}>
      <App />
    </ApiProvider>,
  );
};

describe('Connect by address', () => {
  it('checks the name and the address before sending', () => {
    expect(checkAddress({ name: '', url: '' })).toMatchObject({
      name: 'Give it a name.',
      url: 'Enter the address.',
    });
    expect(checkAddress({ name: 'bad name', url: 'https://x.test' }).name).toContain('letters');
    expect(checkAddress({ name: 'ok', url: 'http://x.test' }).url).toContain('https');
    expect(checkAddress({ name: 'ok', url: 'https://u:p@x.test/?q=1' }).url).toContain('extras');
    expect(checkAddress({ name: 'ok', url: 'https://x.test/mcp' })).toEqual({});
  });

  it('adds a server and says what happens next', async () => {
    open();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Connect by address' }),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'notes' } });
    fireEvent.change(screen.getByLabelText('Address'), {
      target: { value: 'https://mcp.example.test/mcp' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText('notes is added.')).toBeTruthy();
    expect(screen.getByText(/needs a sign-in/)).toBeTruthy();
  });
});
