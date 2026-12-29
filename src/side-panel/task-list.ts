// The agent's latest task list, read from its `todo` tool calls in the transcript so it stays live and survives a
// reload without a separate store.
import type { DisplayEntry } from '@src/ui/protocol';

export interface TaskItem {
  text: string;
  status: 'pending' | 'in_progress' | 'done';
}

/** The last successful `todo` call's items, or an empty list. */
export function latestTasks(entries: DisplayEntry[]): TaskItem[] {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.kind !== 'assistant') continue;
    for (let j = entry.tools.length - 1; j >= 0; j--) {
      const row = entry.tools[j];
      if (row.tool !== 'todo' || row.status === 'failed' || row.status === 'skipped') continue;
      const args = row.args as { items?: unknown } | undefined;
      if (!args || !Array.isArray(args.items)) continue;
      const items: TaskItem[] = [];
      for (const raw of args.items) {
        const rec = (raw ?? {}) as Record<string, unknown>;
        const text = typeof rec.text === 'string' ? rec.text.trim() : '';
        if (!text) continue;
        const status = rec.status === 'done' || rec.status === 'in_progress' ? rec.status : 'pending';
        items.push({ text, status });
      }
      if (items.length) return items;
    }
  }
  return [];
}
