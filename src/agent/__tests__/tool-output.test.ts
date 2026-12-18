import { beforeEach, describe, expect, it } from 'vitest';
import { clearOutputs, compactLines, compactToolResult, readToolOutput } from '../tool-output';

beforeEach(() => clearOutputs());

describe('token savers', () => {
  it('collapses trailing spaces, repeated blank lines and repeated lines', () => {
    expect(compactLines('a  \n\n\n\nb\nb\nc\t\n')).toBe('a\n\nb\nc');
  });

  it('keeps short output without saving a copy', () => {
    const out = compactToolResult('text', 'hello  \nhello\nworld');
    expect(out).toBe('hello\nworld');
    expect(out).not.toContain('read_tool_output');
  });

  it('trims long output, saves the full text and reads it in pages', () => {
    const raw = Array.from({ length: 2000 }, (_, i) => `line ${i}`).join('\n');
    const out = compactToolResult('snapshot', raw, 500);
    expect(out).toContain('trimmed to save tokens at 500 characters');
    const id = /id (out-\d+)/.exec(out)?.[1];
    expect(id).toBeTruthy();
    const first = readToolOutput(id!, 0, 600);
    expect(first?.text).toHaveLength(600);
    expect(first?.total).toBe(raw.length);
    expect(first?.done).toBe(false);
    const end = readToolOutput(id!, first!.total - 10, 500);
    expect(end?.done).toBe(true);
    expect(readToolOutput('missing')).toBeNull();
  });
});
