// Chrome Sync: the chunked encoding, the first push and pull, local edits, remote edits, turning sync off on one
// profile and a quota error.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHUNK_SIZE,
  META_KEY,
  SYNC_KEYS,
  chunkSyncValue,
  decodeSyncValue,
  encodeSyncValue,
  resetSyncForTests,
  startSync,
} from '../sync';

type Change = { oldValue?: unknown; newValue?: unknown };
type Listener = (changes: Record<string, Change>) => void;

function fakeArea(data: Record<string, unknown>) {
  const listeners: Listener[] = [];
  const emit = (changes: Record<string, Change>) => listeners.forEach(listener => listener(changes));
  const area = {
    get: vi.fn(async (keys: string | string[] | null) => {
      if (keys === null) return { ...data };
      const list = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(list.filter(key => key in data).map(key => [key, data[key]]));
    }),
    set: vi.fn(async (items: Record<string, unknown>) => {
      const changes: Record<string, Change> = {};
      for (const [key, value] of Object.entries(items)) {
        changes[key] = { oldValue: data[key], newValue: value };
        data[key] = value;
      }
      emit(changes);
    }),
    remove: vi.fn(async (keys: string | string[]) => {
      const list = Array.isArray(keys) ? keys : [keys];
      const changes: Record<string, Change> = {};
      for (const key of list) {
        if (!(key in data)) continue;
        changes[key] = { oldValue: data[key] };
        delete data[key];
      }
      if (Object.keys(changes).length) emit(changes);
    }),
    onChanged: { addListener: (listener: Listener) => listeners.push(listener) },
  };
  return { area, data, emit };
}

const PARTS: Array<[string, string]> = [
  ['nb.settings', 'settings'],
  ['nb.providers', 'providers'],
  ['nb.keys', 'keys'],
  ['nb.siteRules', 'siteRules'],
];

/** Another profile's push into the sync area: its chunks, its meta, and the change event Chrome delivers. */
function writeOtherDevice(
  sync: ReturnType<typeof fakeArea>,
  values: Record<string, unknown>,
  updatedAt: number,
  writer = 'other-profile',
) {
  const items: Record<string, unknown> = {};
  const parts: Record<string, number> = {};
  for (const [key, part] of PARTS) {
    if (!(key in values)) continue;
    const chunks = chunkSyncValue(encodeSyncValue(values[key]));
    chunks.forEach((chunk, index) => (items[`nb.sync.${part}.${index}`] = chunk));
    parts[key] = chunks.length;
  }
  items[META_KEY] = { v: 1, updatedAt, writer, parts };
  return sync.area.set(items);
}

const SETTINGS = { defaultMode: 'ask', syncSettings: true, customInstructions: 'answer in 中文' };
const PROVIDERS = [
  {
    id: 'p',
    kind: 'openai-compatible',
    name: 'Local',
    baseUrl: 'http://127.0.0.1:18082/v1',
    models: [{ name: 'cx/transcribe' }],
  },
];
const KEYS = { p: 'sk-test-key' };

let local: ReturnType<typeof fakeArea>;
let sync: ReturnType<typeof fakeArea>;

beforeEach(() => {
  vi.useFakeTimers();
  resetSyncForTests();
  local = fakeArea({});
  sync = fakeArea({});
  vi.stubGlobal('chrome', { storage: { local: local.area, sync: sync.area } });
});

