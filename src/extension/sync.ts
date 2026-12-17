// Chrome Sync for the user's data: the settings, providers, API keys and site rules in chrome.storage.local are
// mirrored to chrome.storage.sync, so reinstalling Nanobrowser in a Chrome profile signed in to the same account gets
// them back. Local storage stays the store every page reads and writes; the worker is the only writer of the sync area.
//
// The sync area holds one metadata item and base64 JSON chunks of each stored key, 6,000 characters each, so a large
// provider list or many site rules stay under Chrome's 8 KB per-item limit. Each side of a change carries a timestamp
// and a writer id: a local edit bumps the timestamp and is pushed after a short pause, and a synced copy from another
// writer with a newer timestamp replaces the local keys. Turning sync off deletes the synced copy; the removal tells
// the user's other profiles to turn it off too.
import { DEFAULT_SETTINGS, SYNC_STATUS_KEY, mergeSettings } from '@src/store/settings';
import type { SyncState, SyncStatus } from '@src/store/settings';

export const SYNC_KEYS = ['nb.settings', 'nb.providers', 'nb.keys', 'nb.siteRules'] as const;
export type SyncKey = (typeof SYNC_KEYS)[number];

const PREFIX = 'nb.sync.';
export const META_KEY = `${PREFIX}meta`;
const STATE_KEY = 'nb.syncState';
const CLIENT_KEY = 'nb.syncClient';
export const CHUNK_SIZE = 6000;
const DEBOUNCE_MS = 1500;
const REMOTE_DELAY_MS = 200;

const PART: Record<SyncKey, string> = {
  'nb.settings': 'settings',
  'nb.providers': 'providers',
  'nb.keys': 'keys',
  'nb.siteRules': 'siteRules',
};

/** What a key absent from the synced copy means locally: its empty value. */
const EMPTY: Record<SyncKey, unknown> = {
  'nb.settings': DEFAULT_SETTINGS,
  'nb.providers': [],
  'nb.keys': {},
  'nb.siteRules': {},
};

export interface SyncMeta {
  v: 1;
  updatedAt: number;
  writer: string;
  /** How many chunk items each stored key has; a key not here is absent. */
  parts: Partial<Record<SyncKey, number>>;
}

interface SyncStateValue {
  updatedAt: number;
  writer: string;
}

const partKey = (key: SyncKey, index: number) => `${PREFIX}${PART[key]}.${index}`;

/** A stored value as base64 of its UTF-8 JSON, so a chunk is 6,000 bytes of plain ASCII. */
export function encodeSyncValue(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function decodeSyncValue(encoded: string): unknown {
  const binary = atob(encoded);
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function chunkSyncValue(encoded: string): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < encoded.length; i += CHUNK_SIZE) chunks.push(encoded.slice(i, i + CHUNK_SIZE));
  return chunks.length ? chunks : [''];
}

function readMeta(raw: unknown): SyncMeta | null {
  if (!raw || typeof raw !== 'object') return null;
  const meta = raw as Partial<SyncMeta>;
  if (meta.v !== 1 || typeof meta.updatedAt !== 'number' || typeof meta.writer !== 'string') return null;
  if (!meta.parts || typeof meta.parts !== 'object') return null;
  return meta as SyncMeta;
}

// --- Worker-side state ---------------------------------------------------------------------------------------------

let client: Promise<string> | null = null;
let chain: Promise<unknown> = Promise.resolve();
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let pullTimer: ReturnType<typeof setTimeout> | null = null;
let listening = false;

/** One read-modify-write at a time, so a push and a pull never interleave. */
function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = chain.then(work, work);
  chain = next.catch(() => undefined);
  return next;
}

function clientId(): Promise<string> {
  client ??= (async () => {
    const stored = (await chrome.storage.local.get(CLIENT_KEY))[CLIENT_KEY];
    if (typeof stored === 'string' && stored) return stored;
    const id = crypto.randomUUID();
    await chrome.storage.local.set({ [CLIENT_KEY]: id });
    return id;
  })();
  return client;
}

