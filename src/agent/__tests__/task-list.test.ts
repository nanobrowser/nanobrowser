import { describe, expect, it } from 'vitest';
import { agentSystemPrompt } from '../prompt';
import { kindOf, toolsForRun } from '../tools';

describe('the todo tool', () => {
  it('is always offered and only updates the task list', () => {
    expect(toolsForRun({ vision: false }).some(t => t.name === 'todo')).toBe(true);
    expect(kindOf('todo', {})).toBe('read');
  });

  it('is described in the prompt when the run has it', () => {
    expect(agentSystemPrompt({ tools: ['snapshot', 'todo', 'done'] })).toContain('todo shows your step list');
    expect(agentSystemPrompt({ tools: ['snapshot', 'done'] })).not.toContain('todo shows');
  });
});
