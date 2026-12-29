// Fast decision model: a cheap chat model answers one yes/no question about whether the task is already done. Unlike
// Jev it needs no extra key: the user picks a configured model in Settings. Any error or unclear answer says no, so
// the run carries on as usual.
import type { ChatModel } from './providers';
import { streamTurn } from './stream';

const TIMEOUT_MS = 8_000;
const STATE_MAX = 6_000;

const SYSTEM =
  'You decide whether a browser agent has finished the user task. Answer only YES or NO. Say YES only when the evidence already shows the task is complete and no more actions are needed.';

/** True when the decision model answers YES for this task and its newest evidence. */
export async function decisionShouldFinish(chat: ChatModel, state: string, signal?: AbortSignal): Promise<boolean> {
  if (!state.trim()) return false;
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const reply = await streamTurn({
      chat,
      system: SYSTEM,
      messages: [
        {
          role: 'user',
          content: `User task and newest evidence:\n${state.slice(0, STATE_MAX)}\n\nIs the task complete? Answer YES or NO.`,
        },
      ],
      maxOutputTokens: 8,
      signal: combined,
    });
    if (reply.error || reply.finish === 'aborted') return false;
    return /^\s*yes\b/i.test(reply.text.trim());
  } catch {
    return false;
  }
}
