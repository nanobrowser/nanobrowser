// Routines: saved prompts that the worker runs on a schedule in a new background tab.
// Stored in chrome.storage.local; the worker runs them, Settings → Routines edits them.
import { newId } from './conversations';
import { isStartUrl } from './shortcuts';
import { createStorage } from './storage';

export interface Routine {
  id: string;
  name: string;
  /** The message sent to the agent when the routine runs. */
  prompt: string;
  /** A web page opened in the tab before the run starts. */
  startUrl?: string;
  /** Every N minutes (1 to 10080), or a local time of day "HH:MM". Exactly one is set. */
  everyMinutes?: number;
  dailyAt?: string;
  enabled: boolean;
  lastRunAt?: string;
  createdAt: string;
}

export type RoutineDraft = Pick<Routine, 'name' | 'prompt' | 'startUrl' | 'everyMinutes' | 'dailyAt'>;

/** The longest interval: seven days. */
export const EVERY_MAX = 7 * 24 * 60;

export const routinesStorage = createStorage<Routine[]>('nb.routines', [], { liveUpdate: true });

/** Why a routine cannot be saved, or null. Messages are i18n keys for the editor. */
export function checkRoutine(
  r: RoutineDraft,
): 'routine.error.name' | 'routine.error.prompt' | 'routine.error.url' | 'routine.error.schedule' | null {
  if (!r.name.trim()) return 'routine.error.name';
  if (!r.prompt.trim()) return 'routine.error.prompt';
  if (r.startUrl && !isStartUrl(r.startUrl)) return 'routine.error.url';
  const hasEvery = r.everyMinutes !== undefined;
  const hasDaily = !!r.dailyAt;
  if (hasEvery === hasDaily) return 'routine.error.schedule';
  if (hasEvery && (!Number.isInteger(r.everyMinutes) || r.everyMinutes! < 1 || r.everyMinutes! > EVERY_MAX)) {
    return 'routine.error.schedule';
  }
  if (hasDaily && !/^([01]\d|2[0-3]):[0-5]\d$/.test(r.dailyAt!)) return 'routine.error.schedule';
  return null;
}

/** Whether a routine should run now, given its last run. */
export function isDue(routine: Routine, now: Date): boolean {
  if (!routine.enabled) return false;
  const last = routine.lastRunAt ? new Date(routine.lastRunAt) : null;
  if (routine.everyMinutes !== undefined) {
    return !last || now.getTime() - last.getTime() >= routine.everyMinutes * 60_000;
  }
  if (routine.dailyAt) {
    const [hour, minute] = routine.dailyAt.split(':').map(Number);
    const today = new Date(now);
    today.setHours(hour, minute, 0, 0);
    return now.getTime() >= today.getTime() && (!last || last.getTime() < today.getTime());
  }
  return false;
}

/** When a routine will run next from `now`, for the settings list; null when it is off. */
export function nextRun(routine: Routine, now: Date): Date | null {
  if (!routine.enabled) return null;
  if (routine.everyMinutes !== undefined) {
    if (!routine.lastRunAt) return now;
    return new Date(new Date(routine.lastRunAt).getTime() + routine.everyMinutes * 60_000);
  }
  if (!routine.dailyAt) return null;
  const [hour, minute] = routine.dailyAt.split(':').map(Number);
  const next = new Date(now);
  next.setHours(hour, minute, 0, 0);
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
  return next;
}

/** Adds or updates a routine. Returns its id. */
export async function saveRoutine(
  routine: Omit<Routine, 'id' | 'createdAt'> & { id?: string; createdAt?: string },
): Promise<string> {
  const id = routine.id ?? newId();
  const saved: Routine = {
    id,
    name: routine.name.trim(),
    prompt: routine.prompt.trim(),
    ...(routine.startUrl ? { startUrl: routine.startUrl } : {}),
    ...(routine.everyMinutes !== undefined ? { everyMinutes: routine.everyMinutes } : {}),
    ...(routine.dailyAt ? { dailyAt: routine.dailyAt } : {}),
    enabled: routine.enabled,
    ...(routine.lastRunAt ? { lastRunAt: routine.lastRunAt } : {}),
    createdAt: routine.createdAt ?? new Date().toISOString(),
  };
  await routinesStorage.set(list => [...list.filter(r => r.id !== id), saved]);
  return id;
}

export async function deleteRoutine(id: string): Promise<void> {
  await routinesStorage.set(list => list.filter(r => r.id !== id));
}

export async function setRoutineEnabled(id: string, enabled: boolean): Promise<void> {
  await routinesStorage.set(list => list.map(r => (r.id === id ? { ...r, enabled } : r)));
}
