import { afterEach, describe, expect, it, vi } from 'vitest';
import { askJevNoul, jevShouldFinish } from '../jev';

afterEach(() => vi.unstubAllGlobals());

function reply(body: unknown, ok = true): Response {
  return { ok, json: async () => body } as unknown as Response;
}

describe('Jev fast mode', () => {
  it('reads the yes probability and compares it with the threshold', async () => {
    const fetchMock = vi.fn(async () => reply({ answers: { done: { type: 'noul', noul: 0.91 } } }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await askJevNoul({ apiKey: 'k', state: 'page text', instructions: 'Done?' })).toBe(0.91);
    expect(await jevShouldFinish('k', 'task and page', 0.85)).toBe(true);
    expect(await jevShouldFinish('k', 'task and page', 0.95)).toBe(false);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.typesafe.ai/v1/systemone');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer k');
    expect(JSON.parse(String(init.body)).questions.done.type).toBe('noul');
  });

  it('returns false on errors, bad answers, a missing key or an empty state', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply({}, false)),
    );
    expect(await jevShouldFinish('k', 'state')).toBe(false);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply({ answers: { done: { type: 'choice', choice: 'x' } } })),
    );
    expect(await jevShouldFinish('k', 'state')).toBe(false);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('down'))),
    );
    expect(await jevShouldFinish('k', 'state')).toBe(false);
    expect(await jevShouldFinish('', 'state')).toBe(false);
    expect(await jevShouldFinish('k', '  ')).toBe(false);
  });
});
