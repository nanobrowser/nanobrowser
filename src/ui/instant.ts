// Instant commands: a few short slash commands the extension runs straight through the layer, with no model call.
// They cover moving around the page and tabs, so small actions cost nothing and take one step.
export interface InstantCommand {
  tool: string;
  args: Record<string, unknown>;
  /** The line shown in the panel's launcher and the chat history. */
  label: string;
}

function urlFromText(text: string): string | undefined {
  const raw = text.trim();
  if (!raw || /\s/.test(raw)) return undefined;
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? candidate : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Parses an instant slash command, or returns null when the text is a normal message or a shortcut. The commands are:
 * /back, /forward, /reload, /scroll up|down [pages]|top|bottom, /open <url>, /newtab [url], /tabs.
 */
export function parseInstantCommand(text: string): InstantCommand | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('/')) return null;
  const space = trimmed.search(/\s/);
  const name = (space < 0 ? trimmed.slice(1) : trimmed.slice(1, space)).toLowerCase();
  const rest = space < 0 ? '' : trimmed.slice(space).trim();
  switch (name) {
    case 'back':
      return { tool: 'navigate', args: { action: 'back', intent: 'user command' }, label: 'Go back' };
    case 'forward':
      return { tool: 'navigate', args: { action: 'forward', intent: 'user command' }, label: 'Go forward' };
    case 'reload':
      return { tool: 'navigate', args: { action: 'reload', intent: 'user command' }, label: 'Reload the page' };
    case 'tabs':
      return { tool: 'tabs', args: { action: 'list', intent: 'user command' }, label: 'List the tabs' };
    case 'newtab': {
      const url = urlFromText(rest);
      return {
        tool: 'tabs',
        args: { action: 'open', ...(url ? { url } : {}), intent: 'user command' },
        label: 'Open a new tab',
      };
    }
    case 'open': {
      const url = urlFromText(rest);
      if (!url) return null;
      return { tool: 'navigate', args: { url, intent: 'user command' }, label: 'Open the page' };
    }
    case 'scroll': {
      const parts = rest.toLowerCase().split(/\s+/).filter(Boolean);
      const first = parts[0] ?? 'down';
      if (first === 'top' || first === 'bottom') {
        return {
          tool: 'scroll',
          args: { to: first, intent: 'user command' },
          label: `Scroll to the ${first}`,
        };
      }
      const direction = first === 'up' ? -1 : first === 'down' ? 1 : first === '' ? 1 : 0;
      if (!direction) return null;
      const pages = Math.min(10, Math.max(1, Math.round(Number(parts[1] ?? 1)) || 1));
      return {
        tool: 'scroll',
        args: { by: { pages: direction * pages }, intent: 'user command' },
        label: `Scroll ${first === 'up' ? 'up' : 'down'}`,
      };
    }
    default:
      return null;
  }
}

/** The instant commands the `/` launcher offers, in order. */
export const INSTANT_COMMANDS = [
  'back',
  'forward',
  'reload',
  'scroll down',
  'scroll up',
  'scroll top',
  'scroll bottom',
  'tabs',
] as const;