async function readState(): Promise<SyncStateValue | undefined> {
  const stored = (await chrome.storage.local.get(STATE_KEY))[STATE_KEY] as SyncStateValue | undefined;
  return stored && typeof stored.updatedAt === 'number' && typeof stored.writer === 'string' ? stored : undefined;
}

async function enabled(): Promise<boolean> {
  const stored = (await chrome.storage.local.get('nb.settings'))['nb.settings'];
  return mergeSettings(stored).syncSettings !== false;
}

async function setStatus(status: SyncStatus): Promise<void> {
  await chrome.storage.local.set({ [SYNC_STATUS_KEY]: status });
}

/** Marks the local copy as newer than anything synced, so its edit is pushed and a stale copy cannot replace it. */
async function touchLocal(): Promise<SyncStateValue> {
  const previous = await readState();
  const state: SyncStateValue = {
    updatedAt: Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1),
    writer: await clientId(),
  };
  await chrome.storage.local.set({ [STATE_KEY]: state });
  return state;
}

async function clearSyncedCopy(): Promise<void> {
  const raw = await chrome.storage.sync.get(null);
  const keys = Object.keys(raw).filter(key => key.startsWith(PREFIX));
  if (keys.length) await chrome.storage.sync.remove(keys);
}

function failureState(error: unknown): SyncState {
  const message = error instanceof Error ? error.message : String(error);
  if (/MAX_WRITE|MAX_SUSTAINED_WRITE/i.test(message)) return 'rate-limited';
  if (/QUOTA|MAX_ITEMS/i.test(message)) return 'too-large';
  return 'error';
}

async function push(): Promise<void> {
  if (!(await enabled())) {
    await setStatus({ state: 'off' });
    return;
  }
  const id = await clientId();
  const localRaw = await chrome.storage.local.get([...SYNC_KEYS]);
  let state = await readState();
  if (!state || state.writer !== id) state = await touchLocal();
  const items: Record<string, unknown> = {};
  const parts: Partial<Record<SyncKey, number>> = {};
  for (const key of SYNC_KEYS) {
    if (!(key in localRaw)) continue;
    const chunks = chunkSyncValue(encodeSyncValue(localRaw[key]));
    chunks.forEach((chunk, index) => (items[partKey(key, index)] = chunk));
    parts[key] = chunks.length;
  }
  const meta: SyncMeta = { v: 1, updatedAt: state.updatedAt, writer: id, parts };
  items[META_KEY] = meta;
  const existing = await chrome.storage.sync.get(null);
  const stale = Object.keys(existing).filter(key => key.startsWith(PREFIX) && !(key in items));
  try {
    await chrome.storage.sync.set(items);
    if (stale.length) await chrome.storage.sync.remove(stale);
    await setStatus({ state: 'synced', at: state.updatedAt });
  } catch (error) {
    console.error('[sync] push failed', error);
    await setStatus({ state: failureState(error) });
  }
}

async function pull(meta: SyncMeta, synced: Record<string, unknown>): Promise<void> {
  const values: Record<string, unknown> = {};
  for (const key of SYNC_KEYS) {
    const count = meta.parts[key];
    if (count === undefined) {
      values[key] = EMPTY[key];
      continue;
    }
    const chunks: string[] = [];
    for (let index = 0; index < count; index++) {
      const chunk = synced[partKey(key, index)];
      if (typeof chunk !== 'string') throw new Error(`missing chunk ${key} ${index}`);
      chunks.push(chunk);
    }
    values[key] = decodeSyncValue(chunks.join(''));
  }
  const state: SyncStateValue = { updatedAt: meta.updatedAt, writer: meta.writer };
  // Data and state go in one write, so the local-change listener knows this was a pull and not an edit to send back.
  await chrome.storage.local.set({ ...values, [STATE_KEY]: state });
  await setStatus({ state: 'synced', at: meta.updatedAt });
}

async function pullSafe(meta: SyncMeta, synced: Record<string, unknown>): Promise<void> {
  try {
    await pull(meta, synced);
  } catch (error) {
    console.error('[sync] pull failed', error);
    await setStatus({ state: 'error' });
  }
}

