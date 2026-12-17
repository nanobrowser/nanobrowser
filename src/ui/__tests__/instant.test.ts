import { describe, expect, it } from 'vitest';
import { parseInstantCommand } from '../instant';

describe('instant commands', () => {
  it('parses simple page commands', () => {
    expect(parseInstantCommand('/back')).toMatchObject({ tool: 'navigate', args: { action: 'back' } });
    expect(parseInstantCommand('/forward')).toMatchObject({ tool: 'navigate', args: { action: 'forward' } });
    expect(parseInstantCommand('/reload')).toMatchObject({ tool: 'navigate', args: { action: 'reload' } });
    expect(parseInstantCommand('/tabs')).toMatchObject({ tool: 'tabs', args: { action: 'list' } });
  });

  it('parses scroll commands with pages and edges', () => {
    expect(parseInstantCommand('/scroll')).toMatchObject({ tool: 'scroll', args: { by: { pages: 1 } } });
    expect(parseInstantCommand('/scroll up 2')).toMatchObject({ tool: 'scroll', args: { by: { pages: -2 } } });
    expect(parseInstantCommand('/scroll top')).toMatchObject({ tool: 'scroll', args: { to: 'top' } });
    expect(parseInstantCommand('/scroll bottom')).toMatchObject({ tool: 'scroll', args: { to: 'bottom' } });
    expect(parseInstantCommand('/scroll sideways')).toBeNull();
  });

  it('parses open and newtab with an added scheme', () => {
    expect(parseInstantCommand('/open example.com')).toMatchObject({
      tool: 'navigate',
      args: { url: 'https://example.com' },
    });
    expect(parseInstantCommand('/open https://example.com/a')).toMatchObject({
      tool: 'navigate',
      args: { url: 'https://example.com/a' },
    });
    expect(parseInstantCommand('/newtab')).toMatchObject({ tool: 'tabs', args: { action: 'open' } });
    expect(parseInstantCommand('/open')).toBeNull();
  });

  it('rejects unsafe schemes and malformed addresses', () => {
    expect(parseInstantCommand('/open javascript:alert(1)')).toBeNull();
    expect(parseInstantCommand('/open file:///etc/passwd')).toBeNull();
    expect(parseInstantCommand('/open https://example.com/a b')).toBeNull();
    expect(parseInstantCommand('/newtab javascript:alert(1)')).toMatchObject({
      tool: 'tabs',
      args: { action: 'open' },
    });
    expect(parseInstantCommand('/open example.com/a?b=1')).toMatchObject({
      args: { url: 'https://example.com/a?b=1' },
    });
  });

  it('leaves normal messages and unknown commands alone', () => {
    expect(parseInstantCommand('scroll down')).toBeNull();
    expect(parseInstantCommand('/save the page')).toBeNull();
    expect(parseInstantCommand('/mystery')).toBeNull();
  });
});
