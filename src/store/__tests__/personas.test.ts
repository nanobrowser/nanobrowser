import { describe, expect, it } from 'vitest';
import { activePersona, checkPersona, PERSONA_TEXT_MAX } from '../personas';

describe('checkPersona', () => {
  it('needs a name and 1 to 4,000 characters of instructions', () => {
    expect(checkPersona('Researcher', 'Be concise.')).toBeNull();
    expect(checkPersona('   ', 'Be concise.')).toBe('persona.error.name');
    expect(checkPersona('Researcher', '  ')).toBe('persona.error.text');
    expect(checkPersona('Researcher', 'a'.repeat(PERSONA_TEXT_MAX + 1))).toBe('persona.error.text');
  });
});

describe('activePersona', () => {
  it('returns the chosen persona, or nothing when the id is gone', () => {
    const items = [
      { id: 'a', name: 'A', instructions: 'One.' },
      { id: 'b', name: 'B', instructions: 'Two.' },
    ];
    expect(activePersona({ activeId: 'b', items })).toEqual(items[1]);
    expect(activePersona({ activeId: 'x', items })).toBeUndefined();
    expect(activePersona({ activeId: null, items })).toBeUndefined();
  });
});
