// Turns a finished conversation into a Playbook: a compact, reusable prompt with steps, sites, inputs and checks.
// One model call does the compression; parsing is forgiving so prose or fenced JSON still produce a usable draft.
import { activeBranch, getConversation } from '@src/store/conversations';
import { checkPlaybook, slugName, PLAYBOOK_TEXT_MAX } from '@src/store/playbooks';
import type { Playbook, PlaybookDraft, SavedPlaybook } from '@src/store/playbooks';
import type { DisplayEntry } from '@src/ui/protocol';
import type { PermissionMode } from '@src/store/types';
import { DESCRIPTION_MAX, isStartUrl } from '@src/store/shortcuts';
import { toDisplay } from '@src/agent/display';
import { turnEffort } from '@src/agent/run';
import { streamTurn } from '@src/llm';
import { livePair, resolveModel } from './models';

const TRANSCRIPT_MAX = 18_000;
const SYSTEM = `You write Playbooks for a browser automation agent. A Playbook is a compact set of instructions that lets the agent repeat a task in a later conversation without the old chat history.

Respond with only one JSON object with these keys:
{"name":"slug","description":"one sentence on when to use it","startUrl":"https://... or empty","mode":"ask or auto","text":"the instructions"}

Rules:
- Capture the user's task, constraints, sites, verified steps, inputs and success checks from the conversation.
- Write "text" as direct instructions to the browser agent. Use {{placeholders}} for values that change between runs.
- Keep stable page labels or selectors only when the conversation verified them. Do not invent details.
- Record pitfalls or checks that prevented mistakes, and say what the final answer should include.
- Never include passwords, card numbers, API keys, tokens or other secrets.
- Keep the text under 900 words. When refining an existing Playbook, merge new lessons into it and keep its useful steps.`;

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** A readable transcript of the active conversation for summarising. Early task text and recent steps are kept. */
export function playbookTranscript(entries: DisplayEntry[], max = TRANSCRIPT_MAX): string {
  const lines: string[] = [];
  for (const entry of entries) {
    if (entry.kind === 'user') {
      const extras = [
        ...(entry.attachments?.length ? [`[files: ${entry.attachments.map(a => a.name).join(', ')}]`] : []),
        ...(entry.quotes?.length ? [`[quotes: ${entry.quotes.map(q => clip(q.text, 200)).join(' | ')}]`] : []),
      ];
      const text = clip(entry.text, 2_000);
      if (text || extras.length) lines.push(`USER: ${[text, ...extras].filter(Boolean).join(' ')}`);
    } else if (entry.kind === 'assistant') {
      if (entry.text.trim()) lines.push(`ASSISTANT: ${clip(entry.text, 2_500)}`);
      for (const row of entry.tools) {
        if (row.tool === 'done' && row.status !== 'failed' && row.status !== 'skipped') continue;
        if (row.tool === 'opened') {
          lines.push('STEP: read the page');
          continue;
        }
        const args = row.args === undefined ? '' : ` ${clip(JSON.stringify(row.args), 300)}`;
        const outcome =
          row.status === 'failed' || row.status === 'skipped'
            ? ' FAILED'
            : row.text
              ? ` -> ${clip(row.text, row.status === 'done' ? 450 : 250)}`
              : '';
        lines.push(`STEP: ${row.tool}${args} [${row.status}]${outcome}`);
      }
    } else if (entry.kind === 'notice') {
      lines.push(`NOTE: ${clip(entry.text, 300)}`);
    } else if (entry.kind === 'download') {
      lines.push(`FILE: ${entry.name}`);
    }
  }
  let text = lines.join('\n');
  if (text.length > max) {
    // Keep the user's first task and the latest work, which matter most when improving the procedure.
    const head = text.slice(0, Math.floor(max * 0.25));
    const tail = text.slice(-Math.floor(max * 0.7));
    text = `${head}\n…\n${tail}`;
  }
  return text;
}

function stringField(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    if (typeof obj[key] === 'string' && (obj[key] as string).trim()) return (obj[key] as string).trim();
  }
  return '';
}

