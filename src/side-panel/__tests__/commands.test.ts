import { describe, expect, it } from 'vitest';
import { parseLocalCommand } from '../commands';
import type { ModelChoice } from '../ModelMenu';

const models: ModelChoice[] = [
  { ref: { providerId: 'a', model: 'claude-sonnet' }, label: 'claude-sonnet · Anthropic', name: 'claude-sonnet' },
  { ref: { providerId: 'o', model: 'gpt-6' }, label: 'gpt-6 · OpenAI', name: 'gpt-6' },
];

describe('local slash commands', () => {
  it('cycles modes and accepts a mode name, without matching other text', () => {
    expect(parseLocalCommand('/mode', { mode: 'ask', model: null, models })).toEqual({ kind: 'mode', mode: 'auto' });
    expect(parseLocalCommand('/mode auto', { mode: 'ask', model: null, models })).toEqual({
      kind: 'mode',
      mode: 'auto',
    });
    expect(parseLocalCommand('/mode nope', { mode: 'ask', model: null, models })).toMatchObject({
      kind: 'error',
      error: 'modeInvalid',
    });
    expect(parseLocalCommand('/node', { mode: 'ask', model: null, models })).toBeNull();
  });

  it('cycles models and matches a name or provider label', () => {
    expect(parseLocalCommand('/model', { mode: 'ask', model: models[0].ref, models })).toEqual({
      kind: 'model',
      model: models[1].ref,
    });
    expect(parseLocalCommand('/model openai', { mode: 'ask', model: models[0].ref, models })).toEqual({
      kind: 'model',
      model: models[1].ref,
    });
    expect(parseLocalCommand('/model missing', { mode: 'ask', model: models[0].ref, models })).toMatchObject({
      kind: 'error',
      error: 'modelNotFound',
      query: 'missing',
    });
  });
});
