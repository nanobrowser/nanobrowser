import { describe, expect, it, vi } from 'vitest';

describe('TabScope storage', () => {
  it('recovers from a damaged stored scope and keeps its readable bindings', async () => {
    vi.stubGlobal('chrome', {
      sidePanel: { setPanelBehavior: vi.fn(async () => undefined) },
      runtime: { id: 'test' },
      action: { onClicked: { addListener: vi.fn() } },
      commands: { onCommand: { addListener: vi.fn() } },
      storage: {
        session: {
          get: vi.fn(async () => ({
            'nb.scope': {
              tabs: {
                bad: { conversationId: 'x' },
                '5': { conversationId: 'c1', origin: 'nonsense' },
                '6': { conversationId: 9, origin: 'user' },
              },
              groups: null,
            },
          })),
          set: vi.fn(async () => undefined),
        },
      },
      tabs: {
        onRemoved: { addListener: vi.fn() },
        onActivated: { addListener: vi.fn() },
        onUpdated: { addListener: vi.fn() },
      },
    });
    const { TabScope } = await import('../bindings');
    const scope = new TabScope({ blocked: () => [], changed: () => undefined });
    expect(await scope.conversationOf(5)).toBe('c1');
    expect(await scope.originOf(5)).toBe('start');
    expect(await scope.conversationOf(6)).toBeNull();
    expect(await scope.tabsOf('c1')).toEqual([5]);
    vi.unstubAllGlobals();
  });
});