function schedulePush(): void {
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void serial(push).catch(error => console.error('[sync] push failed', error));
  }, DEBOUNCE_MS);
}

function schedulePull(): void {
  if (pullTimer) clearTimeout(pullTimer);
  pullTimer = setTimeout(() => {
    pullTimer = null;
    void serial(applyRemote).catch(error => console.error('[sync] pull failed', error));
  }, REMOTE_DELAY_MS);
}

async function onLocalChanged(changes: Record<string, chrome.storage.StorageChange>): Promise<void> {
  if (!SYNC_KEYS.some(key => key in changes)) return;
  // A pull writes the data and the state together; that is not a local edit to send back.
  if (STATE_KEY in changes) return;
  if (!(await enabled())) {
    if (pushTimer) {
      clearTimeout(pushTimer);
      pushTimer = null;
    }
    await clearSyncedCopy();
    await setStatus({ state: 'off' });
    return;
  }
  await touchLocal();
  await setStatus({ state: 'pending' });
  schedulePush();
}

async function applyRemote(): Promise<void> {
  const id = await clientId();
  const raw = await chrome.storage.sync.get(null);
  const meta = readMeta(raw[META_KEY]);
  if (!meta) {
    // The synced copy is gone: another profile turned sync off or cleared it.
    if (await enabled()) {
      const stored = (await chrome.storage.local.get('nb.settings'))['nb.settings'];
      await chrome.storage.local.set({ 'nb.settings': { ...mergeSettings(stored), syncSettings: false } });
    }
    await setStatus({ state: 'off' });
    return;
  }
  if (meta.writer === id) return;
  const state = await readState();
  if (state && state.updatedAt >= meta.updatedAt) return;
  await pullSafe(meta, raw);
}

async function initial(): Promise<void> {
  const id = await clientId();
  if (!(await enabled())) {
    await setStatus({ state: 'off' });
    return;
  }
  const raw = await chrome.storage.sync.get(null);
  const meta = readMeta(raw[META_KEY]);
  const state = await readState();
  const localRaw = await chrome.storage.local.get([...SYNC_KEYS]);
  if (!meta) {
    if (SYNC_KEYS.some(key => key in localRaw) || state) await push();
    else await setStatus({ state: 'synced', at: Date.now() });
    return;
  }
  if (state) {
    if (state.updatedAt > meta.updatedAt) await push();
    else if (state.updatedAt < meta.updatedAt) await pullSafe(meta, raw);
    else if (state.writer !== meta.writer && meta.writer !== id) await pullSafe(meta, raw);
    return;
  }
  // No local state yet: an existing install keeps its local data and seeds the synced copy; a fresh install takes
  // the synced copy back.
  if (SYNC_KEYS.some(key => key in localRaw)) await push();
  else await pullSafe(meta, raw);
}

/** Registers the storage listeners and starts the worker's first sync, once the upgrade from the old version ends. */
export function startSync(after?: Promise<unknown>): Promise<void> {
  if (!listening) {
    listening = true;
    chrome.storage.local.onChanged.addListener(changes => {
      void serial(() => onLocalChanged(changes)).catch(error => console.error('[sync] local change failed', error));
    });
    chrome.storage.sync.onChanged.addListener(changes => {
      if (Object.keys(changes).some(key => key.startsWith(PREFIX))) schedulePull();
    });
  }
  return serial(async () => {
    if (after) await after.catch(() => undefined);
    await initial();
  }).catch(async error => {
    console.error('[sync] start failed', error);
    await setStatus({ state: 'error' });
  });
}

/** For the tests: forget the worker's listeners, timers and queued work, as a new worker start would. */
export function resetSyncForTests(): void {
  if (pushTimer) clearTimeout(pushTimer);
  if (pullTimer) clearTimeout(pullTimer);
  pushTimer = null;
  pullTimer = null;
  listening = false;
  chain = Promise.resolve();
  client = null;
}
