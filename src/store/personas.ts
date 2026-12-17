// Personas: saved sets of instructions the user writes, one of which can be active in every conversation.
// Stored in chrome.storage.local; only the user edits them, in Settings → Memory.
import { newId } from './conversations';
import { createStorage } from './storage';

export interface Persona {
  id: string;
  name: string;
  instructions: string;
}

export interface PersonaBook {
  activeId: string | null;
  items: Persona[];
}

export const PERSONA_NAME_MAX = 60;
export const PERSONA_TEXT_MAX = 4000;

export const personasStorage = createStorage<PersonaBook>(
  'nb.personas',
  { activeId: null, items: [] },
  {
    liveUpdate: true,
    merge: stored => {
      if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return { activeId: null, items: [] };
      const book = stored as Partial<PersonaBook>;
      const items = Array.isArray(book.items)
        ? book.items.filter(
            (p): p is Persona =>
              !!p &&
              typeof p === 'object' &&
              typeof (p as Persona).id === 'string' &&
              typeof (p as Persona).name === 'string' &&
              typeof (p as Persona).instructions === 'string',
          )
        : [];
      const activeId =
        typeof book.activeId === 'string' && items.some(p => p.id === book.activeId) ? book.activeId : null;
      return { activeId, items };
    },
  },
);

/** Why a persona cannot be saved, or null. Messages are i18n keys for the editor. */
export function checkPersona(name: string, instructions: string): 'persona.error.name' | 'persona.error.text' | null {
  if (!name.replace(/\s+/g, ' ').trim()) return 'persona.error.name';
  const text = instructions.trim();
  if (!text || text.length > PERSONA_TEXT_MAX) return 'persona.error.text';
  return null;
}

/** The active persona, if its id still names one. */
export function activePersona(book: PersonaBook): Persona | undefined {
  return book.activeId ? book.items.find(p => p.id === book.activeId) : undefined;
}

/** Adds or updates a persona. Returns its id. */
export async function savePersona(input: { id?: string; name: string; instructions: string }): Promise<string> {
  const id = input.id ?? newId();
  const name = input.name.replace(/\s+/g, ' ').trim().slice(0, PERSONA_NAME_MAX);
  const instructions = input.instructions.trim().slice(0, PERSONA_TEXT_MAX);
  await personasStorage.set(book => ({
    ...book,
    items: book.items.some(p => p.id === id)
      ? book.items.map(p => (p.id === id ? { id, name, instructions } : p))
      : [...book.items, { id, name, instructions }],
  }));
  return id;
}

export async function deletePersona(id: string): Promise<void> {
  await personasStorage.set(book => ({
    activeId: book.activeId === id ? null : book.activeId,
    items: book.items.filter(p => p.id !== id),
  }));
}

export async function setActivePersona(id: string | null): Promise<void> {
  await personasStorage.set(book => ({
    ...book,
    activeId: id && book.items.some(p => p.id === id) ? id : null,
  }));
}
