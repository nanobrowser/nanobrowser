// The side panel. By default it is one panel per window, shared by every tab: the worker enables it globally, so it
// stays open with its conversation and any run when the user switches tabs. In tab mode the manifest sets no default
// path, a tab has no panel until the user opens it there, and its panel shows the tab's conversation.
// `chrome.sidePanel.open` is accepted only inside the user's gesture, so it is called synchronously in the handler, before
// any await.
import { settingsStorage } from '@src/store/settings';
import type { ConversationScope } from '@src/store/settings';

export const PANEL_PATH = 'sidepanel.html';
const TEST_PANEL_PATH = 'testpanel.html';

/**
 * The mode last applied to Chrome: a click handler reads it, and cannot wait for a read of the settings. Until the
 * setting is read, the panel is enabled per tab, the path that always opens.
 */
let scope: ConversationScope = 'tab';
/** The mode applied, as opposed to the mode a click reads: null before the first read. */
let applied: ConversationScope | null = null;

/**
 * Applies the setting to Chrome: in global mode every tab has the panel and it survives a tab switch; in tab mode no tab
 * has one until the user opens it there, and TabScope enables the tabs of a conversation. A tab whose own panel was
 * enabled in tab mode keeps it while it is open; new tabs follow the mode.
 */
async function applyScope(next: ConversationScope): Promise<void> {
  if (next === applied) return;
  applied = next;
  // Set before the first await: a click during the switch opens the panel the new mode expects.
  scope = next;
  if (next === 'global') {
    await chrome.sidePanel.setOptions({ path: PANEL_PATH, enabled: true }).catch(() => undefined);
    // Chrome opens the panel itself on a toolbar click: the panel must not depend on a worker that may have just
    // started and not read this setting yet, or the click would open a panel of the tab's own, which closes on a switch.
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined);
  } else {
    await chrome.sidePanel.setOptions({ enabled: false }).catch(() => undefined);
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => undefined);
  }
}

/** Enables the panel on a tab with a path, and opens it. Must be called synchronously in a user gesture. */
export function openPanel(tab: chrome.tabs.Tab, path: string = PANEL_PATH): void {
  if (tab.id === undefined) return;
  // Global mode: the window's panel already covers every tab; enabling it on this one would make it close on a switch.
  if (scope === 'global' && path === PANEL_PATH) {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(error => console.warn('[panel] open failed', error));
    return;
  }
  void chrome.sidePanel.setOptions({ tabId: tab.id, path, enabled: true });
  chrome.sidePanel.open({ tabId: tab.id }).catch(error => console.warn('[panel] open failed', error));
}

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => undefined);

// The setting is applied at worker start and again whenever the user changes it.
const applySetting = () => {
  const settings = settingsStorage.getSnapshot();
  // Before the first read the mode is unknown, and the read's own notification applies it.
  if (!settings) return;
  void applyScope(settings.conversationScope).catch(() => undefined);
};
settingsStorage.subscribe(applySetting);
applySetting();

chrome.action.onClicked.addListener(tab => openPanel(tab));
// At browser start the worker has not applied the setting yet, and the first click must find the panel it expects.
chrome.runtime.onStartup.addListener(applySetting);

chrome.commands.onCommand.addListener((command, tab) => {
  if (!tab) return;
  if (command === 'open-panel') openPanel(tab);
  // The layer's test panel is a developer tool; it has no button and stays on its tab.
  if (command === 'open-test-panel') openPanel(tab, TEST_PANEL_PATH);
});
