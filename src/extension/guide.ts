// Guide mode: the agent does not act on the page. It calls the tool it would use, and this module highlights the
// target element on the page and shows the step in a small banner, so the user can do it themselves.
import type { ToolCallRequest } from '@src/llm';
import type { Session } from '@src/browser-control';
import { describeAction } from '@src/agent/describe';

export interface GuideMark {
  role?: string;
  name?: string;
  text: string;
}

/** Draws (or replaces) one guide mark in the page. Self-contained: passed whole to chrome.scripting.executeScript. */
export function drawGuide(mark: GuideMark): boolean {
  const KEY = '__nanobrowserGuide';
  type Box = { host: HTMLElement; timer: ReturnType<typeof setInterval>; cleanup: () => void };
  const g = globalThis as unknown as Record<string, Box | undefined>;
  const remove = () => {
    const old = g[KEY];
    if (!old) return;
    clearInterval(old.timer);
    old.cleanup();
    old.host.remove();
    g[KEY] = undefined;
  };
  remove();

  const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const name = norm(mark.name);
  const role = norm(mark.role);

  const roleMatches = (el: Element): boolean => {
    const tag = el.tagName.toLowerCase();
    const explicit = norm(el.getAttribute('role'));
    switch (role) {
      case 'button':
        return (
          tag === 'button' ||
          explicit === 'button' ||
          (tag === 'input' && ['button', 'submit', 'reset'].includes((el as HTMLInputElement).type))
        );
      case 'link':
        return (tag === 'a' && el.hasAttribute('href')) || explicit === 'link';
      case 'textbox':
      case 'searchbox':
        return (
          tag === 'textarea' ||
          (tag === 'input' &&
            ['text', 'search', 'email', 'url', 'tel', 'password', ''].includes((el as HTMLInputElement).type)) ||
          (el as HTMLElement).isContentEditable ||
          explicit === role
        );
      case 'checkbox':
        return (tag === 'input' && (el as HTMLInputElement).type === 'checkbox') || explicit === 'checkbox';
      case 'radio':
        return (tag === 'input' && (el as HTMLInputElement).type === 'radio') || explicit === 'radio';
      case 'combobox':
      case 'listbox':
        return tag === 'select' || explicit === role;
      case 'tab':
        return explicit === 'tab';
      case 'menuitem':
        return explicit === 'menuitem';
      default:
        return true;
    }
  };

  const nameOf = (el: Element): string => {
    const html = el as HTMLElement;
    const input = el as HTMLInputElement;
    return norm(
      el.getAttribute('aria-label') ||
        html.innerText ||
        input.value ||
        el.getAttribute('title') ||
        el.getAttribute('placeholder') ||
        el.getAttribute('alt') ||
        '',
    );
  };

  let best: Element | null = null;
  if (name) {
    const selector =
      'a,button,input,textarea,select,[role],[aria-label],[title],[placeholder],[contenteditable="true"]';
    let chosen: Element | null = null;
    let chosenScore = 0;
    for (const el of document.querySelectorAll(selector)) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) continue;
      const n = nameOf(el);
      const nameScore = n === name ? 3 : n.includes(name) || (n && name.includes(n)) ? 2 : 0;
      if (!nameScore) continue;
      const score = nameScore + (role ? (roleMatches(el) ? 2 : -1) : 0);
      if (score > chosenScore) {
        chosen = el;
        chosenScore = score;
      }
    }
    if (chosen && chosenScore >= 2) best = chosen;
  }

  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.setAttribute('data-nanobrowser-guide', '');
  host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;display:block';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    .box { position:fixed; border:3px solid rgb(0 115 220 / 0.95); border-radius:6px; box-shadow:0 0 0 4px rgb(0 115 220 / 0.18); pointer-events:none; }
    .banner { position:fixed; left:50%; bottom:16px; transform:translateX(-50%); max-width:min(560px, calc(100vw - 32px)); background:#111827; color:#f9fafb; font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; padding:10px 14px; border-radius:10px; box-shadow:0 8px 24px rgb(0 0 0 / 0.28); pointer-events:none; }
    .banner b { color:#93c5fd; font-weight:600; margin-right:6px; }
  </style><div class="box" hidden></div><div class="banner"><b>Nanobrowser guide</b><span></span></div>`;
  document.documentElement.appendChild(host);
  const box = root.querySelector<HTMLElement>('.box')!;
  const label = root.querySelector<HTMLElement>('.banner span')!;
  label.textContent = mark.text;

  const place = () => {
    if (!best || !best.isConnected) {
      box.hidden = true;
      return;
    }
    const rect = best.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    box.style.left = `${Math.max(0, rect.left - 3)}px`;
    box.style.top = `${Math.max(0, rect.top - 3)}px`;
    box.style.width = `${rect.width + 6}px`;
    box.style.height = `${rect.height + 6}px`;
  };
  place();
  const timer = setInterval(place, 250);
  const onScroll = () => place();
  addEventListener('scroll', onScroll, true);
  addEventListener('resize', onScroll);
  let ttl = 30;
  const countdown = setInterval(() => {
    ttl--;
    if (ttl <= 0) remove();
  }, 1000);
  const cleanup = () => {
    removeEventListener('scroll', onScroll, true);
    removeEventListener('resize', onScroll);
    clearInterval(countdown);
  };
  g[KEY] = { host, timer, cleanup };
  if (!globalThis.chrome?.runtime?.id) remove();
  return Boolean(best);
}

/** Shows the step for a call the loop did not dispatch, and returns the line the model reads. */
export async function showGuide(session: Session, call: ToolCallRequest): Promise<string> {
  const args = (call.input ?? {}) as Record<string, unknown>;
  const target = args.target as { ref?: unknown } | undefined;
  const ref = typeof target?.ref === 'string' ? target.ref : undefined;
  const record = ref ? session.controller.registry.get(ref) : undefined;
  const tabId = record?.tabId ?? (typeof args.tabId === 'number' ? args.tabId : session.activeTabId);
  const step = describeAction(call.toolName, args);
  let highlighted = false;
  if (tabId !== null && tabId !== undefined) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: drawGuide,
        args: [{ role: record?.print.role, name: record?.print.name, text: step }],
        injectImmediately: true,
      });
      highlighted = results.some(r => r.result === true);
    } catch {
      // A page Chrome does not script: the banner cannot be shown; the model still tells the user the step.
    }
  }
  return [
    `guide mode: nothing was dispatched. The step is: ${step}.`,
    highlighted
      ? 'The target element is highlighted on the page for the user.'
      : 'The step is shown to the user in the side panel.',
    'Tell the user to do this step in one short sentence, then call done with outcome "partial" and that sentence as the summary.',
  ].join(' ');
}
