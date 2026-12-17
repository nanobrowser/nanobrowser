import { describe, expect, it, vi } from 'vitest';
import { createStorage } from '../storage';
import { mergeSettings, mergeProviders, DEFAULT_SETTINGS } from '../settings';

function fakeChromeStorage() {
  const data: Record<string, unknown> = {};
  const listeners: Array<(changes: Record<string, { newValue?: unknown }>) => void> = [];
  const area = {
    get: vi.fn(async (keys: string[]) => Object.fromEntries(keys.filter(k => k in data).map(k => [k, data[k]]))),
    set: vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(data, items);
      const changes = Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { newValue: v }]));
      listeners.forEach(l => l(changes));
    }),
    onChanged: { addListener: (l: (typeof listeners)[number]) => listeners.push(l) },
  };
  return { data, area };
}

describe('createStorage', () => {
  it('reads the fallback, writes, updates with a function and notifies', async () => {
    const { area, data } = fakeChromeStorage();
    vi.stubGlobal('chrome', { storage: { local: area } });
    const storage = createStorage('k', 1, { liveUpdate: true });
    expect(await storage.get()).toBe(1);
    const listener = vi.fn();
    storage.subscribe(listener);
    await storage.set(5);
    await storage.set(prev => prev + 1);
    expect(data.k).toBe(6);
    expect(storage.getSnapshot()).toBe(6);
    expect(listener).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('restores the cached value when a write is refused', async () => {
    const { area } = fakeChromeStorage();
    vi.stubGlobal('chrome', { storage: { local: area } });
    const storage = createStorage('k', 1);
    await storage.get();
    area.set.mockRejectedValueOnce(new Error('quota exceeded'));
    await expect(storage.set(9)).rejects.toThrow('quota exceeded');
    expect(storage.getSnapshot()).toBe(1);
    vi.unstubAllGlobals();
  });

  it('merges stored settings over the defaults', () => {
    expect(mergeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(mergeSettings({ turnCap: 7 }).turnCap).toBe(7);
    expect(mergeSettings({ turnCap: 7 }).defaultMode).toBe('ask');
  });

  it('falls back for wrongly typed stored settings instead of passing them through', () => {
    const merged = mergeSettings({
      turnCap: 'many',
      jevThreshold: 99,
      guideMode: 'yes',
      defaultMode: 'turbo',
      theme: 'neon',
      uiLanguage: 'fr',
      customInstructions: 42,
      defaultModel: { providerId: 3, model: null },
      voiceModel: { providerId: 'p', model: 'm' },
    });
    expect(merged.turnCap).toBe(DEFAULT_SETTINGS.turnCap);
    expect(merged.jevThreshold).toBe(0.99);
    expect(merged.guideMode).toBe(false);
    expect(merged.defaultMode).toBe('ask');
    expect(merged.theme).toBe('system');
    expect(merged.uiLanguage).toBe('auto');
    expect(merged.customInstructions).toBe('');
    expect(merged.defaultModel).toBeNull();
    expect(merged.voiceModel).toEqual({ providerId: 'p', model: 'm' });
    expect(mergeSettings({ turnCap: -5 }).turnCap).toBe(1);
    expect(mergeSettings('bad').turnCap).toBe(DEFAULT_SETTINGS.turnCap);
  });

  it('keeps well-formed providers and drops damaged entries and model rows', () => {
    expect(
      mergeProviders([
        null,
        { id: 'p1', kind: 'unknown', name: 'Old' },
        {
          id: 'p2',
          kind: 'openai-compatible',
          name: 'Gateway',
          baseUrl: 'https://gateway.example/v1',
          models: [{ name: 'm1' }, null, { name: 5 }],
          headers: { 'X-Key': 'k', Bad: 2 },
          use: 'chat',
        },
      ]),
    ).toEqual([
      {
        id: 'p2',
        kind: 'openai-compatible',
        name: 'Gateway',
        baseUrl: 'https://gateway.example/v1',
        models: [{ name: 'm1' }],
        headers: { 'X-Key': 'k' },
        use: 'chat',
      },
    ]);
    expect(mergeProviders({ not: 'an array' })).toEqual([]);
  });
});

describe('decideWrite: the mode and the site rule', () => {
  it.each([
    ['ask', undefined, 'ask'],
    ['auto', undefined, 'run'],
    ['ask', 'allow', 'run'],
    ['auto', 'allow', 'run'],
    ['ask', 'ask', 'ask'],
    ['auto', 'ask', 'ask'],
  ] as const)('mode %s, rule %s → %s', async (mode, rule, expected) => {
    const { decideWrite } = await import('../settings');
    expect(decideWrite(mode, rule)).toBe(expected);
  });
});
