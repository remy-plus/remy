// The words the web app shows for a task that failed: plain, with the next step, never a raw body.
import { DEFAULT_BUDGET, fold } from '@remy/core';
import { MemoryEventStore } from '@remy/store';
import { describe, expect, it } from 'vitest';
import { taskView } from './serve-view.ts';

async function failedTask(reason: string) {
  const store = new MemoryEventStore();
  await store.createTask('t1', 'do it', {
    model: 'm',
    permissions: { autoApprove: [] },
    budget: DEFAULT_BUDGET,
    workspaceDir: '/w',
  });
  const lease = await store.acquireLease('t1', 'o', 1000);
  if (!lease) throw new Error('no lease');
  await store.append('t1', 1, [{ type: 'task.finished', status: 'failed', reason }], lease);
  return fold(await store.read('t1'));
}

describe('taskView on a running task', () => {
  async function running(calls: { callId: string; tool: string; args: unknown }[]) {
    const planned = calls.map((c) => ({ ...c, argsHash: 'h' }));
    const store = new MemoryEventStore();
    await store.createTask('t2', 'plan it', {
      model: 'm',
      permissions: { autoApprove: [] },
      budget: DEFAULT_BUDGET,
      workspaceDir: '/w',
    });
    const lease = await store.acquireLease('t2', 'o', 1000);
    if (!lease) throw new Error('no lease');
    await store.append(
      't2',
      1,
      [
        {
          type: 'model.responded',
          step: 1,
          calls: planned,
          usage: { inTokens: 1, outTokens: 1 },
          costUsd: 0,
          latencyMs: 1,
        },
      ],
      lease,
    );
    return fold(await store.read('t2'));
  }

  it('shows the plan the model last set, at the step it is on', async () => {
    const s = await running([
      {
        callId: 'c1',
        tool: 'update_plan',
        args: {
          steps: [
            { text: 'Read the file', status: 'done' },
            { text: 'Write the report', status: 'doing' },
            { text: 'Check it', status: 'pending' },
          ],
        },
      },
    ]);
    const view = taskView(s, (t) => t, { running: true });
    // The trace shows when each call was proposed.
    expect(view.calls[0]?.at).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(view.plan).toEqual({
      steps: ['Read the file', 'Write the report', 'Check it'],
      current: 1,
    });
  });

  it('shows helpers from its delegate calls, and only what the parent can see', async () => {
    const s = await running([
      { callId: 'h1', tool: 'delegate', args: { role: 'researcher', task: 'Find the numbers' } },
    ]);
    const view = taskView(s, (t) => t, { running: true });
    expect(view.helpers).toEqual([
      { name: 'researcher', status: 'waiting', note: 'Find the numbers', progress: 0 },
    ]);
  });
});

describe('taskView while an approval waits', () => {
  it('gives the dialog what the call touches, its text, and what the risk means', async () => {
    const store = new MemoryEventStore();
    await store.createTask('t3', 'do it', {
      model: 'm',
      permissions: { autoApprove: [] },
      budget: DEFAULT_BUDGET,
      workspaceDir: '/w',
    });
    const lease = await store.acquireLease('t3', 'o', 1000);
    if (!lease) throw new Error('no lease');
    await store.append(
      't3',
      1,
      [
        {
          type: 'model.responded',
          step: 1,
          calls: [
            {
              callId: 'c1',
              tool: 'write_file',
              args: { path: 'notes/a.txt', content: 'one\ntwo' },
              argsHash: 'h',
            },
          ],
          usage: { inTokens: 1, outTokens: 1 },
          costUsd: 0,
          latencyMs: 1,
        },
        {
          type: 'policy.decided',
          callId: 'c1',
          decision: { kind: 'require_approval', reason: 'writes a file' },
          risk: 'write',
        },
        {
          type: 'approval.requested',
          callId: 'c1',
          argsHash: 'h',
          preview: 'Write notes/a.txt',
          risk: 'write',
          reason: 'writes a file',
        },
      ],
      lease,
    );
    const view = taskView(fold(await store.read('t3')), (t) => t, { running: false });
    expect(view.pendingApproval?.detail).toEqual({
      title: 'Change a file',
      headers: [{ k: 'File', v: 'notes/a.txt' }],
      body: ['one', 'two'],
      effects: [{ label: 'What it does', value: 'Changes a file or an app.' }],
    });
  });
});

describe('taskView on a failed task', () => {
  it('says what happened to a wrong key in a sentence, and keeps no raw body', async () => {
    const s = await failedTask(
      'The model failed: HTTP 401: {"error":{"message":"Incorrect API key provided: sk-abc"}}',
    );
    const view = taskView(s, (t) => t, {
      running: false,
      outcome: { status: 'failed', reason: s.final?.reason },
    });
    expect(view.final?.reason).toBe(
      'The key was rejected. Run remy login in a terminal to replace it.',
    );
    expect(JSON.stringify(view)).not.toMatch(/HTTP 401|sk-abc/);
  });

  it('leaves a reason it has no words for as it was', async () => {
    const s = await failedTask('The task needed a tool that is not installed.');
    const view = taskView(s, (t) => t, { running: false });
    expect(view.final?.reason).toBe('The task needed a tool that is not installed.');
  });
});
