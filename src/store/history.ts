// Version history: snapshots of settings, personas, saved notes and routines, stored in chrome.storage.local.
// The worker records a snapshot after any of them changes; the user restores one in Settings → Data.
import { createStorage } from './storage';
import { listShortcuts, restoreShortcuts } from './shortcuts';
import type { StoredShortcut } from './types';

export const HISTORY_KEYS = ['nb.settings', 'nb.personas', 'nb.memory', 'nb.routines'] as const;
export type HistoryKey = (typeof HISTORY_KEYS)[number];
export type HistoryValues = Partial<Record<HistoryKey, unknown>> & {
  /** The shortcuts saved when the snapshot was taken. */
  shortcuts?: StoredShortcut[];
};

export interface HistoryEntry {
  id: string;
  at: string;
  values: HistoryValues;
}

/** How many versions are kept; older ones drop off. */
export const HISTORY_MAX = 20;

export const historyStorage = createStorage<HistoryEntry[]>('nb.history', [], {
  liveUpdate: true,
  merge: stored =>
    Array.isArray(stored)
      ? stored.filter(
          (e): e is HistoryEntry =>
            !!e &&
            typeof e === 'object' &&
            typeof (e as HistoryEntry).id === 'string' &&
            typeof (e as HistoryEntry).at === 'string' &&
            !!e.values &&
            typeof e.values === 'object' &&
            !Array.isArray(e.values),
        )
      : [],
});

export function sameValues(a: HistoryValues, b: HistoryValues): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** What chrome.storage.local holds now for the snapshot keys. */
export async function readSnapshot(): Promise<HistoryValues> {
  const stored = await globalThis.chrome?.storage.local.get([...HISTORY_KEYS]);
  const values: HistoryValues = {};
  for (const key of HISTORY_KEYS) if (stored?.[key] !== undefined) values[key] = stored[key];
  values.shortcuts = await listShortcuts().catch(() => []);
  return values;
}

/** Saves a snapshot unless it matches the newest one. Keeps the newest HISTORY_MAX. */
export async function recordSnapshot(values: HistoryValues, at = new Date()): Promise<boolean> {
  if (!Object.keys(values).length) return false;
  let added = false;
  const entry: HistoryEntry = {
    id: `${at.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
    at: at.toISOString(),
    values,
  };
  await historyStorage.set(list => {
    if (list[0] && sameValues(list[0].values, values)) return list;
    added = true;
    return [entry, ...list].slice(0, HISTORY_MAX);
  });
  return added;
}

/** Puts a snapshot back. The state it replaces is saved first, so the restore can be undone. */
export async function restoreSnapshot(entry: HistoryEntry): Promise<void> {
  const local = globalThis.chrome?.storage.local;
  if (!local) return;
  await recordSnapshot(await readSnapshot());
  const present = HISTORY_KEYS.filter(key => key in entry.values);
  const missing = HISTORY_KEYS.filter(key => !present.includes(key));
  const { shortcuts, ...values } = entry.values;
  if (present.length) await local.set(values);
  if (missing.length) await local.remove(missing);
  if (shortcuts) await restoreShortcuts(shortcuts);
}
