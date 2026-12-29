// Local slash commands: /mode and /model change the panel's settings without a model call.
import type { ModelRef, PermissionMode } from '@src/store/types';
import type { ModelChoice } from './ModelMenu';

export const MODES: readonly PermissionMode[] = ['ask', 'auto'];

export type LocalCommand =
  | { kind: 'mode'; mode: PermissionMode }
  | { kind: 'model'; model: ModelRef }
  | { kind: 'error'; error: 'modeInvalid' | 'noModels' | 'modelNotFound' | 'modelAmbiguous'; query?: string };

function sameModel(a: ModelRef | null, b: ModelRef): boolean {
  return !!a && a.providerId === b.providerId && a.model === b.model;
}

function parseMode(arg: string, current: PermissionMode): LocalCommand | null {
  if (!arg) return { kind: 'mode', mode: MODES[(MODES.indexOf(current) + 1) % MODES.length] };
  const value = arg.toLowerCase();
  return MODES.includes(value as PermissionMode) ? { kind: 'mode', mode: value as PermissionMode } : { kind: 'error', error: 'modeInvalid' };
}

function parseModel(arg: string, current: ModelRef | null, models: ModelChoice[]): LocalCommand | null {
  if (!models.length) return { kind: 'error', error: 'noModels' };
  if (!arg) {
    const at = models.findIndex(m => sameModel(current, m.ref));
    return { kind: 'model', model: models[(at + 1) % models.length].ref };
  }
  const query = arg.toLowerCase();
  const exact = models.filter(m => m.name.toLowerCase() === query || m.ref.model.toLowerCase() === query);
  const matches = exact.length
    ? exact
    : models.filter(m => m.label.toLowerCase().includes(query) || m.ref.model.toLowerCase().includes(query));
  if (matches.length === 1) return { kind: 'model', model: matches[0].ref };
  return { kind: 'error', error: matches.length ? 'modelAmbiguous' : 'modelNotFound', query: arg };
}

/** Parses /mode or /model, or returns null for any other text. */
export function parseLocalCommand(
  text: string,
  current: { mode: PermissionMode; model: ModelRef | null; models: ModelChoice[] },
): LocalCommand | null {
  const trimmed = text.trim();
  const match = /^\/(mode|model)(?:\s+(.*))?$/is.exec(trimmed);
  if (!match) return null;
  const arg = (match[2] ?? '').trim();
  return match[1].toLowerCase() === 'mode'
    ? parseMode(arg, current.mode)
    : parseModel(arg, current.model, current.models);
}
