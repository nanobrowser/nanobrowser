// Settings, provider configurations and API keys in chrome.storage.local. Keys sit under a key of their own: they
// are never exported and never logged. The worker mirrors them to chrome.storage.sync while settings sync is on.
import { kindSupportsChat, kindSupportsTranscription } from '../llm/providers';
import type { ProviderKind } from '../llm/providers';
import { resolveProfile } from '../llm/profiles';
import type { LearntFacts } from '../llm/profiles';
import { MAX_CONTEXT_WINDOW, MIN_CONTEXT_WINDOW } from '../llm/catalogue';
import type { ReasoningEffort, ReasoningSupport } from '../llm/catalogue';
import { createStorage } from './storage';
import type { LivePair, ModelRef, PermissionMode } from './types';
import type { ProxyEnv } from '../llm/proxy';

export type UiLanguage = 'auto' | 'en' | 'zh_CN' | 'zh_TW';
export type Theme = 'system' | 'light' | 'dark';

export interface Settings {
  defaultMode: PermissionMode;
  defaultModel: ModelRef | null;
  /** The effort for new conversations on a model that reasons; the latest choice in a picker. */
  reasoning: ReasoningEffort;
  turnCap: number;
  /** Custom instructions; at most CUSTOM_INSTRUCTIONS_MAX characters reach the prompt. */
  customInstructions: string;
  theme: Theme;
  uiLanguage: UiLanguage;
  /** 'auto': answer in the language of the user's message. */
  responseLanguage: string;
  /** The voice model for voice input, from an OpenAI, Gemini, or OpenAI-compatible provider; null until one is chosen. */
  voiceModel: ModelRef | null;
  /** The language spoken for voice input, as a BCP 47 tag; 'auto' lets the voice model detect it. */
  dictationLanguage: string;
  /** The first-use notice for Auto mode was shown. */
  autoNoticeShown: boolean;
  /** What to do with the tabs the agent opened when a conversation ends. */
  agentTabsOnEnd: 'ask' | 'close' | 'keep';
  onboarded: boolean;
  /** The anonymous daily ping that counts active users. */
  analyticsPing: boolean;
  /** The daily usage counts. */
  analyticsStats: boolean;
  /** A glowing border on the pages a working run acts on. */
  pageBorder: boolean;
  /** Copy settings, providers, API keys and site rules through Chrome Sync. */
  syncSettings: boolean;
  /** Compact observations and tool output, and save the trimmed text for read_tool_output. */
  tokenSaver: boolean;
  /** A cheap configured model for the finish check; null when none is chosen. */
  decisionModel: ModelRef | null;
  /** Pause the run when the user uses the page while the agent works. */
  pauseOnInput: boolean;
  /** Single-tab mode: the agent may not open, close or switch tabs. */
  singleTab: boolean;
  /** Dry run: the agent previews page actions and changes nothing. */
  dryRun: boolean;
  /** Guide-only mode: the agent shows and highlights steps for the user and does not act on pages. */
  guideMode: boolean;
  /** Jev fast mode: ask TypeSafe Jev before a turn whether the task is already finished. Needs a Jev key. */
  jevEnabled: boolean;
  /** How sure Jev must be before the run offers only `done`. */
  jevThreshold: number;
}

export const DEFAULT_SETTINGS: Settings = {
  defaultMode: 'ask',
  defaultModel: null,
  reasoning: 'medium',
  turnCap: 100,
  customInstructions: '',
  theme: 'system',
  uiLanguage: 'auto',
  responseLanguage: 'auto',
  voiceModel: null,
  dictationLanguage: 'auto',
  autoNoticeShown: false,
  agentTabsOnEnd: 'ask',
  onboarded: false,
  analyticsPing: true,
  analyticsStats: true,
  pageBorder: true,
  syncSettings: true,
  tokenSaver: false,
  decisionModel: null,
  pauseOnInput: false,
  singleTab: false,
  dryRun: false,
  guideMode: false,
  jevEnabled: false,
  jevThreshold: 0.85,
};

/** Stored settings over the defaults, so a field added later has its default. */
export function mergeSettings(stored: unknown): Settings {
  return { ...DEFAULT_SETTINGS, ...(stored && typeof stored === 'object' ? (stored as Partial<Settings>) : {}) };
}

export const settingsStorage = createStorage<Settings>('nb.settings', DEFAULT_SETTINGS, {
  liveUpdate: true,
  merge: mergeSettings,
});

export const SYNC_STATUS_KEY = 'nb.syncStatus';

export type SyncState = 'pending' | 'synced' | 'off' | 'too-large' | 'rate-limited' | 'error';

/** What the worker last did with the Chrome Sync copy, for Settings to show. */
export interface SyncStatus {
  state: SyncState;
  /** When the last successful sync wrote its copy. */
  at?: number;
}

export const syncStatusStorage = createStorage<SyncStatus>(SYNC_STATUS_KEY, { state: 'pending' }, { liveUpdate: true });

export type { ProviderKind };

/** Overrides of a model's profile; Settings sets the window of the default model, and the checks set the others. */
export interface ProfileOverrides {
  contextWindow?: number;
  maxOutput?: number;
  vision?: boolean;
}

