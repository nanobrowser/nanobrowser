import { describe, expect, it } from 'vitest';
import { agentSystemPrompt } from '../prompt';
import { toolsForRun } from '../tools';

describe('skills', () => {
  const skills = [{ name: 'expense-report', description: 'File an expense report.' }];

  it('adds the skill tool only when a skill is exposed', () => {
    const tool = toolsForRun({ vision: false, skills }).find(t => t.name === 'skill');
    expect(tool?.source).toBe('agent');
    expect((tool?.parameters as { properties: { name: { enum: string[] } } }).properties.name.enum).toEqual([
      'expense-report',
    ]);
    expect(toolsForRun({ vision: false }).some(t => t.name === 'skill')).toBe(false);
  });

  it('lists the skills in the prompt', () => {
    const p = agentSystemPrompt({ tools: ['snapshot', 'skill', 'done'], skills });
    expect(p).toContain('## Skills');
    expect(p).toContain('- expense-report: File an expense report.');
    expect(agentSystemPrompt({ tools: ['snapshot', 'done'] })).not.toContain('## Skills');
  });
});
