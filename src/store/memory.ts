// Saved memory: short notes the agent writes with its `remember` tool and reads back in later conversations.
// Stored in chrome.storage.local. The user can read and delete them in Settings → Memory.
import { createStorage } from './storage';

export interface MemoryNote {
  id: string;
  text: string;
  createdAt: string;
}

/** The longest note, in characters. */
export const MEMORY_TEXT_MAX = 500;
/** The most notes kept at once. */
export const MEMORY_COUNT_MAX = 50;

export const memoryStorage = createStorage<MemoryNote[]>('nb.memory', [], {
  liveUpdate: true,
  merge: stored =>
    Array.isArray(stored)
      ? stored
          .filter(
            (n): n is MemoryNote =>
              !!n &&
              typeof n === 'object' &&
              typeof (n as MemoryNote).id === 'string' &&
              typeof (n as MemoryNote).text === 'string',
          )
          .map(n => ({
            id: n.id,
            text: n.text,
            createdAt: typeof n.createdAt === 'string' ? n.createdAt : new Date(0).toISOString(),
          }))
      : [],
});

/** Checks a note from the agent before it is saved, with the note's text cleaned of extra spaces. */
export function checkMemory(
  text: string,
  existing: MemoryNote[],
): { ok: true; text: string } | { ok: false; reason: string } {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return { ok: false, reason: 'the note is empty.' };
  if (clean.length > MEMORY_TEXT_MAX)
    return { ok: false, reason: `the note is longer than ${MEMORY_TEXT_MAX} characters.` };
  const duplicate = existing.some(n => n.text.toLowerCase() === clean.toLowerCase());
  if (!duplicate && existing.length >= MEMORY_COUNT_MAX) {
    return {
      ok: false,
      reason: `there are already ${MEMORY_COUNT_MAX} notes; delete some in Settings → Memory first.`,
    };
  }
  return { ok: true, text: clean };
}
