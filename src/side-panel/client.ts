// The panel's end of the panel protocol. The port reconnects when the worker restarts, and subscribes again with the
// last sequence number it saw, so it gets what it missed. Commands sent while the worker is away wait in a queue.
import { PANEL_PORT_NAME } from '@src/ui/protocol';
import type { PanelCommand, PanelEvent } from '@src/ui/protocol';

export class PanelClient {
  #port: chrome.runtime.Port | null = null;
  #listeners = new Set<(event: PanelEvent) => void>();
  #lastSeq: number | undefined;
  #subscription: { tabId: number; conversationId: string | null } | null = null;
  #outbox: PanelCommand[] = [];
  #reconnect: ReturnType<typeof setTimeout> | null = null;
  #retryMs = 300;
  #needsResubscribe = false;
  #closed = false;

  constructor(readonly tabId: number) {}

  #post(port: chrome.runtime.Port, command: PanelCommand): boolean {
    try {
      port.postMessage(command);
      return true;
    } catch {
      return false;
    }
  }

  #open(): chrome.runtime.Port | null {
    if (this.#port) return this.#port;
    if (this.#closed) return null;
    let port: chrome.runtime.Port;
    try {
      port = chrome.runtime.connect({ name: PANEL_PORT_NAME });
    } catch {
      this.#scheduleReconnect();
      return null;
    }
    port.onMessage.addListener((event: PanelEvent) => {
      if (event.type === 'bound') {
        this.#subscription = { tabId: this.tabId, conversationId: event.conversationId };
        this.#lastSeq = undefined;
      }
      if (event.seq) this.#lastSeq = event.seq;
      for (const listener of this.#listeners) {
        try {
          listener(event);
        } catch (error) {
          console.error('[panel] event listener failed', error);
        }
      }
    });
    port.onDisconnect.addListener(() => {
      if (this.#port !== port) return;
      this.#port = null;
      this.#needsResubscribe = true;
      this.#scheduleReconnect();
    });
    this.#port = port;
    this.#retryMs = 300;
    if (this.#needsResubscribe) {
      const sub = this.#subscription;
      if (sub) {
        this.#post(port, {
          type: 'subscribe',
          tabId: this.tabId,
          conversationId: sub.conversationId,
          sinceSeq: sub.conversationId ? this.#lastSeq : undefined,
        });
      }
      this.#needsResubscribe = false;
    }
    const pending = this.#outbox;
    this.#outbox = [];
    for (let i = 0; i < pending.length; i++) {
      if (this.#post(port, pending[i]!)) continue;
      // The port failed during the flush: keep the rest for the next connection.
      this.#outbox.unshift(...pending.slice(i));
      if (this.#port === port) this.#port = null;
      this.#needsResubscribe = true;
      this.#scheduleReconnect();
      return null;
    }
    return port;
  }

  #scheduleReconnect(): void {
    if (this.#closed || this.#reconnect) return;
    this.#reconnect = setTimeout(() => {
      this.#reconnect = null;
      if (this.#closed) return;
      if (!this.#open()) this.#scheduleReconnect();
    }, this.#retryMs);
    this.#retryMs = Math.min(5_000, this.#retryMs * 2);
  }

  send(command: PanelCommand): void {
    if (this.#closed) return;
    const port = this.#port ?? this.#open();
    if (port && this.#post(port, command)) return;
    if (port && this.#port === port) {
      this.#port = null;
      this.#needsResubscribe = true;
    }
    this.#outbox.push(command);
    this.#scheduleReconnect();
  }

  subscribe(conversationId: string | null = null): void {
    this.#subscription = { tabId: this.tabId, conversationId };
    // The subscribe command itself replaces the automatic resubscribe on the next connection.
    if (this.#needsResubscribe && !this.#port) {
      this.#needsResubscribe = false;
      this.#outbox.push({ type: 'subscribe', tabId: this.tabId, conversationId });
      this.#scheduleReconnect();
      return;
    }
    this.send({ type: 'subscribe', tabId: this.tabId, conversationId });
  }

  onEvent(listener: (event: PanelEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  close(): void {
    this.#closed = true;
    if (this.#reconnect) clearTimeout(this.#reconnect);
    this.#reconnect = null;
    this.#port?.disconnect();
    this.#port = null;
  }
}

/** The tab this panel belongs to: the active tab of its window when the panel loads. */
export async function panelTabId(): Promise<number> {
  // Unattended checks open the panel page in a tab of its own and name the tab it stands for. Only autorun builds read
  // this; a normal build takes nothing from the address.
  if (import.meta.env.WXT_AUTORUN_URL) {
    const named = /[#&]tab=(\d+)/.exec(location.hash)?.[1];
    if (named) return Number(named);
  }
  let tab: chrome.tabs.Tab | undefined;
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch (error) {
    throw new Error(
      `The panel could not find its active tab: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (tab?.id === undefined) throw new Error('The panel has no tab');
  return tab.id;
}
