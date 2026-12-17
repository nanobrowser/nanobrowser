// Watches the stored configuration and records a version-history snapshot after each change, debounced so one edit
// makes one entry.
import { HISTORY_KEYS, readSnapshot, recordSnapshot } from '@src/store/history';

const DEBOUNCE_MS = 800;

export function watchHistory(): void {
  if (!globalThis.chrome?.storage?.onChanged) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      void readSnapshot()
        .then(values => recordSnapshot(values))
        .catch(error => console.error('[history] snapshot failed', error));
    }, DEBOUNCE_MS);
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (!HISTORY_KEYS.some(key => key in changes)) return;
    schedule();
  });
  // Shortcuts live in IndexedDB; the store tells the extension's pages when they change.
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel('nb-shortcuts');
    channel.onmessage = () => schedule();
  }
}
