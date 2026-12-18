// Jev fast mode: TypeSafe's System One API answers a typed yes/no question about some state with the probability of
// yes. The agent asks whether enough evidence is already on the page before it spends another model turn on tool calls.
export const JEV_URL = 'https://api.typesafe.ai/v1/systemone';
export const JEV_MODEL = 'jev-latest';
export const JEV_DEFAULT_THRESHOLD = 0.85;
const TIMEOUT_MS = 4_000;
const STATE_MAX = 6_000;

export interface JevNoulRequest {
  apiKey: string;
  state: string;
  instructions: string;
  baseUrl?: string;
  model?: string;
  signal?: AbortSignal;
}

/** Asks one noul (yes/no) question. Returns the probability of yes, or null when the API cannot be read. */
export async function askJevNoul(options: JevNoulRequest): Promise<number | null> {
  const signals = [AbortSignal.timeout(TIMEOUT_MS)];
  if (options.signal) signals.push(options.signal);
  try {
    const response = await fetch(options.baseUrl ?? JEV_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: options.model ?? JEV_MODEL,
        state: options.state.slice(0, STATE_MAX),
        questions: { done: { type: 'noul', instructions: options.instructions } },
      }),
      signal: AbortSignal.any(signals),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { answers?: { done?: { type?: string; noul?: unknown } } };
    const answer = body.answers?.done;
    if (!answer || answer.type !== 'noul' || typeof answer.noul !== 'number') return null;
    if (!Number.isFinite(answer.noul)) return null;
    return Math.min(1, Math.max(0, answer.noul));
  } catch {
    return null;
  }
}

const QUESTION =
  'The task is complete. The evidence below already contains what the user asked for, and no further browser actions are needed.';

/**
 * True when Jev is at least `threshold` confident that the task is done. Any error, timeout or missing key returns
 * false, so the run falls back to the main model.
 */
export async function jevShouldFinish(
  apiKey: string,
  state: string,
  threshold = JEV_DEFAULT_THRESHOLD,
  signal?: AbortSignal,
): Promise<boolean> {
  if (!apiKey.trim() || !state.trim()) return false;
  const probability = await askJevNoul({ apiKey: apiKey.trim(), state, instructions: QUESTION, signal });
  return probability !== null && probability >= threshold;
}