export interface ModelEntry {
  name: string;
  overrides?: ProfileOverrides;
  /** Detected from a local server: the window when it is the one the server loaded, else only a lower bound. */
  detectedContext?: number;
  /** Whether `detectedContext` is the window the server has loaded. */
  detectedLoaded?: boolean;
  /** Test models found no tool calling; the model cannot be chosen for the agent. */
  noToolCalling?: boolean;
  /** What the model's API said at the last test; replaced whole at each test. */
  fromApi?: LearntFacts;
  /** What a probe or a run's fallback found; a field changes only with a new answer. */
  tested?: LearntFacts;
  /** An older version's probe value, read once as `tested` and not written again. */
  reasoningSupport?: ReasoningSupport;
}

/**
 * The two records of what was learnt about a model, with an older version's `reasoningSupport` read as `tested`:
 * `none` as "reasons: no", `optional` as "reasons", since that probe never proved None.
 */
export function learnt(model: ModelEntry): { fromApi?: LearntFacts; tested?: LearntFacts } {
  const legacy =
    model.reasoningSupport && model.tested?.reasons === undefined
      ? { reasons: model.reasoningSupport !== 'none', at: '' }
      : undefined;
  const tested = legacy ? { ...legacy, ...model.tested } : model.tested;
  return { ...(model.fromApi ? { fromApi: model.fromApi } : {}), ...(tested ? { tested } : {}) };
}

/** What a provider is added for: chat models, transcription, or both. Undefined means both where the kind allows. */
export type ProviderUse = 'chat' | 'transcribe' | 'both';

export interface ProviderConfig {
  id: string;
  kind: ProviderKind;
  name: string;
  baseUrl?: string;
  models: ModelEntry[];
  /** What the user chose when adding it; undefined for providers saved before this choice existed. */
  use?: ProviderUse;
  /** Proxy variables for this provider's calls: HTTP_PROXY, HTTPS_PROXY, ALL_PROXY and NO_PROXY. */
  proxy?: ProxyEnv;
  /** Extra HTTP headers sent with every call to this provider, for gateways that need them. */
  headers?: Record<string, string>;
}

/** The uses a provider has: chosen, limited to what its kind supports. */
export function providerUses(provider: Pick<ProviderConfig, 'kind' | 'use'>): ProviderUse {
  const supportsChat = kindSupportsChat(provider.kind);
  const supportsTranscribe = kindSupportsTranscription(provider.kind);
  let chat = supportsChat && provider.use !== 'transcribe';
  let transcribe = supportsTranscribe && provider.use !== 'chat';
  // A choice the kind cannot do is ignored: the kind's own uses stand.
  if (!chat && !transcribe) {
    chat = supportsChat;
    transcribe = supportsTranscribe;
  }
  if (chat && transcribe) return 'both';
  return chat ? 'chat' : 'transcribe';
}

export const providersStorage = createStorage<ProviderConfig[]>('nb.providers', [], { liveUpdate: true });

/** API keys by provider id. Never exported, never logged, never sent anywhere but to their provider. */
export const keysStorage = createStorage<Record<string, string>>('nb.keys', {}, { liveUpdate: true });

export const LOCAL_KINDS: ReadonlySet<ProviderKind> = new Set(['ollama', 'lmstudio']);

/**
 * A provider with a new base URL. What was learnt about its models describes the old server, so the detected window,
 * the tool-calling mark and the reasoning probe's value are cleared.
 */
export function withBaseUrl(provider: ProviderConfig, baseUrl: string): ProviderConfig {
  if ((provider.baseUrl ?? '') === baseUrl) return provider;
  return {
    ...provider,
    baseUrl,
    ...(provider.proxy ? { proxy: provider.proxy } : {}),
    models: provider.models.map(({ name, overrides }) => ({ name, ...(overrides ? { overrides } : {}) })),
  };
}

/**
 * Keeps facts a run learnt about a model in its `tested` record, unless the provider's base URL changed since, since
 * they describe the server the run talked to. A window the provider stated below the number the user set replaces that
 * number, in the same write: the provider's own word wins.
 */
export async function learnFacts(
  providerId: string,
  baseUrl: string | undefined,
  modelName: string,
  facts: Omit<LearntFacts, 'at'>,
): Promise<void> {
  await providersStorage.set(list =>
    list.map(p =>
      p.id !== providerId || (p.baseUrl ?? '') !== (baseUrl ?? '')
        ? p
        : {
            ...p,
            models: p.models.map(m => {
              if (m.name !== modelName) return m;
              const learnt = { ...m, tested: { ...m.tested, ...facts, at: new Date().toISOString() } };
              const set = m.overrides?.contextWindow;
              if (!facts.contextWindow || !set || facts.contextWindow >= set) return learnt;
              const overrides: ProfileOverrides = { ...m.overrides };
              delete overrides.contextWindow;
              if (Object.keys(overrides).length) return { ...learnt, overrides };
              delete (learnt as ModelEntry).overrides;
              return learnt;
            }),
          },
    ),
  );
}

