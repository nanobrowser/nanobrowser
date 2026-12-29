// Settings → Playbooks: reusable procedures learned from conversations. Add, edit or delete them here; the side
// panel's `/` launcher starts one.
import * as Dialog from '@radix-ui/react-dialog';
import { useState } from 'react';
import { deletePlaybook } from '@src/store/playbooks';
import type { SavedPlaybook } from '@src/store/playbooks';
import { Button } from '@src/ui/components';
import { t } from '@src/ui/i18n';
import { CloseIcon, PencilIcon, TrashIcon } from '@src/ui/icons';
import { PlaybookEditor, usePlaybooks } from '@src/ui/playbooks';
import type { PlaybookDraftInput } from '@src/ui/playbooks';
import { SettingsCard } from './SettingsCard';

const EMPTY: PlaybookDraftInput = { name: '', description: '', text: '' };

function toDraft(p: SavedPlaybook): PlaybookDraftInput {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    text: p.text,
    startUrl: p.startUrl,
    mode: p.mode,
  };
}

const ICON_BUTTON =
  'rounded-md p-1.5 text-nb-muted hover:bg-nb-surface hover:text-nb-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent';

export function PlaybooksSection() {
  const playbooks = usePlaybooks();
  const [editing, setEditing] = useState<PlaybookDraftInput | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-6">
      <h2 className="sr-only">{t('settings.nav.playbooks')}</h2>
      <SettingsCard
        title={t('settings.nav.playbooks')}
        description={t('playbook.hint')}
        className="flex flex-col gap-6 pt-2">
        <Button className="self-start" variant="primary" onClick={() => setEditing(EMPTY)}>
          {t('playbook.new')}
        </Button>
        {playbooks.length ? (
          <ul className="divide-y divide-nb-border border-t border-nb-border" aria-label={t('settings.nav.playbooks')}>
            {playbooks.map(p => (
              <li key={p.id} className="flex flex-col gap-1 py-3">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-medium">/{p.name}</span>
                  <span className="flex-1" />
                  <button
                    type="button"
                    className={ICON_BUTTON}
                    aria-label={`${t('shortcut.edit')} /${p.name}`}
                    title={t('shortcut.edit')}
                    onClick={() => setEditing(toDraft(p))}>
                    <PencilIcon size={16} />
                  </button>
                  {deleting === p.id ? (
                    <>
                      <span className="text-xs">{t('playbook.confirmDelete')}</span>
                      <Button variant="danger" onClick={() => void deletePlaybook(p.id).then(() => setDeleting(null))}>
                        {t('playbook.delete')}
                      </Button>
                      <Button variant="ghost" onClick={() => setDeleting(null)}>
                        {t('common.cancel')}
                      </Button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className={ICON_BUTTON}
                      aria-label={`${t('playbook.delete')} /${p.name}`}
                      title={t('playbook.delete')}
                      onClick={() => setDeleting(p.id)}>
                      <TrashIcon size={16} />
                    </button>
                  )}
                </div>
                {p.description ? <p className="text-xs text-nb-muted">{p.description}</p> : null}
                <p className="line-clamp-2 whitespace-pre-wrap text-sm">{p.text}</p>
                <p className="text-xs text-nb-muted">
                  {p.startUrl ? `${p.startUrl} · ` : ''}
                  {t('playbook.runs', { count: p.runCount })}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-nb-muted">{t('playbook.empty')}</p>
        )}
      </SettingsCard>
      <Dialog.Root open={editing !== null} onOpenChange={open => !open && setEditing(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/40" />
          <Dialog.Content
            aria-describedby={undefined}
            className="fixed left-1/2 top-1/2 flex max-h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-xl border border-nb-border bg-nb-bg p-5 shadow-pop focus:outline-none sm:p-6">
            <div className="flex items-center gap-2">
              <Dialog.Title className="flex-1 text-xl font-semibold">
                {editing?.id ? t('playbook.editTitle', { name: editing.name }) : t('playbook.new')}
              </Dialog.Title>
              <Dialog.Close
                className="flex size-8 items-center justify-center rounded-lg text-nb-muted hover:bg-nb-surface hover:text-nb-fg"
                aria-label={t('common.close')}>
                <CloseIcon size={18} />
              </Dialog.Close>
            </div>
            {editing ? (
              <PlaybookEditor initial={editing} key={editing.id ?? 'new'} onDone={() => setEditing(null)} />
            ) : null}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
