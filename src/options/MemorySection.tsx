// Settings → Memory: what the agent keeps across conversations. In the first release that is the custom instructions
// the user writes; saved memory that the agent writes is for later.
import { useEffect, useRef, useState } from 'react';
import { memoryStorage } from '@src/store/memory';
import {
  activePersona,
  checkPersona,
  deletePersona,
  personasStorage,
  savePersona,
  setActivePersona,
} from '@src/store/personas';
import type { PersonaBook } from '@src/store/personas';
import type { MemoryNote } from '@src/store/memory';
import { DEFAULT_SETTINGS, settingsStorage } from '@src/store/settings';
import { CUSTOM_INSTRUCTIONS_MAX } from '@src/store/types';
import { useStorage } from '@src/ui/hooks';
import { t } from '@src/ui/i18n';
import { TrashIcon } from '@src/ui/icons';
import { Button, Field, Input } from '@src/ui/components';
import { SettingsCard } from './SettingsCard';

/**
 * Custom instructions: edited here only, kept as typed and saved after a pause or on leaving the field, so the stored
 * value never moves the caret.
 */
function CustomInstructions() {
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);
  const [draft, setDraft] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const value = draft ?? settings.customInstructions;
  const save = (text: string) => {
    clearTimeout(timer.current);
    void settingsStorage.set(s => ({ ...s, customInstructions: text })).then(() => setSaved(true));
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <SettingsCard
      title={t('agent.instructions')}
      description={t('agent.instructionsHint')}
      className="flex flex-col gap-2">
      <textarea
        aria-label={t('agent.instructions')}
        value={value}
        rows={6}
        maxLength={CUSTOM_INSTRUCTIONS_MAX}
        className="rounded-lg border border-nb-border bg-nb-bg px-3 py-2 text-[15px] leading-relaxed focus:border-nb-accent focus:outline-none focus:ring-2 focus:ring-nb-accent/25"
        onChange={e => {
          const text = e.target.value;
          setDraft(text);
          setSaved(false);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => save(text), 600);
        }}
        onBlur={() => draft !== null && draft !== settings.customInstructions && save(draft)}
      />
      <p className="text-sm text-nb-muted">
        {t('agent.instructionsCount', {
          count: value.length.toLocaleString(),
          max: CUSTOM_INSTRUCTIONS_MAX.toLocaleString(),
        })}
        {saved && draft !== null && draft === settings.customInstructions ? ` · ${t('agent.instructionsSaved')}` : ''}
      </p>
    </SettingsCard>
  );
}

const NO_BOOK: PersonaBook = { activeId: null, items: [] };

/** Personas: named instruction sets; the active one is added to every conversation's prompt. */
function Personas() {
  const book = useStorage(personasStorage, NO_BOOK);
  const active = activePersona(book);
  const [editing, setEditing] = useState<{ id?: string; name: string; instructions: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <SettingsCard title={t('persona.title')} description={t('persona.hint')} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-nb-muted">{t('persona.active')}:</span>
        <span>{active ? active.name : t('persona.none')}</span>
        {active ? (
          <Button variant="ghost" onClick={() => void setActivePersona(null)}>
            {t('persona.clear')}
          </Button>
        ) : null}
        {editing ? null : (
          <Button
            className="ml-auto"
            variant="primary"
            onClick={() => {
              setError(null);
              setEditing({ name: '', instructions: '' });
            }}>
            {t('persona.new')}
          </Button>
        )}
      </div>
      {editing ? (
        <form
          className="flex flex-col gap-3 border-t border-nb-border pt-4"
          onSubmit={e => {
            e.preventDefault();
            const problem = checkPersona(editing.name, editing.instructions);
            if (problem) return setError(t(problem));
            void savePersona(editing).then(() => setEditing(null));
          }}>
          <Field label={t('persona.name')}>
            <Input
              aria-label={t('persona.name')}
              value={editing.name}
              maxLength={60}
              onChange={e => setEditing({ ...editing, name: e.target.value })}
            />
          </Field>
          <Field label={t('persona.instructions')}>
            <textarea
              aria-label={t('persona.instructions')}
              value={editing.instructions}
              rows={5}
              maxLength={4000}
              className="rounded-lg border border-nb-border bg-nb-bg px-2.5 py-1.5 text-sm focus:border-nb-accent focus:outline-none focus:ring-2 focus:ring-nb-accent/25"
              onChange={e => setEditing({ ...editing, instructions: e.target.value })}
            />
          </Field>
          {error ? (
            <p role="alert" className="text-xs text-red-700 dark:text-red-300">
              {error}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" variant="primary">
              {t('common.save')}
            </Button>
            <Button onClick={() => setEditing(null)}>{t('common.cancel')}</Button>
          </div>
        </form>
      ) : null}
      {book.items.length ? (
        <ul className="divide-y divide-nb-border border-t border-nb-border" aria-label={t('persona.title')}>
          {book.items.map(persona => (
            <li key={persona.id} className="flex flex-col gap-1 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{persona.name}</span>
                {persona.id === book.activeId ? (
                  <span className="rounded-full bg-nb-surface px-2 text-[10px] text-nb-muted">
                    {t('persona.inUse')}
                  </span>
                ) : (
                  <Button variant="ghost" onClick={() => void setActivePersona(persona.id)}>
                    {t('persona.use')}
                  </Button>
                )}
                <span className="flex-1" />
                <Button variant="ghost" onClick={() => setEditing(persona)}>
                  {t('shortcut.edit')}
                </Button>
                <button
                  type="button"
                  aria-label={`${t('persona.delete')}: ${persona.name}`}
                  title={t('persona.delete')}
                  className="rounded-md p-1.5 text-nb-muted hover:bg-nb-surface hover:text-nb-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent"
                  onClick={() => void deletePersona(persona.id)}>
                  <TrashIcon size={16} />
                </button>
              </div>
              <p className="line-clamp-2 text-sm text-nb-muted">{persona.instructions}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </SettingsCard>
  );
}

const NO_NOTES: MemoryNote[] = [];

/** Notes the agent saved with its `remember` tool; the user can delete any of them. */
function SavedMemory() {
  const notes = useStorage(memoryStorage, NO_NOTES);
  const remove = (id: string) => void memoryStorage.set(list => list.filter(n => n.id !== id));
  return (
    <SettingsCard title={t('memory.saved')} description={t('memory.savedHint')} className="flex flex-col gap-3">
      {notes.length ? (
        <ul className="divide-y divide-nb-border border-y border-nb-border">
          {notes.map(note => (
            <li key={note.id} className="flex items-start gap-3 py-2.5 text-[15px]">
              <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{note.text}</span>
              <button
                type="button"
                aria-label={`${t('memory.delete')}: ${note.text}`}
                title={t('memory.delete')}
                className="rounded-md p-1.5 text-nb-muted hover:bg-nb-surface hover:text-nb-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent"
                onClick={() => remove(note.id)}>
                <TrashIcon size={16} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-nb-muted">{t('memory.empty')}</p>
      )}
    </SettingsCard>
  );
}

export function MemorySection() {
  return (
    <div className="flex flex-col gap-6">
      <h2 className="sr-only">{t('settings.nav.memory')}</h2>
      <CustomInstructions />
      <Personas />
      <SavedMemory />
    </div>
  );
}
