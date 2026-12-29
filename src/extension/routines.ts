// Runs saved routines on a one-minute alarm. A routine opens a new background tab, creates a conversation in Ask
// mode, and sends its prompt through the RunManager. With no panel in view, Chrome's notification says when the run
// needs the user or ends.
import type { RunManager } from './run-manager';
import { isDue, routinesStorage } from '@src/store/routines';

export const ROUTINES_ALARM = 'nb-routines';

/** Starts the alarm and its listener. Listeners are registered synchronously at worker start. */
export function startRoutines(manager: RunManager): void {
  if (!globalThis.chrome?.alarms) return;
  void chrome.alarms.create(ROUTINES_ALARM, { periodInMinutes: 1 }).catch(() => undefined);
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name !== ROUTINES_ALARM) return;
    void runDueRoutines(manager).catch(error => console.error('[routines] run failed', error));
  });
}

/** Runs every routine that is due at `now`, and returns their ids. */
export async function runDueRoutines(manager: RunManager, now = new Date()): Promise<string[]> {
  const routines = await routinesStorage.get();
  const ran: string[] = [];
  for (const routine of routines) {
    if (!isDue(routine, now)) continue;
    // Record the attempt first, so a slow start cannot fire the same routine on the next tick.
    await routinesStorage.set(list =>
      list.map(r => (r.id === routine.id ? { ...r, lastRunAt: now.toISOString() } : r)),
    );
    try {
      if (await manager.startRoutine(routine)) ran.push(routine.id);
    } catch (error) {
      console.error('[routines] start failed', routine.name, error);
    }
  }
  return ran;
}
