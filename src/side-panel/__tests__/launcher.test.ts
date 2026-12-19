import { describe, expect, it } from 'vitest';
import type { SavedShortcut } from '@src/store/shortcuts';
import type { SavedPlaybook } from '@src/store/playbooks';
import { launcherItems } from '../Composer';

const shortcut = (name: string, pinned = false, description = ''): SavedShortcut => ({
  id: name,
  name,
  description,
  text: `text of ${name}`,
  pinned,
  updatedAt: '',
});

const playbook = (name: string, description = ''): SavedPlaybook => ({
  id: name,
  name,
  description,
  text: `text of ${name}`,
  sourceConversationIds: [],
  version: 1,
  createdAt: '',
  updatedAt: '',
  runCount: 0,
});

const names = (query: string, list: SavedShortcut[], books: SavedPlaybook[] = []) =>
  launcherItems(query, list, books).map(i =>
    i.kind === 'shortcut' ? i.shortcut.name : i.kind === 'playbook' ? `book:${i.playbook.name}` : `/${i.command}`,
  );

describe('the / launcher', () => {
  const list = [shortcut('alpha'), shortcut('news-digest', true), shortcut('compare', false, 'Compare prices')];

  it('lists pinned shortcuts, the others, then /new and /compact', () => {
    expect(names('', list)).toEqual(['news-digest', 'alpha', 'compare', '/new', '/compact']);
  });

  it('filters by name and description, and commands by prefix', () => {
    expect(names('pri', list)).toEqual(['compare']);
    expect(names('comp', list)).toEqual(['compare', '/compact']);
    expect(names('ne', list)).toEqual(['news-digest', '/new']);
    expect(names('zzz', list)).toEqual([]);
  });

  it('lists matching playbooks after the shortcuts and before the commands', () => {
    const books = [playbook('triage', 'Sort the inbox'), playbook('invoice', 'File an invoice')];
    expect(names('', list, books)).toEqual([
      'news-digest',
      'alpha',
      'compare',
      'book:triage',
      'book:invoice',
      '/new',
      '/compact',
    ]);
    expect(names('invo', list, books)).toEqual(['book:invoice']);
    expect(names('inbox', list, books)).toEqual(['book:triage']);
  });
});
