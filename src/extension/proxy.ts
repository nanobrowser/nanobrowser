// Applies the per-provider proxy fields to Chrome's proxy settings as a PAC script. Needs the optional "proxy"
// permission; until the user allows it, the fields are stored but calls go direct.
import { pacForProviders } from '@src/llm/proxy';
import { providersStorage } from '@src/store/settings';

let applying: Promise<void> = Promise.resolve();

export function applyProviderProxies(): Promise<void> {
  applying = applying
    .then(async () => {
      const settings = globalThis.chrome?.proxy?.settings;
      if (!settings) return;
      const allowed = await globalThis.chrome?.permissions?.contains({ permissions: ['proxy'] }).catch(() => false);
      if (!allowed) return;
      const providers = await providersStorage.get();
      const pac = pacForProviders(providers);
      if (!pac) {
        await settings.clear({ scope: 'regular' }).catch(() => undefined);
        return;
      }
      await settings
        .set({
          value: {
            mode: 'pac_script',
            pacScript: { data: pac.script, mandatory: true },
          },
          scope: 'regular',
        })
        .catch(() => undefined);
    })
    .catch(error => console.error('[proxy] apply failed', error));
  return applying;
}

/** Applies the proxy settings at start and whenever providers change. */
export function watchProviderProxies(): void {
  if (!globalThis.chrome?.proxy?.settings) return;
  providersStorage.subscribe(() => void applyProviderProxies());
  globalThis.chrome?.permissions?.onAdded?.addListener(() => void applyProviderProxies());
  void applyProviderProxies();
}
