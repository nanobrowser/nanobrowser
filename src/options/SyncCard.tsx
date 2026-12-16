// Settings → Data → Chrome Sync: the switch that mirrors settings, providers, API keys and site rules through
// chrome.storage.sync, and what the worker last did with the synced copy.
import { DEFAULT_SETTINGS, settingsStorage, syncStatusStorage } from '@src/store/settings';
import type { SyncStatus } from '@src/store/settings';
import { Switch } from '@src/ui/components';
import { useStorage } from '@src/ui/hooks';
import { t } from '@src/ui/i18n';
import type { MessageKey } from '@src/ui/i18n';
import { SettingsCard, SettingsRow } from './SettingsCard';

const PENDING: SyncStatus = { state: 'pending' };

const STATUS: Record<SyncStatus['state'], MessageKey> = {
  pending: 'sync.state.pending',
  synced: 'sync.state.synced',
  off: 'sync.state.off',
  'too-large': 'sync.state.tooLarge',
  'rate-limited': 'sync.state.rateLimited',
  error: 'sync.state.error',
};

export function SyncCard() {
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);
  const status = useStorage(syncStatusStorage, PENDING);
  return (
    <SettingsCard title={t('sync.title')} className="flex flex-col gap-6">
      <SettingsRow label={t('sync.enabled')} description={t('sync.hint')}>
        <Switch
          aria-label={t('sync.enabled')}
          checked={settings.syncSettings}
          onChange={on => void settingsStorage.set(s => ({ ...s, syncSettings: on }))}
        />
      </SettingsRow>
      {settings.syncSettings ? <p className="text-sm text-nb-muted">{t(STATUS[status.state])}</p> : null}
    </SettingsCard>
  );
}
