// The global panel, end to end: the worker configures Chrome's default side panel instead of a panel per tab, a run
// works on the tab the user is looking at, a panel that opens on another tab shows the conversation it showed last, and
// the border is on the page the run works on.
import { getRun } from '@src/store/conversations';
import { settingsStorage } from '@src/store/settings';
import { UNFINISHED } from '@src/store/types';
import { FIXTURE_ORIGIN } from '../fixtures-config';
import { defineCheck } from './registry';
import { sleep, waitForLoad } from './helpers';
import { panel, scriptReplies, seedFixtureModel, waitForText } from './panel-chat';

/** Whether the tab's page has the border element. */
async function hasBorder(tabId: number): Promise<boolean> {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => !!document.querySelector('[data-nanobrowser-border]'),
  });
  return result?.result === true;
}

async function until(read: () => Promise<boolean>, want = true, ms = 6000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if ((await read()) === want) return true;
    await sleep(100);
  }
  return false;
}

/** A run is still going: a message sent now would join its queue instead of starting a new one. */
async function running(conversationId: string): Promise<boolean> {
  const run = await getRun(conversationId);
  return !!run && UNFINISHED.has(run.status);
}

defineCheck({
  name: 'panel-global',
  title: 'The global panel',
  description:
    'One conversation for every tab: Chrome gets a global panel, a run works on the active tab, a panel on another tab shows the same conversation, and the border follows the run.',
  async run() {
    await seedFixtureModel();
    const before = (await settingsStorage.get()).conversationScope;
    // The mode the product ships with; the check build keeps a panel per tab.
    await settingsStorage.set(settings => ({ ...settings, conversationScope: 'global' }));
    await sleep(400);

    const a = await chrome.tabs.create({ url: `${FIXTURE_ORIGIN}/c-text.html` });
    const b = await chrome.tabs.create({ url: `${FIXTURE_ORIGIN}/index.html` });
    await waitForLoad(a.id!);
    await waitForLoad(b.id!);
    await chrome.tabs.update(a.id!, { active: true });
    await chrome.windows.update(a.windowId, { focused: true }).catch(() => undefined);

    // The panel page is opened in a tab (a side panel needs a user gesture), named for the tab it stands for: a check
    // build's stand-in for the panel Chrome shows beside the page.
    const view = await chrome.tabs.create({
      url: chrome.runtime.getURL(`/sidepanel.html#tab=${a.id}`),
      active: false,
    });
    await waitForLoad(view.id!);
    await sleep(600);
    const key = a.id!;
    const report: Record<string, unknown> = {};
    let second: chrome.tabs.Tab | undefined;
    try {
      // Chrome is configured with the default side panel, the one that stays open across tabs.
      const options = await chrome.sidePanel.getOptions({});
      report.panel = options;
      if (!options.enabled || options.path !== 'sidepanel.html')
        throw new Error(`not a global panel: ${JSON.stringify(options)}`);

      await scriptReplies([{ text: 'You said: from the first tab' }]);
      await panel(key, 'type-send', { text: 'from the first tab' });
      await waitForText(key, 'You said: from the first tab');
      const remembered = (await chrome.storage.local.get('nb.panel.lastConversation'))['nb.panel.lastConversation'];
      if (typeof remembered !== 'string') throw new Error('the global panel remembered no conversation');
      const conversationId = remembered as string;
      report.conversation = conversationId;
      if (!(await until(async () => !(await running(conversationId))))) throw new Error('the first run did not end');

      // The user switches to B and sends again: the run takes B, not the tab the panel opened on, and B glows.
      await scriptReplies([{ text: 'You said: from the second tab', delayMs: 1500 }]);
      await chrome.tabs.update(b.id!, { active: true });
      await panel(key, 'type-send', { text: 'from the second tab' });
      const glowing = await until(() => hasBorder(b.id!));
      const stale = await hasBorder(a.id!);
      report.border = { active: glowing, earlier: stale };
      await waitForText(key, 'You said: from the second tab');
      await until(async () => !(await running(conversationId)));
      const tabs = (await getRun(conversationId))?.tabs ?? [];
      report.runTabs = tabs;
      if (!glowing) throw new Error('the active tab has no border while the run works');
      if (stale) throw new Error('the earlier tab kept a border');
      if (!tabs.includes(b.id!)) throw new Error(`the run did not work on the active tab: ${tabs}`);
      if (tabs.includes(a.id!)) throw new Error(`the run kept the earlier tab: ${tabs}`);

      // A panel that opens on another tab shows the conversation it showed last, not an empty chat.
      second = await chrome.tabs.create({
        url: chrome.runtime.getURL(`/sidepanel.html#tab=${b.id}`),
        active: false,
      });
      await waitForLoad(second.id!);
      await sleep(600);
      const reopened = await panel(b.id!, 'read');
      report.reopened = reopened.transcript.slice(-120);
      if (!reopened.transcript.includes('from the second tab'))
        throw new Error(`another tab's panel did not restore the conversation: ${reopened.transcript}`);

      // New chat forgets it: the next panel opens empty.
      await panel(b.id!, 'type-send', { text: '/new' });
      await sleep(500);
      const left = (await chrome.storage.local.get('nb.panel.lastConversation'))['nb.panel.lastConversation'] ?? null;
      report.afterNewChat = left;
      if (left) throw new Error('a new chat kept the remembered conversation');
      return report;
    } finally {
      const ids = [view.id, second?.id, a.id, b.id].filter((id): id is number => id !== undefined);
      await chrome.tabs.remove(ids).catch(() => undefined);
      // The checks that follow keep the mode they were written for, and the panel forgets this check's conversation.
      await settingsStorage.set(settings => ({ ...settings, conversationScope: before })).catch(() => undefined);
      await chrome.storage.local.remove('nb.panel.lastConversation').catch(() => undefined);
    }
  },
});
