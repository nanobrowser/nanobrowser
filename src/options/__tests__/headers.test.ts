import { describe, expect, it } from 'vitest';
import { formatHeaderLines, parseHeaderLines } from '../headers';

describe('provider headers text', () => {
  it('reads one Name: value per line, ignoring blank lines and comments', () => {
    expect(parseHeaderLines('# gateway\r\nX-API-Key: secret\r\n\r\nX-Title: My App: extra')).toEqual({
      'X-API-Key': 'secret',
      'X-Title': 'My App: extra',
    });
  });

  it('returns undefined when no valid header is written', () => {
    expect(parseHeaderLines('')).toBeUndefined();
    expect(parseHeaderLines('X-Key')).toBeUndefined();
    expect(parseHeaderLines('Bad Name: value')).toBeUndefined();
    expect(parseHeaderLines('X-Empty: ')).toBeUndefined();
    expect(parseHeaderLines('Host: example.com\nCookie: a=1\nX-Key: kept')).toEqual({ 'X-Key': 'kept' });
  });

  it('writes headers back in the same shape', () => {
    expect(formatHeaderLines({ 'X-Key': 'abc' })).toBe('X-Key: abc');
    expect(formatHeaderLines(undefined)).toBe('');
  });
});
