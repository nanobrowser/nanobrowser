// Settings → Routines: saved prompts that run on a schedule in a new background tab.
import { useState } from 'react';
import {
  saveRoutine,
  setRoutineEnabled,
  deleteRoutine,
  checkRoutine,
  nextRun,
  routinesStorage,
} from '@src/store/routines';
import type { Routine } from '@src/store/routines';
import { Button, Field, Input, Select } from '@src/ui/components';
import { useStorage } from '@src/ui/hooks';
import { t } from '@src/ui/i18n';
import { SettingsCard } from './SettingsCard';

const NO_ROUTINES: Routine[] = [];

interface Draft {
  id?: string;
  name: string;
  prompt: string;
  startUrl: string;
  schedule: 'every' | 'daily';
  everyMinutes: number;
  dailyAt: string;
  enabled: boolean;
  createdAt?: string;
  lastRunAt?: string;
}

const EMPTY: Draft = {
  name: '',
  prompt: '',
  startUrl: '',
  schedule: 'every',
  everyMinutes: 60,
  dailyAt: '09:00',
  enabled: true,
};

function toDraft(r: Routine): Draft {
  return {
    id: r.id,
    name: r.name,
    prompt: r.prompt,
    startUrl: r.startUrl ?? '',
    schedule: r.dailyAt ? 'daily' : 'every',
    everyMinutes: r.everyMinutes ?? 60,
    dailyAt: r.dailyAt ?? '09:00',
    enabled: r.enabled,
    createdAt: r.createdAt,
    lastRunAt: r.lastRunAt,
  };
}

