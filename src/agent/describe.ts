// A plain-language line for a tool call, for the modes that do not act: a guide step the user does, or a dry-run
// preview. Pure, so the loop and the extension share one wording.

function targetText(target: unknown): string {
  if (!target || typeof target !== 'object') return '';
  const t = target as { ref?: unknown; role?: unknown; name?: unknown; tag?: unknown };
  const parts: string[] = [];
  if (typeof t.role === 'string' && t.role) parts.push(t.role);
  if (typeof t.name === 'string' && t.name) parts.push(`"${t.name}"`);
  const what = parts.join(' ');
  if (typeof t.ref === 'string' && t.ref) return what ? `${what} [${t.ref}]` : `[${t.ref}]`;
  if (what) return what;
  if (typeof t.tag === 'string' && t.tag) return t.tag;
  return 'the target';
}

function valueText(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return 'the value';
}

/** One line that names the action and its target, for example `click button "Sign in" [a12]`. */
export function describeAction(tool: string, args: Record<string, unknown>): string {
  const target = targetText(args.target);
  switch (tool) {
    case 'click':
      return `click ${target}`;
    case 'set':
      return `set ${target} to ${valueText(args.value)}`;
    case 'type':
      return `type ${valueText(args.text)} into ${args.target ? target : "the page's focused element"}`;
    case 'fill_form': {
      const fields = Array.isArray(args.fields) ? args.fields.length : 0;
      const submit = args.submit ? ' and submit the form' : '';
      return `fill ${fields || 'the'} field${fields === 1 ? '' : 's'}${submit}`;
    }
    case 'press':
      return `press ${String(args.keys ?? 'a key')}${args.target ? ` on ${target}` : ''}`;
    case 'hover':
      return `hover over ${target}`;
    case 'scroll': {
      if (typeof args.to === 'string') return `scroll to the ${args.to} of the page`;
      if (args.to) return `scroll to ${targetText(args.to)}`;
      const by = args.by as { pages?: number; px?: number } | undefined;
      if (by?.pages) return `scroll ${by.pages > 0 ? 'down' : 'up'} ${Math.abs(by.pages)} page(s)`;
      if (by?.px) return `scroll ${by.px > 0 ? 'down' : 'up'} ${Math.abs(by.px)} pixels`;
      return 'scroll the page';
    }
    case 'navigate':
      if (typeof args.url === 'string' && args.url) return `go to ${args.url}`;
      if (args.action === 'back') return 'go back';
      if (args.action === 'forward') return 'go forward';
      if (args.action === 'reload') return 'reload the page';
      return 'navigate the page';
    case 'tabs': {
      if (args.action === 'open') return `open a new tab${args.url ? ` at ${String(args.url)}` : ''}`;
      if (args.action === 'select') return `switch to tab ${String(args.tabId ?? '')}`.trim();
      if (args.action === 'close') return `close tab ${String(args.tabId ?? '')}`.trim();
      return 'list the tabs';
    }
    case 'upload': {
      const files = Array.isArray(args.attachments)
        ? args.attachments.length
        : Array.isArray(args.paths)
          ? args.paths.length
          : 0;
      return `upload ${files || 'a'} file${files === 1 ? '' : 's'} into ${args.target ? target : 'the file input'}`;
    }
    case 'handle_dialog':
      return args.accept ? 'accept the page dialog' : 'dismiss the page dialog';
    case 'save_file':
      return `save a file${typeof args.name === 'string' ? ` named ${args.name}` : ''}`;
    default:
      return tool;
  }
}
