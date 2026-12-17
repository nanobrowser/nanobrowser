// Settings → Data: the Privacy choices, how much is stored, where to delete one conversation, the conversations the old Nanobrowser left
// (export or delete), and Delete everything, which the worker carries out so that running tasks stop first.
import { useEffect, useState } from 'react';
import { Button, Notice } from '@src/ui/components';
import { SettingsCard } from './SettingsCard';
import { PrivacyCard } from './PrivacyCard';
import { SyncCard } from './SyncCard';
import { t } from '@src/ui/i18n';
import { DATA_REQUEST } from '@src/ui/protocol';
import { useStorage } from '@src/ui/hooks';
import { deleteOldChats, oldChatsFilename, oldChatsMarkdown, oldChatsStorage, readOldChats } from '@src/store/legacy';
import type { OldChat } from '@src/store/legacy';
import { historyStorage, restoreSnapshot } from '@src/store/history';
import type { HistoryEntry } from '@src/store/history';
import { DEFAULT_SETTINGS, keysStorage, settingsStorage } from '@src/store/settings';

const NO_CHATS: OldChat[] = [];
const NO_HISTORY: HistoryEntry[] = [];

/** Version history: snapshots the worker took after the stored configuration changed. */
function HistoryCard() {
  const entries = useStorage(historyStorage, NO_HISTORY);
  const [restored, setRestored] = useState<string | null>(null);
  return (
    <SettingsCard title={t('data.history')} description={t('data.historyHint')} className="flex flex-col gap-3">
      {entries.length ? (
        <ul className="divide-y divide-nb-border border-y border-nb-border" aria-label={t('data.history')}>
          {entries.map(entry => (
            <li key={entry.id} className="flex items-center gap-3 py-2 text-sm">
              <span className="flex-1 text-nb-muted">{new Date(entry.at).toLocaleString()}</span>
              {restored === entry.id ? <span className="text-xs">{t('data.historyRestored')}</span> : null}
              <Button variant="ghost" onClick={() => void restoreSnapshot(entry).then(() => setRestored(entry.id))}>
                {t('data.historyRestore')}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-nb-muted">{t('data.historyEmpty')}</p>
      )}
    </SettingsCard>
  );
}

/** Token savers: one switch that trims what the agent sends back to the model. */
function TokenSaversCard() {
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);
  return (
    <SettingsCard title={t('data.tokenSavers')} description={t('data.tokenSaversHint')} className="flex flex-col gap-3">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={settings.tokenSaver}
          onChange={e => void settingsStorage.set({ ...settings, tokenSaver: e.target.checked })}
        />
        {t('data.tokenSaversToggle')}
      </label>
      <p className="text-xs text-nb-muted">{t('data.tokenSaversNote')}</p>
    </SettingsCard>
  );
}

/** Jev fast mode: an optional TypeSafe key and threshold. */
function JevCard() {
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);
  const keys = useStorage(keysStorage, {});
  const key = keys.jev ?? '';
  const save = (patch: Partial<typeof settings>) => void settingsStorage.set({ ...settings, ...patch });
  return (
    <SettingsCard title={t('data.jev')} description={t('data.jevHint')} className="flex flex-col gap-3">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={settings.jevEnabled} onChange={e => save({ jevEnabled: e.target.checked })} />
        {t('data.jevToggle')}
      </label>
      <label className="flex flex-col gap-1 text-xs text-nb-muted">
        {t('data.jevKey')}
        <input
          type="password"
          aria-label={t('data.jevKey')}
          className="w-full max-w-sm rounded border border-nb-border bg-transparent px-2 py-1 text-sm text-nb-text"
          value={key}
          onChange={e => void keysStorage.set(k => ({ ...k, jev: e.target.value.trim() }))}
          placeholder="ts_..."
        />
      </label>
      <label className="flex items-center gap-2 text-xs text-nb-muted">
        {t('data.jevThreshold')}
        <input
          type="number"
          min={0.5}
          max={0.99}
          step={0.05}
          aria-label={t('data.jevThreshold')}
          className="w-20 rounded border border-nb-border bg-transparent px-2 py-1 text-sm text-nb-text"
          value={settings.jevThreshold}
          onChange={e => save({ jevThreshold: Number(e.target.value) })}
        />
      </label>
      <p className="text-xs text-nb-muted">{t('data.jevNote')}</p>
    </SettingsCard>
  );
}

/** Saves the old conversations as one Markdown file, through an anchor's download. */
async function exportOldChats(): Promise<void> {
  const now = Date.now();
  const url = URL.createObjectURL(new Blob([oldChatsMarkdown(await readOldChats(), now)], { type: 'text/markdown' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: oldChatsFilename(now) });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The old version's conversations, shown while there are any. */
function PreviousCard({ onDeleted }: { onDeleted: () => void }) {
  const chats = useStorage(oldChatsStorage, NO_CHATS);
  const [confirming, setConfirming] = useState(false);
  if (!chats.length) return null;
  return (
    <SettingsCard
      title={t('data.previous')}
      description={t(chats.length === 1 ? 'data.previousHintOne' : 'data.previousHint', { count: chats.length })}
      className="flex flex-col gap-2">
      {confirming ? (
        <div className="flex gap-2">
          <Button
            variant="danger"
            onClick={() =>
              void deleteOldChats().then(() => {
                setConfirming(false);
                onDeleted();
              })
            }>
            {t('data.previousConfirm')}
          </Button>
          <Button variant="ghost" onClick={() => setConfirming(false)}>
            {t('common.cancel')}
          </Button>
        </div>
      ) : (
        <div className="flex gap-2">
          <Button onClick={() => void exportOldChats()}>{t('history.export')}</Button>
          <Button variant="danger" onClick={() => setConfirming(true)}>
            {t('history.delete')}
          </Button>
        </div>
      )}
    </SettingsCard>
  );
}

function size(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function DataSection() {
  const [used, setUsed] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const measure = () =>
    void navigator.storage
      ?.estimate()
      .then(e => setUsed(e.usage ?? null))
      .catch(() => setUsed(null));
  useEffect(measure, []);
  return (
    <div className="flex flex-col gap-6">
      <h2 className="sr-only">{t('settings.nav.data')}</h2>
      <SettingsCard
        title={t('data.usage')}
        description={used === null ? '…' : t('data.usageLine', { used: size(used) })}
      />
      <SyncCard />
      <SettingsCard title={t('data.conversations')} description={t('data.conversationsHint')} />
      <PreviousCard onDeleted={measure} />
      <TokenSaversCard />
      <JevCard />
      <HistoryCard />
      <PrivacyCard />
      <SettingsCard title={t('data.everything')} description={t('data.everythingHint')} className="flex flex-col gap-2">
        {deleted ? <Notice tone="ok">{t('data.deleted')}</Notice> : null}
        {confirming ? (
          <div className="flex gap-2">
            <Button
              variant="danger"
              onClick={() =>
                void chrome.runtime.sendMessage({ type: DATA_REQUEST, op: 'delete-all' }).then(() => {
                  setConfirming(false);
                  setDeleted(true);
                  measure();
                })
              }>
              {t('data.everythingConfirm')}
            </Button>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              {t('common.cancel')}
            </Button>
          </div>
        ) : (
          <Button className="self-start" variant="danger" onClick={() => setConfirming(true)}>
            {t('data.everything')}
          </Button>
        )}
      </SettingsCard>
    </div>
  );
}