function RoutineForm({ initial, onDone }: { initial: Draft; onDone: (saved: boolean) => void }) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setDraft(d => ({ ...d, ...patch }));
  return (
    <form
      className="flex flex-col gap-3 border-t border-nb-border pt-4"
      onSubmit={e => {
        e.preventDefault();
        void (async () => {
          const startUrl = draft.startUrl.trim() || undefined;
          const schedule =
            draft.schedule === 'every' ? { everyMinutes: draft.everyMinutes } : { dailyAt: draft.dailyAt };
          const check = checkRoutine({ name: draft.name, prompt: draft.prompt, startUrl, ...schedule });
          if (check) return setError(t(check));
          await saveRoutine({
            id: draft.id,
            name: draft.name,
            prompt: draft.prompt,
            startUrl,
            ...schedule,
            enabled: draft.enabled,
            createdAt: draft.createdAt,
            lastRunAt: draft.lastRunAt,
          });
          onDone(true);
        })();
      }}>
      <Field label={t('routine.name')}>
        <Input
          aria-label={t('routine.name')}
          value={draft.name}
          maxLength={80}
          onChange={e => set({ name: e.target.value })}
        />
      </Field>
      <Field label={t('routine.prompt')} hint={t('routine.promptHint')}>
        <textarea
          aria-label={t('routine.prompt')}
          value={draft.prompt}
          rows={4}
          className="rounded-lg border border-nb-border bg-nb-bg px-2.5 py-1.5 text-sm focus:border-nb-accent focus:outline-none focus:ring-2 focus:ring-nb-accent/25"
          onChange={e => set({ prompt: e.target.value })}
        />
      </Field>
      <Field label={t('routine.startUrl')}>
        <Input
          aria-label={t('routine.startUrl')}
          type="url"
          placeholder="https://"
          value={draft.startUrl}
          onChange={e => set({ startUrl: e.target.value })}
        />
      </Field>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('routine.schedule')}>
          <Select
            aria-label={t('routine.schedule')}
            value={draft.schedule}
            onChange={e => set({ schedule: e.target.value as Draft['schedule'] })}>
            <option value="every">{t('routine.scheduleEvery')}</option>
            <option value="daily">{t('routine.scheduleDaily')}</option>
          </Select>
        </Field>
        {draft.schedule === 'every' ? (
          <Field label={t('routine.everyLabel')}>
            <div className="flex items-center gap-2">
              <Input
                aria-label={t('routine.everyLabel')}
                type="number"
                min={1}
                max={10080}
                className="w-24"
                value={draft.everyMinutes}
                onChange={e => set({ everyMinutes: Math.floor(Number(e.target.value)) })}
              />
              <span className="text-sm text-nb-muted">{t('routine.minutes')}</span>
            </div>
          </Field>
        ) : (
          <Field label={t('routine.dailyLabel')}>
            <Input
              aria-label={t('routine.dailyLabel')}
              type="time"
              value={draft.dailyAt}
              onChange={e => set({ dailyAt: e.target.value })}
            />
          </Field>
        )}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={draft.enabled} onChange={e => set({ enabled: e.target.checked })} />
        {t('routine.enabled')}
      </label>
      {error ? (
        <p role="alert" className="text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" variant="primary">
          {t('common.save')}
        </Button>
        <Button type="button" onClick={() => onDone(false)}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}

export function RoutinesSection() {
  const routines = useStorage(routinesStorage, NO_ROUTINES);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const now = new Date();
  return (
    <div className="flex flex-col gap-6">
      <h2 className="sr-only">{t('settings.nav.routines')}</h2>
      <SettingsCard title={t('settings.nav.routines')} description={t('routine.hint')} className="flex flex-col gap-4">
        {editing ? null : (
          <Button className="self-start" variant="primary" onClick={() => setEditing(EMPTY)}>
            {t('routine.new')}
          </Button>
        )}
        {editing ? <RoutineForm key={editing.id ?? 'new'} initial={editing} onDone={() => setEditing(null)} /> : null}
        {routines.length ? (
          <ul className="divide-y divide-nb-border border-t border-nb-border" aria-label={t('settings.nav.routines')}>
            {routines.map(r => {
              const next = nextRun(r, now);
              return (
                <li key={r.id} className="flex flex-col gap-1 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{r.name}</span>
                    <span className="flex-1" />
                    <label className="flex items-center gap-1.5 text-xs text-nb-muted">
                      <input
                        type="checkbox"
                        checked={r.enabled}
                        aria-label={`${t('routine.enabled')}: ${r.name}`}
                        onChange={e => void setRoutineEnabled(r.id, e.target.checked)}
                      />
                      {r.enabled ? t('routine.on') : t('routine.off')}
                    </label>
                    <Button variant="ghost" onClick={() => setEditing(toDraft(r))}>
                      {t('shortcut.edit')}
                    </Button>
                    {deleting === r.id ? (
                      <>
                        <span className="text-xs">{t('routine.confirmDelete')}</span>
                        <Button variant="danger" onClick={() => void deleteRoutine(r.id).then(() => setDeleting(null))}>
                          {t('routine.delete')}
                        </Button>
                      </>
                    ) : (
                      <Button variant="ghost" onClick={() => setDeleting(r.id)}>
                        {t('routine.delete')}
                      </Button>
                    )}
                  </div>
                  <p className="text-sm text-nb-muted">
                    {r.dailyAt
                      ? t('routine.atDaily', { time: r.dailyAt })
                      : t('routine.every', { count: r.everyMinutes ?? 0 })}
                    {r.startUrl ? ` · ${r.startUrl}` : ''}
                  </p>
                  <p className="text-xs text-nb-muted">
                    {r.enabled && next ? t('routine.nextRun', { at: next.toLocaleString() }) : t('routine.off')}
                    {' · '}
                    {r.lastRunAt
                      ? t('routine.lastRun', { at: new Date(r.lastRunAt).toLocaleString() })
                      : t('routine.never')}
                  </p>
                </li>
              );
            })}
          </ul>
        ) : editing ? null : (
          <p className="text-sm text-nb-muted">{t('routine.empty')}</p>
        )}
      </SettingsCard>
    </div>
  );
}