afterEach(() => {
  resetSyncForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Lets queued listener work settle without moving the clock. */
async function tick(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

/** Lets debounced work run and its storage promises settle. */
async function settle(ms = 2000): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  await tick();
}

describe('sync encoding', () => {
  it('round-trips UTF-8 JSON in chunks no larger than the chunk size', () => {
    const value = { name: '設定', text: 'x'.repeat(CHUNK_SIZE * 2 + 17) };
    const encoded = encodeSyncValue(value);
    const chunks = chunkSyncValue(encoded);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every(chunk => chunk.length <= CHUNK_SIZE)).toBe(true);
    expect(decodeSyncValue(chunks.join(''))).toEqual(value);
  });
});

describe('sync lifecycle', () => {
  it('seeds an empty sync area from an existing install', async () => {
    await local.area.set({ 'nb.settings': SETTINGS, 'nb.providers': PROVIDERS, 'nb.keys': KEYS });
    await startSync();
    const stored = sync.data[META_KEY] as { writer: string; parts: Record<string, number> };
    expect(stored.parts).toEqual({ 'nb.settings': 1, 'nb.providers': 1, 'nb.keys': 1 });
    expect(stored.writer).not.toBe('other-profile');
    expect((local.data['nb.syncStatus'] as { state: string }).state).toBe('synced');
  });

  it('restores a fresh install from the synced copy', async () => {
    await writeOtherDevice(sync, { 'nb.settings': SETTINGS, 'nb.providers': PROVIDERS, 'nb.keys': KEYS }, 1000);
    await startSync();
    expect(local.data['nb.settings']).toEqual(SETTINGS);
    expect(local.data['nb.providers']).toEqual(PROVIDERS);
    expect(local.data['nb.keys']).toEqual(KEYS);
    expect(local.data['nb.siteRules']).toEqual({});
    expect(local.data['nb.syncState']).toEqual({ updatedAt: 1000, writer: 'other-profile' });
  });

  it('pushes a local edit after the debounce and removes keys deleted locally', async () => {
    await writeOtherDevice(sync, { 'nb.settings': SETTINGS, 'nb.keys': KEYS }, 1000);
    await startSync();
    await local.area.set({ 'nb.keys': { p: 'sk-new-key' } });
    await tick();
    expect((local.data['nb.syncStatus'] as { state: string }).state).toBe('pending');
    await settle();
    const meta = sync.data[META_KEY] as { updatedAt: number; writer: string; parts: Record<string, number> };
    expect(meta.updatedAt).toBeGreaterThan(1000);
    expect(meta.writer).toBe(local.data['nb.syncClient']);
    const chunk = sync.data['nb.sync.keys.0'] as string;
    expect(decodeSyncValue(chunk)).toEqual({ p: 'sk-new-key' });

    // Deleting a key locally also drops its chunks from the synced copy.
    await local.area.remove(['nb.keys']);
    await settle();
    const after = sync.data[META_KEY] as { parts: Record<string, number> };
    expect(after.parts['nb.keys']).toBeUndefined();
    expect(sync.data['nb.sync.keys.0']).toBeUndefined();
    expect(after.parts['nb.settings']).toBe(1);
  });

  it('applies a newer copy from another profile and ignores its own echo', async () => {
    await local.area.set({ 'nb.settings': SETTINGS, 'nb.keys': KEYS });
    await startSync();
    const mine = local.data['nb.syncState'] as { updatedAt: number };
    await writeOtherDevice(
      sync,
      { 'nb.settings': { ...SETTINGS, theme: 'dark' }, 'nb.keys': { p: 'sk-remote' } },
      mine.updatedAt + 5000,
    );
    await settle(500);
    expect((local.data['nb.settings'] as { theme: string }).theme).toBe('dark');
    expect(local.data['nb.keys']).toEqual({ p: 'sk-remote' });

    // An older copy from another profile does not replace newer local data.
    await writeOtherDevice(sync, { 'nb.settings': { ...SETTINGS, theme: 'light' } }, 10);
    await settle(500);
    expect((local.data['nb.settings'] as { theme: string }).theme).toBe('dark');
  });

  it('deletes the synced copy when sync is turned off, and turns it back on when the switch is turned on', async () => {
    await local.area.set({ 'nb.settings': SETTINGS, 'nb.keys': KEYS });
    await startSync();
    await local.area.set({ 'nb.settings': { ...SETTINGS, syncSettings: false } });
    await settle();
    expect(Object.keys(sync.data).filter(key => key.startsWith('nb.sync.'))).toEqual([]);
    expect((local.data['nb.syncStatus'] as { state: string }).state).toBe('off');

    await local.area.set({ 'nb.settings': { ...SETTINGS, syncSettings: true } });
    await settle();
    expect((sync.data[META_KEY] as { parts: Record<string, number> }).parts['nb.keys']).toBe(1);
    expect((local.data['nb.syncStatus'] as { state: string }).state).toBe('synced');
  });

  it('turns sync off locally when another profile clears the synced copy', async () => {
    await writeOtherDevice(sync, { 'nb.settings': SETTINGS, 'nb.keys': KEYS }, 1000);
    await startSync();
    expect(local.data['nb.keys']).toEqual(KEYS);
    await sync.area.remove(Object.keys(sync.data));
    await settle(500);
    expect((local.data['nb.settings'] as { syncSettings: boolean }).syncSettings).toBe(false);
    expect((local.data['nb.syncStatus'] as { state: string }).state).toBe('off');
  });

  it('reports a quota error without touching local data', async () => {
    await local.area.set({ 'nb.settings': SETTINGS, 'nb.keys': KEYS });
    await startSync();
    sync.area.set.mockRejectedValueOnce(new Error('QUOTA_BYTES quota exceeded'));
    await local.area.set({ 'nb.keys': { p: 'sk-another' } });
    await settle();
    expect((local.data['nb.syncStatus'] as { state: string }).state).toBe('too-large');
    expect(local.data['nb.keys']).toEqual({ p: 'sk-another' });
    expect(Object.keys(local.data).filter(key => SYNC_KEYS.includes(key as (typeof SYNC_KEYS)[number]))).toHaveLength(
      2,
    );
  });
});