function parseObject(reply: string): Record<string, unknown> | null {
  const trimmed = reply.trim();
  const candidates = [
    trimmed,
    trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''),
    trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim() ?? '',
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start < 0 || end <= start) continue;
    try {
      const value: unknown = JSON.parse(candidate.slice(start, end + 1));
      if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
    } catch {
      // Try the next shape.
    }
  }
  return null;
}

export interface DraftFallback {
  title: string;
  mode?: PermissionMode;
  base?: SavedPlaybook;
  firstUser?: string;
}

/** A safe draft from whatever the model replied: JSON, fenced JSON, or plain prose as the instructions. */
export function parsePlaybookDraft(reply: string, fallback: DraftFallback): PlaybookDraft {
  const obj = parseObject(reply) ?? {};
  const base = fallback.base;
  const rawName = stringField(obj, 'name', 'title') || base?.name || fallback.title || 'playbook';
  let name = slugName(rawName);
  // Editing an existing playbook keeps its launcher name unless the draft explicitly supplies a different valid one.
  if (base && !stringField(obj, 'name', 'title')) name = base.name;
  const description =
    clip(
      stringField(obj, 'description', 'summary', 'when') ||
        base?.description ||
        fallback.title ||
        'Saved from a conversation.',
      DESCRIPTION_MAX,
    ) || 'Saved from a conversation.';
  let text = stringField(obj, 'text', 'prompt', 'instructions');
  if (!text && reply.trim() && !reply.trim().startsWith('{')) text = reply.trim();
  if (!text) text = base?.text || fallback.firstUser || '';
  const rawUrl = stringField(obj, 'startUrl', 'start_url', 'start-url') || base?.startUrl || '';
  const startUrl = rawUrl && isStartUrl(rawUrl) ? rawUrl : undefined;
  const rawMode = stringField(obj, 'mode');
  const mode: PermissionMode | undefined =
    rawMode === 'ask' || rawMode === 'auto' ? rawMode : (base?.mode ?? fallback.mode);
  return {
    name,
    description,
    text: text.trim().slice(0, PLAYBOOK_TEXT_MAX),
    ...(startUrl ? { startUrl } : {}),
    ...(mode ? { mode } : {}),
  };
}

/** Reads the conversation and asks its model for a playbook draft. */
export async function draftPlaybook(conversationId: string, base?: SavedPlaybook): Promise<PlaybookDraft> {
  const conversation = await getConversation(conversationId);
  if (!conversation) throw new Error('Conversation not found.');
  const entries = toDisplay(await activeBranch(conversationId));
  const transcript = playbookTranscript(entries);
  if (!transcript.trim()) throw new Error('This conversation has no messages to summarise.');
  const pair = await livePair(conversationId);
  if (!pair) throw new Error('Choose a model before saving a playbook.');
  const model = await resolveModel(pair);
  const firstUser = entries.find(
    (e): e is Extract<DisplayEntry, { kind: 'user' }> => e.kind === 'user' && !!e.text.trim(),
  );
  const existing = base
    ? `\n\nExisting playbook to refine:\nName: ${base.name}\nDescription: ${base.description}\nInstructions:\n${base.text}`
    : '';
  const reply = await streamTurn({
    chat: model.chat,
    system: SYSTEM,
    messages: [
      {
        role: 'user',
        content: `Conversation title: ${conversation.title || 'Untitled'}\nDefault mode: ${conversation.mode}\n${existing}\n\nConversation:\n${transcript}\n\nWrite the playbook JSON now.`,
      },
    ],
    maxOutputTokens: 1_800,
    ...turnEffort(model),
    signal: AbortSignal.timeout(90_000),
  });
  if (reply.error || reply.finish === 'aborted') {
    throw new Error(reply.error?.message || 'The model did not return a playbook.');
  }
  const draft = parsePlaybookDraft(reply.text, {
    title: conversation.title || 'playbook',
    mode: conversation.mode,
    base,
    ...(firstUser?.text ? { firstUser: firstUser.text } : {}),
  });
  const problem = checkPlaybook(draft);
  if (problem === 'playbook.error.text') throw new Error('The model returned an empty playbook. Try again.');
  return draft;
}

/** A readable fallback for tests and callers that only need the shape. */
export type { Playbook, PlaybookDraft };
