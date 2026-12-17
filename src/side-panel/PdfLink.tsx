import { useEffect, useRef, useState } from 'react';
import { t } from '@src/ui/i18n';
import { MAX_FILE } from '@src/store/attachments';

export async function fetchPdf(url: string, signal: AbortSignal): Promise<File> {
  const source = new URL(url);
  if (source.protocol !== 'https:' || source.username || source.password) throw new Error();
  const response = await fetch(source, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal,
  });
  if (!response.ok || !response.body || new URL(response.url).protocol !== 'https:') throw new Error();
  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_FILE) throw new Error();
    chunks.push(new Uint8Array(value));
  }
  const name = decodeURIComponent(source.pathname.split('/').pop() || '');
  const file = new File(chunks, /\.pdf$/i.test(name) ? name : 'document.pdf', { type: 'application/pdf' });
  if ((await file.slice(0, 5).text()) !== '%PDF-') throw new Error();
  return file;
}

/** A user-selected link is fetched only when the user presses Attach. */
export function PdfLink({ onFile, onBusy }: { onFile: (file: File) => void; onBusy?: (busy: boolean) => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function attach() {
    setBusy(true);
    onBusy?.(true);
    setError(false);
    const controller = new AbortController();
    pending.current = controller;
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const file = await fetchPdf(url, controller.signal);
      if (controller.signal.aborted) return;
      onFile(file);
      setUrl('');
    } catch {
      setError(true);
    } finally {
      clearTimeout(timeout);
      controller.abort();
      setBusy(false);
      onBusy?.(false);
    }
  }
  return (
    <details className="px-2 py-1 text-xs">
      <summary className="cursor-pointer">{t('pdf.link')}</summary>
      <input
        type="url"
        aria-label={t('pdf.link')}
        placeholder="https://…"
        value={url}
        disabled={busy}
        onChange={e => setUrl(e.target.value)}
        className="my-1 w-full rounded border border-nb-border bg-nb-bg p-1"
      />
      <button type="button" disabled={busy || !url.trim()} onClick={() => void attach()}>
        {t('pdf.fetch')}
      </button>
      {error && <p role="alert">{t('pdf.invalid')}</p>}
    </details>
  );
}
