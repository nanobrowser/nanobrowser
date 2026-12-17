// Pause on user input: while a run works, the conversation's pages watch for real pointer, key and wheel events from
// the user. When one arrives, the run pauses and the panel offers Resume. The agent's own input is held back so it
// never pauses itself.
import type { RunManager } from './run-manager';

export type InputMode = 'watch' | 'unwatch' | 'hold' | 'release';

/** Whether a page event should pause the run: only trusted input from the user, never while the agent is acting. */
export function shouldPauseForInput(event: { isTrusted?: boolean }, held: boolean): boolean {
  return event.isTrusted === true && !held;
}

/**
 * Runs in the page's isolated world, passed whole to chrome.scripting.executeScript. One handler drains all three
 * events; `hold` is set around each of the agent's own tool calls.
 */
export function watchPageInput(mode: InputMode): void {
  const KEY = '__nanobrowserInput';
  type State = { on: boolean; held: boolean; handler: ((e: Event) => void) | null };
  const g = globalThis as unknown as Record<string, State | undefined>;
  const state: State = g[KEY] ?? { on: false, held: false, handler: null };
  g[KEY] = state;
  if (mode === 'hold') {
    state.held = true;
    return;
  }
  if (mode === 'release') {
    state.held = false;
    return;
  }
  const events = ['pointerdown', 'keydown', 'wheel'] as const;
  if (mode === 'watch') {
    if (state.on) return;
    state.on = true;
    state.handler = e => {
      if (!e.isTrusted || state.held) return;
      try {
        void chrome.runtime.sendMessage({ type: 'nb-page-input' }).catch(() => undefined);
      } catch {
        // The extension context is gone: nothing to tell.
      }
    };
    for (const name of events) addEventListener(name, state.handler, { capture: true, passive: true });
    return;
  }
  state.on = false;
  if (state.handler) {
    for (const name of events) removeEventListener(name, state.handler, true);
    state.handler = null;
  }
}

async function inject(tabId: number, mode: InputMode): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: watchPageInput,
    args: [mode],
    injectImmediately: true,
  });
}

export async function setInputWatch(tabId: number, on: boolean): Promise<void> {
  await inject(tabId, on ? 'watch' : 'unwatch');
}

export async function setInputHold(tabId: number, held: boolean): Promise<void> {
  await inject(tabId, held ? 'hold' : 'release');
}

/** Messages from the injected page script, and new documents in watched tabs. Registered at worker start. */
export function listenForPageInput(manager: RunManager): void {
  chrome.runtime.onMessage.addListener((message: unknown, sender) => {
    if (sender.id !== chrome.runtime.id) return;
    const m = message as { type?: string };
    if (m?.type !== 'nb-page-input') return;
    const tabId = sender.tab?.id;
    if (tabId !== undefined) void manager.pauseForInput(tabId).catch(() => undefined);
  });
  chrome.webNavigation.onCommitted.addListener(details => {
    if (details.frameId === 0) void manager.refreshInputWatch(details.tabId).catch(() => undefined);
  });
}
