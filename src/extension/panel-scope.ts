// The side panel's scope, and in global mode the conversation it shows. A global conversation is kept in storage.local,
// since it outlives the browser session the way the conversation it names does. A panel per tab keeps the tab's
// conversation in TabScope, where the tab lives.
import { DEFAULT_SETTINGS, settingsStorage } from '@src/store/settings';
import type { ConversationScope } from '@src/store/settings';

const LAST_KEY = 'nb.panel.lastConversation';

/** The setting, read when a command needs it: the user may change it while the worker runs. */
export async function conversationScope(): Promise<ConversationScope> {
  return ((await settingsStorage.get()) ?? DEFAULT_SETTINGS).conversationScope;
}

/**
 * The conversation a panel shows when it subscribes. Only an id asks for that conversation: the panel sends null on its
 * first subscribe, and null and undefined both mean what the scope shows — the last global conversation, or the tab's.
 * New chat and a deletion clear the remembered conversation first, so they still open an empty chat.
 */
export function panelConversation(
  scope: ConversationScope,
  requested: string | null | undefined,
  global: string | null,
  tab: string | null,
): string | null {
  if (requested) return requested;
  return scope === 'global' ? global : tab;
}

/** The conversation the global panel showed last: for a panel that opens on another tab or in a new window. */
export async function lastGlobalConversation(): Promise<string | null> {
  return ((await chrome.storage.local.get(LAST_KEY))[LAST_KEY] as string | undefined) ?? null;
}

/** Remembers the global panel's conversation; null forgets it, for a new chat or its deletion. */
export async function rememberGlobalConversation(conversationId: string | null): Promise<void> {
  if (conversationId) await chrome.storage.local.set({ [LAST_KEY]: conversationId });
  else await chrome.storage.local.remove(LAST_KEY);
}
