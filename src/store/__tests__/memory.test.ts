import { describe, expect, it } from 'vitest';
import { checkMemory, MEMORY_COUNT_MAX, MEMORY_TEXT_MAX } from '../memory';
import type { MemoryNote } from '../memory';

const note = (id: string, text: string): MemoryNote => ({ id, text, createdAt: '2026-01-01T00:00:00.000Z' });

describe('checkMemory', () => {
  it('cleans the text and rejects empty or long notes', () => {
    expect(checkMemory('  likes   short answers ', [])).toEqual({ ok: true, text: 'likes short answers' });
    expect(checkMemory('   ', [])).toEqual({ ok: false, reason: 'the note is empty.' });
    expect(checkMemory('a'.repeat(MEMORY_TEXT_MAX + 1), [])).toEqual({
      ok: false,
      reason: `the note is longer than ${MEMORY_TEXT_MAX} characters.`,
    });
  });

  it('allows a duplicate but not a new note when the list is full', () => {
    const full = Array.from({ length: MEMORY_COUNT_MAX }, (_, i) => note(`n${i}`, `note ${i}`));
    expect(checkMemory('note 0', full)).toEqual({ ok: true, text: 'note 0' });
    expect(checkMemory('NOTE 0', full)).toEqual({ ok: true, text: 'NOTE 0' });
    expect(checkMemory('one more', full).ok).toBe(false);
  });
});