/** A live conversation's pair in `chrome.storage.session`; only the worker writes it. */
export const liveKey = (conversationId: string) => `nb.live.${conversationId}`;

export async function getLive(conversationId: string): Promise<LivePair | undefined> {
  const key = liveKey(conversationId);
  return (await chrome.storage.session.get(key))[key] as LivePair | undefined;
}

export async function setLive(conversationId: string, pair: LivePair): Promise<void> {
  await chrome.storage.session.set({ [liveKey(conversationId)]: pair });
}

export async function removeLive(conversationId: string): Promise<void> {
  await chrome.storage.session.remove(liveKey(conversationId));
}

export function findProvider(providers: ProviderConfig[], id: string): ProviderConfig | null {
  return providers.find(p => p.id === id) ?? null;
}

export function findModel(
  providers: ProviderConfig[],
  ref: ModelRef | null | undefined,
): { provider: ProviderConfig; model: ModelEntry } | null {
  if (!ref) return null;
  const provider = providers.find(p => p.id === ref.providerId);
  const model = provider?.models.find(m => m.name === ref.model);
  return provider && model ? { provider, model } : null;
}

/**
 * The model a conversation uses: the first of `wanted` that is configured and passed the tool test, else the first
 * such model. Null only when there is none. The panel's picker follows the same rule.
 */
export function usableModel(
  providers: ProviderConfig[],
  ...wanted: Array<ModelRef | null | undefined>
): ModelRef | null {
  for (const ref of wanted) {
    const found = findModel(providers, ref);
    if (found && !found.model.noToolCalling) return { providerId: found.provider.id, model: found.model.name };
  }
  for (const p of providers) {
    const m = p.models.find(x => !x.noToolCalling);
    if (m) return { providerId: p.id, model: m.name };
  }
  return null;
}

/** Whether a configured model reasons: what Test models learnt, else the catalogue. */
export function capabilityOf(
  providers: ProviderConfig[],
  ref: ModelRef | null | undefined,
): ReasoningSupport | undefined {
  const found = findModel(providers, ref);
  if (!found) return undefined;
  return resolveProfile({
    kind: found.provider.kind,
    modelName: found.model.name,
    baseUrl: found.provider.baseUrl,
    ...learnt(found.model),
  }).reasoning;
}

/**
 * The window a configured model runs at when the user sets none, which Settings shows as "Auto (N)": the profile
 * resolved without the user's window, from what was learnt, the model's API, the catalogue and the local server.
 */
export function autoWindow(providers: ProviderConfig[], ref: ModelRef | null | undefined): number | undefined {
  const found = findModel(providers, ref);
  if (!found) return undefined;
  const overrides: ProfileOverrides = { ...found.model.overrides };
  delete overrides.contextWindow;
  return resolveProfile({
    kind: found.provider.kind,
    modelName: found.model.name,
    baseUrl: found.provider.baseUrl,
    overrides,
    detectedContext: found.model.detectedContext,
    detectedLoaded: found.model.detectedLoaded,
    ...learnt(found.model),
  }).contextWindow;
}

/**
 * A window typed in Settings: null for an empty field (Auto), the number for a whole number of tokens in range, plain
 * or with a separator between groups of three digits (`200,000`, `200.000`, `200 000`), undefined for anything else,
 * which is not stored: a decimal such as `128000.5` is not read as digits.
 */
export function windowFromText(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (!/^(\d+|\d{1,3}([,.\s'_\u00a0\u202f]\d{3})+)$/.test(trimmed)) return undefined;
  const n = Number(trimmed.replace(/\D/g, ''));
  return n >= MIN_CONTEXT_WINDOW && n <= MAX_CONTEXT_WINDOW ? n : undefined;
}

/** Stores the user's window on a model's entry, or removes it (null) so the model runs at Auto. */
export async function setContextWindow(ref: ModelRef, contextWindow: number | null): Promise<void> {
  await providersStorage.set(list =>
    list.map(p =>
      p.id !== ref.providerId
        ? p
        : {
            ...p,
            models: p.models.map(m => {
              if (m.name !== ref.model) return m;
              const overrides: ProfileOverrides = { ...m.overrides };
              if (contextWindow === null) delete overrides.contextWindow;
              else overrides.contextWindow = contextWindow;
              const next: ModelEntry = { ...m, overrides };
              if (!Object.keys(overrides).length) delete next.overrides;
              return next;
            }),
          },
    ),
  );
}

/** A site's rule: one map, keyed with `siteOf`, one rule per site. */
export type SiteRule = 'allow' | 'ask' | 'block';

export interface SiteRuleEntry {
  rule: SiteRule;
  setAt: string;
}

export const siteRulesStorage = createStorage<Record<string, SiteRuleEntry>>('nb.siteRules', {}, { liveUpdate: true });

/**
 * The policy for a classified write: a site's rule decides, otherwise the mode. A pure function of two values.
 */
export function decideWrite(mode: PermissionMode, rule: 'allow' | 'ask' | undefined): 'run' | 'ask' {
  if (rule) return rule === 'allow' ? 'run' : 'ask';
  return mode === 'auto' ? 'run' : 'ask';
}
