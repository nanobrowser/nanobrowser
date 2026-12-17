import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HISTORY_MAX, historyStorage, readSnapshot, recordSnapshot, restoreSnapshot, sameValues } from '../history';

function fakeLocal() {
  const data: Record<string, unknown> = {};
  const area = {
    get: vi.fn(async (keys: string[]) => Object.fromEntries(keys.filter(k => k in data).map(k => [k, data[k]]))),
    set: vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(data, items);
      for (const [k, v] of Object.entries(items)) if (v === undefined) delete data[k];
    }),
    remove: vi.fn(async (keys: string[]) => {
      for (const k of keys) delete data[k];
    }),
    onChanged: { addListener: vi.fn() },
  };
  return { data, area };
}

let fake: ReturnType<typeof fakeLocal>;

beforeEach(async () => {
  vi.unstubAllGlobals();
  fake = fakeLocal();
  vi.stubGlobal('chrome', { storage: { local: fake.area } });
  await historyStorage.set([]);
});

describe('version history', () => {
  it('records distinct snapshots newest first and caps the list', async () => {
    expect(sameValues({ 'nb.memory': [] }, { 'nb.memory': [] })).toBe(true);
    expect(sameValues({ 'nb.memory': [] }, { 'nb.memory': [1] })).toBe(false);
    for (let i = 0; i < HISTORY_MAX + 2; i++) {
      await recordSnapshot({ 'nb.memory': [{ id: String(i) }] }, new Date(2026, 0, 1, 0, i));
    }
    const list = await historyStorage.get();
    expect(list).toHaveLength(HISTORY_MAX);
    expect(list[0].values['nb.memory']).toEqual([{ id: String(HISTORY_MAX + 1) }]);
    expect(await recordSnapshot({ 'nb.memory': [{ id: String(HISTORY_MAX + 1) }] })).toBe(false);
    expect(await historyStorage.get()).toHaveLength(HISTORY_MAX);
    expect(await recordSnapshot({})).toBe(false);
  });

  it('restores values and removes keys the snapshot did not have', async () => {
    fake.data['nb.settings'] = { theme: 'dark' };
    fake.data['nb.memory'] = [{ id: 'now' }];
    const snapshot = await readSnapshot();
    delete snapshot.shortcuts;
    await recordSnapshot(snapshot);
    fake.data['nb.settings'] = { theme: 'light' };
    fake.data['nb.personas'] = { activeId: null, items: [] };
    const entry = (await historyStorage.get())[0];
    await restoreSnapshot(entry);
    expect(fake.data['nb.settings']).toEqual({ theme: 'dark' });
    expect(fake.data['nb.memory']).toEqual([{ id: 'now' }]);
    expect(fake.data).not.toHaveProperty('nb.personas');
    // The replaced state was saved first, so the restore can be undone.
    expect((await historyStorage.get())[0].values['nb.settings']).toEqual({ theme: 'light' });
  });
});
