import { describe, expect, it } from 'vitest';
import type { SavedShortcut } from '@src/store/shortcuts';
import { commandLabel, launcherItems } from '../Composer';

const shortcut = (name: string, pinned = false, description = ''): SavedShortcut => ({
  id: name,
  name,
  description,
  text: `text of ${name}`,
  pinned,
  updatedAt: '',
});

const names = (query: string, list: SavedShortcut[]) =>
  launcherItems(query, list).map(i => (i.kind === 'shortcut' ? i.shortcut.name : `/${i.command}`));

describe('the / launcher', () => {
  const list = [shortcut('alpha'), shortcut('news-digest', true), shortcut('compare', false, 'Compare prices')];

  it('lists pinned shortcuts, the others, then the built-in commands', () => {
    expect(names('', list)).toEqual([
      'news-digest',
      'alpha',
      'compare',
      '/new',
      '/compact',
      '/back',
      '/forward',
      '/reload',
      '/scroll down',
      '/scroll up',
      '/scroll top',
      '/scroll bottom',
      '/tabs',
    ]);
  });

  it('filters by name and description, and commands by prefix', () => {
    expect(names('pri', list)).toEqual(['compare']);
    expect(names('comp', list)).toEqual(['compare', '/compact']);
    expect(names('ne', list)).toEqual(['news-digest', '/new']);
    expect(names('scroll', list)).toEqual(['/scroll down', '/scroll up', '/scroll top', '/scroll bottom']);
    expect(names('zzz', list)).toEqual([]);
  });

  it('labels every command in the launcher', () => {
    expect(commandLabel('new')).toBe('launcher.new');
    expect(commandLabel('scroll down')).toBe('launcher.cmd.scroll-down');
  });
});
