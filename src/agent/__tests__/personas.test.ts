import { describe, expect, it } from 'vitest';
import { agentSystemPrompt } from '../prompt';

describe('personas', () => {
  it('adds the active persona as its own prompt section', () => {
    const p = agentSystemPrompt({
      tools: ['snapshot', 'done'],
      persona: { name: 'Researcher', instructions: 'Cite sources.' },
    });
    expect(p).toContain('## Persona: Researcher');
    expect(p).toContain('<persona>\nCite sources.\n</persona>');
    expect(agentSystemPrompt({ tools: ['snapshot', 'done'] })).not.toContain('## Persona:');
  });
});
