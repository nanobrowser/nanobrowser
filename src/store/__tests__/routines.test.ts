import { describe, expect, it } from 'vitest';
import { checkRoutine, isDue, nextRun } from '../routines';
import type { Routine } from '../routines';

const base: Routine = {
  id: 'r1',
  name: 'Morning check',
  prompt: 'Check the prices.',
  enabled: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

describe('checkRoutine', () => {
  it('needs a name, a prompt, a valid start URL and one valid schedule', () => {
    expect(checkRoutine({ ...base, everyMinutes: 60 })).toBeNull();
    expect(checkRoutine({ ...base, dailyAt: '09:30' })).toBeNull();
    expect(checkRoutine({ ...base, name: ' ', everyMinutes: 60 })).toBe('routine.error.name');
    expect(checkRoutine({ ...base, prompt: ' ', everyMinutes: 60 })).toBe('routine.error.prompt');
    expect(checkRoutine({ ...base, everyMinutes: 60, startUrl: 'file:///etc/passwd' })).toBe('routine.error.url');
    expect(checkRoutine({ ...base })).toBe('routine.error.schedule');
    expect(checkRoutine({ ...base, everyMinutes: 60, dailyAt: '09:00' })).toBe('routine.error.schedule');
    expect(checkRoutine({ ...base, everyMinutes: 0 })).toBe('routine.error.schedule');
    expect(checkRoutine({ ...base, everyMinutes: 7 * 24 * 60 + 1 })).toBe('routine.error.schedule');
    expect(checkRoutine({ ...base, dailyAt: '24:00' })).toBe('routine.error.schedule');
  });
});

describe('isDue', () => {
  const now = new Date(2026, 0, 10, 10, 0, 0);

  it('runs an interval routine when never run or after the interval', () => {
    expect(isDue({ ...base, everyMinutes: 60 }, now)).toBe(true);
    expect(
      isDue({ ...base, everyMinutes: 60, lastRunAt: new Date(now.getTime() - 59 * 60_000).toISOString() }, now),
    ).toBe(false);
    expect(
      isDue({ ...base, everyMinutes: 60, lastRunAt: new Date(now.getTime() - 60 * 60_000).toISOString() }, now),
    ).toBe(true);
  });

  it('runs a daily routine once at its local time', () => {
    const nine = new Date(2026, 0, 10, 9, 0, 0);
    expect(isDue({ ...base, dailyAt: '09:00' }, new Date(2026, 0, 10, 8, 59, 0))).toBe(false);
    expect(isDue({ ...base, dailyAt: '09:00' }, nine)).toBe(true);
    expect(isDue({ ...base, dailyAt: '09:00', lastRunAt: nine.toISOString() }, now)).toBe(false);
    expect(isDue({ ...base, dailyAt: '09:00', lastRunAt: nine.toISOString() }, new Date(2026, 0, 11, 9, 0, 0))).toBe(
      true,
    );
  });

  it('does not run a disabled routine', () => {
    expect(isDue({ ...base, enabled: false, everyMinutes: 60 }, now)).toBe(false);
  });

  it('treats a bad last-run date as never run, and ignores bad schedules', () => {
    expect(isDue({ ...base, everyMinutes: 60, lastRunAt: 'not-a-date' }, now)).toBe(true);
    expect(isDue({ ...base, everyMinutes: 0 }, now)).toBe(false);
    expect(isDue({ ...base, everyMinutes: Number.NaN }, now)).toBe(false);
    expect(isDue({ ...base, dailyAt: '99:99' }, now)).toBe(false);
  });
});

describe('nextRun', () => {
  it('gives the next time for an interval or daily routine, and null when off', () => {
    const now = new Date(2026, 0, 10, 10, 0, 0);
    expect(nextRun({ ...base, everyMinutes: 60 }, now)).toEqual(now);
    const last = new Date(2026, 0, 10, 9, 30, 0);
    expect(nextRun({ ...base, everyMinutes: 60, lastRunAt: last.toISOString() }, now)).toEqual(
      new Date(2026, 0, 10, 10, 30, 0),
    );
    expect(nextRun({ ...base, dailyAt: '09:00' }, now)).toEqual(new Date(2026, 0, 11, 9, 0, 0));
    expect(nextRun({ ...base, dailyAt: '11:00' }, now)).toEqual(new Date(2026, 0, 10, 11, 0, 0));
    expect(nextRun({ ...base, enabled: false, everyMinutes: 60 }, now)).toBeNull();
    expect(nextRun({ ...base, everyMinutes: 60, lastRunAt: 'not-a-date' }, now)).toEqual(now);
    expect(nextRun({ ...base, everyMinutes: 0 }, now)).toBeNull();
    expect(nextRun({ ...base, dailyAt: '99:99' }, now)).toBeNull();
  });
});
