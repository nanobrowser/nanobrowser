import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { watchManagedProvider, withManagedProvider } from '@src/store/managed-provider';
import { providersStorage } from '@src/store/settings';
import type { ProviderConfig } from '@src/store/settings';
import type { Storage } from '@src/store/storage';

/** The live value of a chrome.storage value, or the fallback until it is read. */
export function useStorage<D>(storage: Storage<D>, fallback: D): D {
  return useSyncExternalStore(storage.subscribe, () => storage.getSnapshot() ?? fallback);
}

/** Wait for both reads so a new chat cannot pick a gateway while the personal providers are loading. */
export function useProviders(): ProviderConfig[] | null {
  const local = useSyncExternalStore(providersStorage.subscribe, providersStorage.getSnapshot);
  const [managed, setManaged] = useState<ProviderConfig | null>();
  useEffect(() => watchManagedProvider(setManaged), []);
  return useMemo(() => (local && managed !== undefined ? withManagedProvider(local, managed) : null), [local, managed]);
}
