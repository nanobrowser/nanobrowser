import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchPdf } from '../PdfLink';

const url = 'https://example.org/resume.pdf';
const signal = new AbortController().signal;

afterEach(() => vi.unstubAllGlobals());

describe('a user-supplied PDF link', () => {
  it('retains the filename and original bytes', async () => {
    const response = new Response('%PDF-1.7\nexample');
    Object.defineProperty(response, 'url', { value: url });
    const fetch = vi.fn().mockResolvedValue(response);
    vi.stubGlobal('fetch', fetch);
    const file = await fetchPdf(url, signal);
    expect(file.name).toBe('resume.pdf');
    expect(await file.text()).toBe('%PDF-1.7\nexample');
    expect(fetch).toHaveBeenCalledWith(new URL(url), expect.objectContaining({ credentials: 'omit', signal }));
  });
  it('refuses HTML returned for a PDF link', async () => {
    const response = new Response('<html>Sign in</html>');
    Object.defineProperty(response, 'url', { value: url });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    await expect(fetchPdf(url, signal)).rejects.toThrow();
  });
});
