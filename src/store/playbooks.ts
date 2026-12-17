// Playbooks: reusable procedures learned from a conversation. Each one is plain JSON in IndexedDB, like shortcuts, and
// the user can start it with `/` in the side panel. Only this module writes them.
import { db } from './db';
import { newId } from './conversations';
import { DESCRIPTION_MAX, isStartUrl, NAME_MAX } from './shortcuts';
import type { PermissionMode, StoredPlaybook } from './types';

export interface Playbook {
  /** Lowercase letters, digits and hyphens; the launcher shows `/name`. */
  name: string;
  /** One line that says when to use it. */
  description: string;
  /** The reusable instructions sent as the user's message. */
  text: string;
  startUrl?: string;
  mode?: PermissionMode;
}

export type PlaybookDraft = Playbook;

export interface SavedPlaybook extends Playbook {
  id: string;
  /** Conversation ids this playbook was learned from, newest last. */
  sourceConversationIds: string[];
  /** Increases on each refine or edit. */
  version: number;
  createdAt: string;
  updatedAt: string;
  runCount: number;
  lastRunAt?: string;
}

export const PLAYBOOK_TEXT_MAX = 12_000;
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const RESERVED = new Set(['new', 'compact']);

/** A launcher-safe name from free text: lowercase letters, digits and single hyphens. */
export function slugName(raw: string, fallback = 'playbook'): string {
  const slug = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, NAME_MAX)
    .replace(/-+$/g, '');
  if (!slug) return fallback;
  if (RESERVED.has(slug)) return `${slug}-playbook`.slice(0, NAME_MAX);
  return slug;
}

/** Why a playbook cannot be saved, or null. Messages are i18n keys for the editor. */
export function checkPlaybook(
  p: Playbook,
  others: Array<{ name: string }> = [],
): 'playbook.error.name' | 'playbook.error.taken' | 'playbook.error.text' | 'playbook.error.url' | null {
  if (!NAME.test(p.name) || p.name.length > NAME_MAX) return 'playbook.error.name';
  if (RESERVED.has(p.name) || others.some(o => o.name === p.name)) return 'playbook.error.taken';
  const text = p.text.trim();
  if (!text || text.length > PLAYBOOK_TEXT_MAX) return 'playbook.error.text';
  if (p.description.trim().length > DESCRIPTION_MAX) return 'playbook.error.text';
  if (p.startUrl && !isStartUrl(p.startUrl)) return 'playbook.error.url';
  return null;
}

function read(stored: unknown): SavedPlaybook | null {
  if (!stored || typeof stored !== 'object') return null;
  const v = stored as Record<string, unknown>;
  if (typeof v.id !== 'string' || !v.id) return null;
  if (typeof v.name !== 'string' || !NAME.test(v.name) || v.name.length > NAME_MAX) return null;
  if (typeof v.text !== 'string' || !v.text.trim()) return null;
  const startUrl = typeof v.startUrl === 'string' && isStartUrl(v.startUrl) ? v.startUrl : undefined;
  const mode = v.mode === 'ask' || v.mode === 'auto' ? v.mode : undefined;
  const sources = Array.isArray(v.sourceConversationIds)
    ? v.sourceConversationIds.filter((id): id is string => typeof id === 'string' && !!id)
    : [];
  return {
    id: v.id,
    name: v.name,
    description: typeof v.description === 'string' ? v.description.slice(0, DESCRIPTION_MAX) : '',
    text: v.text.slice(0, PLAYBOOK_TEXT_MAX),
    ...(startUrl ? { startUrl } : {}),
    ...(mode ? { mode } : {}),
    sourceConversationIds: sources,
    version: typeof v.version === 'number' && Number.isFinite(v.version) && v.version >= 1 ? Math.floor(v.version) : 1,
    createdAt: typeof v.createdAt === 'string' ? v.createdAt : '',
    updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : '',
    runCount:
      typeof v.runCount === 'number' && Number.isFinite(v.runCount) && v.runCount >= 0 ? Math.floor(v.runCount) : 0,
    ...(typeof v.lastRunAt === 'string' && v.lastRunAt ? { lastRunAt: v.lastRunAt } : {}),
  };
}

/** By name, the launcher's order. */
export function playbookOrder(list: SavedPlaybook[]): SavedPlaybook[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name));
}

export async function listPlaybooks(): Promise<SavedPlaybook[]> {
  const all = await (await db()).getAll('playbooks');
  return playbookOrder(all.map(read).filter((p): p is SavedPlaybook => !!p));
}

export async function getPlaybook(id: string): Promise<SavedPlaybook | undefined> {
  const stored = await (await db()).get('playbooks', id);
  return stored ? (read(stored) ?? undefined) : undefined;
}

/** Writes a playbook: a new one without `id`. Updating keeps its history, version count and run count. */
export async function savePlaybook(
  input: Playbook & { id?: string; sourceConversationId?: string },
): Promise<SavedPlaybook> {
  const database = await db();
  const existing = input.id ? read(await database.get('playbooks', input.id)) : null;
  const id = existing?.id ?? input.id ?? newId();
  const now = new Date().toISOString();
  const sources = [...(existing?.sourceConversationIds ?? [])];
  if (input.sourceConversationId && !sources.includes(input.sourceConversationId)) {
    sources.push(input.sourceConversationId);
  }
  const startUrl = input.startUrl?.trim() || undefined;
  const playbook: SavedPlaybook = {
    id,
    name: input.name.trim(),
    description: input.description.trim(),
    text: input.text.trim(),
    ...(startUrl && isStartUrl(startUrl) ? { startUrl } : {}),
    ...(input.mode === 'ask' || input.mode === 'auto' ? { mode: input.mode } : {}),
    sourceConversationIds: sources,
    version: existing ? existing.version + 1 : 1,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    runCount: existing?.runCount ?? 0,
    ...(existing?.lastRunAt ? { lastRunAt: existing.lastRunAt } : {}),
  };
  await database.put('playbooks', playbook);
  notify();
  return playbook;
}

export async function markPlaybookRun(id: string): Promise<void> {
  const database = await db();
  const tx = database.transaction('playbooks', 'readwrite');
  const stored = read(await tx.store.get(id));
  if (stored) {
    await tx.store.put({ ...stored, runCount: stored.runCount + 1, lastRunAt: new Date().toISOString() });
  }
  await tx.done;
  if (stored) notify();
}

export async function deletePlaybook(id: string): Promise<void> {
  await (await db()).delete('playbooks', id);
  notify();
}

export async function clearPlaybooks(): Promise<void> {
  await (await db()).clear('playbooks');
  notify();
}

/** Puts saved playbooks back as they were in a version-history snapshot. */
export async function restorePlaybooks(list: StoredPlaybook[]): Promise<void> {
  const database = await db();
  await database.clear('playbooks');
  for (const item of list) {
    const clean = read(item);
    if (clean) await database.put('playbooks', clean);
  }
  notify();
}

const CHANNEL = 'nb-playbooks';

function notify(): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage('changed');
  channel.close();
}

/** Calls `listener` when playbooks change in any of the extension's pages. */
export function onPlaybooksChanged(listener: () => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = () => listener();
  return () => channel.close();
}
