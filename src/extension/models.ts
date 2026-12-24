// Resolves a conversation's live model and effort to a callable model and its profile, from the stored providers and
// keys. The key leaves storage only to build the provider client.
import { createModel, detectContext, makePair, resolveProfile } from '@src/llm';
import { isManaged } from '@src/store/managed-provider';
import {
  availableProviders,
  capabilityOf,
  findModel,
  getLive,
  keysStorage,
  learnFacts,
  learnt,
  LOCAL_KINDS,
  providersStorage,
  settingsStorage,
  usableModel,
} from '@src/store/settings';
import type { LivePair } from '@src/store/types';
import type { ResolvedModel } from '@src/agent/run';

export class ModelUnavailable extends Error {}

/** The SDK adds a placeholder bearer token even without a key. Send no credentials and refuse redirects. */
const gatewayFetch: typeof fetch = (input, init) => {
  const request = new Request(input, { ...init, credentials: 'omit', redirect: 'error' });
  request.headers.delete('authorization');
  return fetch(request);
};

/**
 * The model and effort a run uses: the conversation's live pair, or one made from the settings when there is none. A
 * model no longer configured follows the picker's fallback rules, keeping the pair's effort. The session key is read
 * first, so a pair written after the call does not reach it.
 */
export async function livePair(conversationId: string | null): Promise<LivePair | null> {
  const [stored, settings, providers] = await Promise.all([
    conversationId ? getLive(conversationId) : undefined,
    settingsStorage.get(),
    availableProviders(),
  ]);
  const model = usableModel(providers, stored?.model, settings.defaultModel);
  if (!model) return null;
  if (stored) return { model, reasoning: stored.reasoning };
  return makePair(model, settings.reasoning, capabilityOf(providers, model));
}

export async function resolveModel(pair: LivePair | null): Promise<ResolvedModel> {
  if (!pair) throw new ModelUnavailable('No model is chosen. Add one in Settings → Providers.');
  const ref = pair.model;
  const providers = await availableProviders();
  const found = findModel(providers, ref);
  if (!found) throw new ModelUnavailable(`The model ${ref.model} is no longer configured. Choose another one.`);
  if (found.model.noToolCalling) {
    throw new ModelUnavailable(`${ref.model} did not pass the tool-calling test and cannot run the agent.`);
  }
  const managed = isManaged(found.provider.id);
  const apiKey = managed ? undefined : (await keysStorage.get())[found.provider.id];
  // Ollama and LM Studio are asked again at the start of each run: the window a server loads can change. A server that
  // answers and has not loaded the model clears the loaded mark, so an old loaded number never raises the window; a slow
  // or silent server keeps what was found before.
  let { detectedContext, detectedLoaded } = found.model;
  if (found.provider.kind === 'ollama' || found.provider.kind === 'lmstudio') {
    const spec = { kind: found.provider.kind, modelName: found.model.name, baseUrl: found.provider.baseUrl };
    const fresh = await Promise.race([
      detectContext(spec),
      new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), 2_000)),
    ]);
    const window = fresh?.window ?? detectedContext;
    if (fresh && (window !== detectedContext || fresh.loaded !== !!detectedLoaded)) {
      detectedContext = window;
      detectedLoaded = fresh.loaded;
      const detected = { detectedContext: window, detectedLoaded: fresh.loaded };
      // Stored only while the provider still has the address that was asked: a change of address clears what was learnt
      // about the old server.
      await providersStorage.set(list =>
        list.map(p =>
          p.id === found.provider.id && (p.baseUrl ?? '') === (found.provider.baseUrl ?? '')
            ? { ...p, models: p.models.map(m => (m.name === found.model.name ? { ...m, ...detected } : m)) }
            : p,
        ),
      );
    }
  }
  const profile = resolveProfile({
    kind: found.provider.kind,
    modelName: found.model.name,
    baseUrl: found.provider.baseUrl,
    overrides: found.model.overrides,
    detectedContext,
    detectedLoaded,
    ...learnt(found.model),
  });
  const chat = createModel(
    {
      kind: found.provider.kind,
      modelName: found.model.name,
      apiKey,
      baseUrl: found.provider.baseUrl,
      maxOutputTokens: profile.maxOutput,
      // Ollama and LM Studio take one request at a time by default; more wait in the extension, not on the server.
      ...(LOCAL_KINDS.has(found.provider.kind) ? { maxConcurrent: 1 } : {}),
    },
    managed ? { fetch: gatewayFetch } : undefined,
  );
  const learn = (facts: Parameters<NonNullable<ResolvedModel['learn']>>[0]) =>
    void learnFacts(found.provider.id, found.provider.baseUrl, found.model.name, facts);
  return { ref, chat, profile, reasoning: pair.reasoning, learn: managed ? undefined : learn };
}
