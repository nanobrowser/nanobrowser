// Playbooks in the panel and the settings page: the live list both use, and the editor for Settings → Playbooks and the
// draft dialog. A playbook is a reusable procedure learned from a conversation; the user edits and saves it here.
import { useEffect, useState } from 'react';
import {
  checkPlaybook,
  deletePlaybook,
  listPlaybooks,
  onPlaybooksChanged,
  savePlaybook,
  PLAYBOOK_TEXT_MAX,
} from '@src/store/playbooks';
import type { Playbook, SavedPlaybook } from '@src/store/playbooks';
import type { PermissionMode } from '@src/store/types';
import { Button, Field, Input, Select } from './components';
import { t } from './i18n';

/** The user's playbooks, in launcher order, kept current across the extension's pages. */
export function usePlaybooks(): SavedPlaybook[] {
  const [list, setList] = useState<SavedPlaybook[]>([]);
  useEffect(() => {
    let live = true;
    const load = () =>
      void listPlaybooks()
        .then(next => live && setList(next))
        .catch(() => undefined);
    load();
    const off = onPlaybooksChanged(load);
    return () => {
      live = false;
      off();
    };
  }, []);
  return list;
}

export type PlaybookDraftInput = Playbook & { id?: string; sourceConversationId?: string };

export function PlaybookEditor({ initial, onDone }: { initial: PlaybookDraftInput; onDone: (saved: boolean) => void }) {
  const [draft, setDraft] = useState<PlaybookDraftInput>(initial);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<PlaybookDraftInput>) => setDraft(d => ({ ...d, ...patch }));
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={e => {
        e.preventDefault();
        void (async () => {
          const playbook: PlaybookDraftInput = {
            ...draft,
            name: draft.name.trim(),
            description: draft.description.trim(),
            text: draft.text.trim(),
            startUrl: draft.startUrl?.trim() || undefined,
          };
          const others = (await listPlaybooks()).filter(p => p.id !== draft.id);
          const problem = checkPlaybook(playbook, others);
          if (problem) return setError(t(problem));
          await savePlaybook(playbook);
          onDone(true);
        })();
      }}>
      <Field label={t('playbook.name')} hint={t('playbook.nameHint', { name: draft.name || 'name' })}>
        {/* The "/" is drawn before the field and is not part of the name, so a typed or pasted one is dropped. */}
        <div className="flex items-center rounded-lg border border-nb-border bg-nb-bg focus-within:border-nb-accent focus-within:ring-2 focus-within:ring-nb-accent/25">
          <span aria-hidden className="select-none pl-2.5 font-mono text-sm text-nb-muted">
            /
          </span>
          <input
            aria-label={t('playbook.name')}
            value={draft.name}
            maxLength={64}
            className="min-w-0 flex-1 rounded-lg bg-transparent py-1.5 pl-0.5 pr-2.5 font-mono text-sm focus:outline-none"
            onChange={e => set({ name: e.target.value.toLowerCase().replace(/\//g, '').replace(/\s+/g, '-') })}
          />
        </div>
      </Field>
      <Field label={t('playbook.description')}>
        <Input
          aria-label={t('playbook.description')}
          value={draft.description}
          maxLength={1024}
          onChange={e => set({ description: e.target.value })}
        />
      </Field>
      <Field label={t('playbook.text')} hint={t('playbook.textHint')}>
        <textarea
          aria-label={t('playbook.text')}
          value={draft.text}
          rows={8}
          maxLength={PLAYBOOK_TEXT_MAX}
          className="rounded-lg border border-nb-border bg-nb-bg px-2.5 py-1.5 text-sm focus:border-nb-accent focus:outline-none focus:ring-2 focus:ring-nb-accent/25"
          onChange={e => set({ text: e.target.value })}
        />
      </Field>
      <Field label={t('playbook.startUrl')}>
        <Input
          aria-label={t('playbook.startUrl')}
          type="url"
          placeholder="https://"
          value={draft.startUrl ?? ''}
          onChange={e => set({ startUrl: e.target.value })}
        />
      </Field>
      <Field label={t('playbook.mode')}>
        <Select
          aria-label={t('playbook.mode')}
          value={draft.mode ?? ''}
          onChange={e => set({ mode: (e.target.value || undefined) as PermissionMode | undefined })}>
          <option value="">{t('playbook.keep')}</option>
          <option value="ask">{t('composer.modeAsk')}</option>
          <option value="auto">{t('composer.modeAuto')}</option>
        </Select>
      </Field>
      {error ? (
        <p role="alert" className="text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button onClick={() => onDone(false)}>{t('common.cancel')}</Button>
        <Button type="submit" variant="primary">
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
}

export { deletePlaybook };
