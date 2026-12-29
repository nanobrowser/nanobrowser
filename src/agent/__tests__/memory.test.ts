import { describe, expect, it } from 'vitest';
import { agentSystemPrompt } from '../prompt';
import { kindOf, toolsForRun } from '../tools';

describe('saved memory', () => {
  it('offers remember and forget as read-only agent tools', () => {
    const tools = toolsForRun({ vision: false });
    expect(tools.some(t => t.name === 'remember')).toBe(true);
    expect(tools.some(t => t.name === 'forget')).toBe(true);
    expect(kindOf('remember', {})).toBe('read');
    expect(kindOf('forget', {})).toBe('read');
  });

  it('lists saved notes in the prompt only when there are some', () => {
    const p = agentSystemPrompt({
      tools: ['snapshot', 'done'],
      memories: [{ id: 'm1', text: 'Prefers short answers.' }],
    });
    expect(p).toContain('## Saved memory');
    expect(p).toContain('- m1: Prefers short answers.');
    expect(agentSystemPrompt({ tools: ['snapshot', 'done'] })).not.toContain('## Saved memory');
  });
});
