import { describe, expect, it } from 'vitest';
import { providerUses } from '../settings';

describe('provider uses', () => {
  it('limits the choice to what the kind supports', () => {
    expect(providerUses({ kind: 'openai' })).toBe('both');
    expect(providerUses({ kind: 'openai', use: 'chat' })).toBe('chat');
    expect(providerUses({ kind: 'openai', use: 'transcribe' })).toBe('transcribe');
    expect(providerUses({ kind: 'deepgram' })).toBe('transcribe');
    expect(providerUses({ kind: 'deepgram', use: 'chat' })).toBe('transcribe');
    expect(providerUses({ kind: 'anthropic', use: 'transcribe' })).toBe('chat');
    expect(providerUses({ kind: 'groq' })).toBe('both');
    expect(providerUses({ kind: 'assemblyai' })).toBe('transcribe');
    expect(providerUses({ kind: 'elevenlabs' })).toBe('transcribe');
  });
});
