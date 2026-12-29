// A compact checklist above the transcript showing the agent's current task list.
import { t } from '@src/ui/i18n';
import type { TaskItem } from './task-list';

export function TaskList({ items }: { items: TaskItem[] }) {
  if (!items.length) return null;
  const done = items.filter(i => i.status === 'done').length;
  return (
    <section
      aria-label={t('task.list')}
      className="max-h-36 shrink-0 overflow-y-auto border-b border-nb-border px-4 py-2 text-xs">
      <div className="mb-1 flex items-center gap-2 text-nb-muted">
        <span className="font-medium">{t('task.list')}</span>
        <span>{t('task.progress', { done, count: items.length })}</span>
      </div>
      <ul className="flex flex-col gap-0.5">
        {items.map((item, i) => (
          <li key={`${i}:${item.text}`} className="flex items-start gap-1.5">
            <span
              aria-hidden
              className={
                item.status === 'done'
                  ? 'text-green-600'
                  : item.status === 'in_progress'
                    ? 'text-nb-link'
                    : 'text-nb-muted'
              }>
              {item.status === 'done' ? '✓' : item.status === 'in_progress' ? '◐' : '○'}
            </span>
            <span className={item.status === 'done' ? 'text-nb-muted line-through' : ''}>{item.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
