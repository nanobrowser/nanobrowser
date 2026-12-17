// Concurrent calls per local server: many local servers handle one request at a time, so the gateway queues requests
// to the same server rather than sending them together and timing out.
const slots = new Map<string, { active: number; queue: Array<() => void> }>();

/** Runs `fn` when one of `max` slots for `key` is free. */
function abortError(): Error {
  return Object.assign(new Error('aborted while waiting for the server'), { name: 'AbortError' });
}

export async function withSlot<T>(key: string, max: number, fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) throw abortError();
  let slot = slots.get(key);
  if (!slot) slots.set(key, (slot = { active: 0, queue: [] }));
  const s = slot;
  const limit = Number.isFinite(max) ? Math.max(1, Math.floor(max)) : 1;
  if (s.active >= limit) {
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const i = s.queue.indexOf(go);
        if (i >= 0) s.queue.splice(i, 1);
        reject(abortError());
      };
      const go = () => {
        signal?.removeEventListener('abort', onAbort);
        s.active++;
        resolve();
      };
      s.queue.push(go);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  } else s.active++;
  try {
    return await fn();
  } finally {
    s.active--;
    s.queue.shift()?.();
  }
}
