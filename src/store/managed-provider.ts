// Browser policy can supply one gateway. The gateway handles authentication outside the extension.
import { z } from 'zod';
import type { ProviderConfig } from './settings';

const POLICY = 'ManagedProvider';
const schema = z.strictObject({
  baseUrl: z
    .string()
    .max(2048)
    .regex(/^https?:\/\/[^\s\p{C}\\?#]+$/u),
  models: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(256)
        .regex(/^[^\s\p{C}]+$/u),
    )
    .min(1)
    .max(100),
});

export function isManaged(id: string): boolean {
  return /^managed-[a-f0-9]{64}$/.test(id);
}

/** Bind saved choices to this address without putting the URL in exported shortcuts. */
export async function managedProvider(raw: unknown): Promise<ProviderConfig | null> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success || !URL.canParse(parsed.data.baseUrl)) return null;
  const url = new URL(parsed.data.baseUrl);
  if (url.username || url.password) return null;
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null;
  const baseUrl = url.href.replace(/\/+$/, '');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(baseUrl));
  const id = 'managed-' + Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  return {
    id,
    name: url.host,
    kind: 'openai-compatible',
    baseUrl,
    models: [...new Set(parsed.data.models)].map(name => ({ name })),
  };
}

/** Missing, unreadable and withdrawn policy all leave just the user's providers. */
export async function readManagedProvider(): Promise<ProviderConfig | null> {
  try {
    const data = await globalThis.chrome?.storage?.managed?.get(POLICY);
    return await managedProvider(data?.[POLICY]);
  } catch {
    return null;
  }
}

/** Listen before the first read. A slow read cannot restore a policy that has since been removed. */
export function watchManagedProvider(show: (provider: ProviderConfig | null) => void): () => void {
  const changes = globalThis.chrome?.storage?.managed?.onChanged;
  let revision = 0;
  const refresh = async () => {
    const current = ++revision;
    const provider = await readManagedProvider();
    if (current === revision) show(provider);
  };
  changes?.addListener(refresh);
  void refresh();
  return () => {
    revision++;
    changes?.removeListener(refresh);
  };
}

/** Keep personal providers first. Only browser policy can supply an entry with a managed ID. */
export function withManagedProvider(local: ProviderConfig[], managed: ProviderConfig | null): ProviderConfig[] {
  const providers = local.filter(p => !isManaged(p.id));
  if (managed) providers.push(managed);
  return providers;
}
