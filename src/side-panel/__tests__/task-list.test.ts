import { describe, expect, it } from 'vitest';
import type { DisplayEntry } from '@src/ui/protocol';
import { latestTasks } from '../task-list';

const assistant = (tools: Array<{ tool: string; args: unknown; status?: string }>): DisplayEntry => ({
  kind: 'assistant',
  id: 'a',
  text: '',
  at: '2026-01-01T00:00:00.000Z',
  tools: tools.map((t, i) => ({
    toolCallId: `c${i}`,
    tool: t.tool,
    args: t.args,
    status: (t.status ?? 'done') as 'done',
  })),
});

describe('latestTasks', () => {
  it('reads the last successful todo call', () => {
    const entries = [
      assistant([
        {
          tool: 'todo',
          args: {
            items: [
              { text: 'Open the page', status: 'done' },
              { text: 'Find the price', status: 'in_progress' },
            ],
          },
        },
      ]),
      assistant([{ tool: 'click', args: { ref: 'a1' } }]),
    ];
    expect(latestTasks(entries)).toEqual([
      { text: 'Open the page', status: 'done' },
      { text: 'Find the price', status: 'in_progress' },
    ]);
  });

  it('skips failed or skipped calls and bad items', () => {
    const entries = [
      assistant([{ tool: 'todo', args: { items: [{ text: 'A', status: 'done' }] } }]),
      assistant([
        { tool: 'todo', args: { items: [{ text: 'B', status: 'pending' }] }, status: 'failed' },
        { tool: 'todo', args: { items: [{ text: 'C', status: 'pending' }] }, status: 'skipped' },
      ]),
      assistant([
        {
          tool: 'todo',
          args: {
            items: [
              { text: ' ', status: 'done' },
              { text: 'Valid', status: 'weird' },
            ],
          },
        },
      ]),
    ];
    expect(latestTasks(entries)).toEqual([{ text: 'Valid', status: 'pending' }]);
    expect(latestTasks([])).toEqual([]);
  });
});
