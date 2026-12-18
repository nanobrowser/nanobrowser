// Token savers: collapse noise in tool output, and keep the full text of a trimmed result so the agent can read more
// with `read_tool_output` instead of sending it all on every turn.
export const TOKEN_SAVER_CAP = 4_000;
export const READ_MAX = 12_000;
const KEEP_OUTPUTS = 30;

interface StoredOutput {
  id: string;
  tool: string;
  text: string;
}

const outputs = new Map<string, StoredOutput>();
let seq = 0;

/** Drops trailing spaces, repeated blank lines and repeated identical lines next to each other. */
export function compactLines(text: string): string {
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/[ \t]+$/g, '');
    if (line === '' && out[out.length - 1] === '') continue;
    if (line !== '' && out[out.length - 1] === line) continue;
    out.push(line);
  }
  return out.join('\n').trim();
}

export function saveOutput(tool: string, text: string): string {
  const id = `out-${++seq}`;
  outputs.set(id, { id, tool, text });
  while (outputs.size > KEEP_OUTPUTS) {
    const oldest = outputs.keys().next().value;
    if (oldest === undefined) break;
    outputs.delete(oldest);
  }
  return id;
}

/** A trimmed result and the note that says where the rest is. */
export function compactToolResult(tool: string, raw: string, cap = TOKEN_SAVER_CAP): string {
  const compact = compactLines(raw);
  if (compact.length <= cap) return compact;
  const id = saveOutput(tool, raw);
  return [
    compact.slice(0, cap).trimEnd(),
    `… trimmed to save tokens at ${cap} characters. The full output (${raw.length} characters) is saved as ${id}; call read_tool_output with id ${id} to read more.`,
  ].join('\n');
}

/** A slice of a saved output, starting at `offset`. */
export function readToolOutput(
  id: string,
  offset = 0,
  maxChars = TOKEN_SAVER_CAP,
): { text: string; total: number; done: boolean } | null {
  const saved = outputs.get(id);
  if (!saved) return null;
  const start = Math.max(0, Math.min(Math.floor(offset), saved.text.length));
  const size = Math.max(500, Math.min(Math.floor(maxChars), READ_MAX));
  const end = Math.min(saved.text.length, start + size);
  return { text: saved.text.slice(start, end), total: saved.text.length, done: end >= saved.text.length };
}

/** For tests: forget saved outputs. */
export function clearOutputs(): void {
  outputs.clear();
}
