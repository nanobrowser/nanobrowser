// Provider factories, ported from the current Nanobrowser's src/background/llm/providers.ts and reduced to the
// providers of the first release. The loop runs tools itself, so a model handle is only a model, its call settings and
// its provider options.
import { createAmazonBedrock } from '@ai-sdk/amazon-bedrock';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogle } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';

export type ProviderKind =
  | 'anthropic'
  | 'openai'
  | 'gemini'
  | 'openai-compatible'
  | 'ollama'
  | 'lmstudio'
  | 'openrouter'
  | 'bedrock'
  | 'groq'
  | 'mistral'
  | 'deepgram'
  | 'assemblyai'
  | 'elevenlabs';

/** Whether a provider kind can be used for chat models. */
export function kindSupportsChat(kind: ProviderKind): boolean {
  return kind !== 'deepgram' && kind !== 'assemblyai' && kind !== 'elevenlabs';
}

/** Kinds that can turn speech into text: the fixed cloud speech endpoints and OpenAI-compatible servers. */
export function kindSupportsTranscription(kind: ProviderKind): boolean {
  return (
    kind === 'openai' ||
    kind === 'gemini' ||
    kind === 'openai-compatible' ||
    kind === 'groq' ||
    kind === 'mistral' ||
    kind === 'deepgram' ||
    kind === 'assemblyai' ||
    kind === 'elevenlabs'
  );
}

/** Everything needed to call one model. The key is passed in; src/llm never reads storage. */
export interface ModelSpec {
  kind: ProviderKind;
  modelName: string;
  apiKey?: string;
  baseUrl?: string;
  maxOutputTokens?: number;
  /** For a local server: at most this many requests at once to it. */
  maxConcurrent?: number;
  /** Extra HTTP headers sent with every request to this provider. */
  headers?: Record<string, string>;
}

export type ProviderOptions = Record<string, Record<string, unknown>>;

export interface ChatModel {
  spec: ModelSpec;
  model: LanguageModel;
  providerOptions?: ProviderOptions;
  /** The cost of the latest response, when the provider reports one the SDK does not pass on (OpenRouter). */
  takeCost?: () => Promise<number | undefined>;
}

export interface CreateModelOptions {
  /** Custom fetch, used by tests to inspect requests. */
  fetch?: typeof fetch;
}

export const DEFAULT_BASE_URLS: Partial<Record<ProviderKind, string>> = {
  ollama: 'http://localhost:11434/v1',
  lmstudio: 'http://localhost:1234/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  groq: 'https://api.groq.com/openai/v1',
  mistral: 'https://api.mistral.ai/v1',
};

/**
 * The kinds that speak chat completions at a base URL. Their servers may refuse `reasoning_effort`, which the run's
 * fallback handles, and Test models probes them for reasoning.
 */
export const CHAT_COMPLETIONS_KINDS: readonly ProviderKind[] = [
  'openai-compatible',
  'ollama',
  'lmstudio',
  'openrouter',
  'groq',
  'mistral',
];

/**
 * An AWS region name, such as us-east-1 or ap-southeast-2: the only text a Bedrock host name is built from. Only the
 * regions under amazonaws.com: China's and the isolated and sovereign clouds' have other domains.
 */
const AWS_REGION = /^(?!cn-|us-iso|eu-isoe-)[a-z]{2}(-[a-z]+)+-\d+$/;

/** The Bedrock endpoint of a region: `bedrock` lists the models, `bedrock-runtime` runs them. */
export function bedrockEndpoint(service: 'bedrock' | 'bedrock-runtime', region: string): string {
  return `https://${service}.${region}.amazonaws.com`;
}

/**
 * AWS region for Bedrock: a bare region, or a Bedrock URL that contains one. Undefined when the text names no region,
 * so the key is never sent to a host other than AWS's.
 */
export function bedrockRegion(baseUrl?: string): string | undefined {
  const text = baseUrl?.trim().toLowerCase() || 'us-east-1';
  const fromHost = /^(?:https?:\/\/)?bedrock(?:-runtime)?\.([a-z0-9-]+)\.amazonaws\.com\/?$/.exec(text)?.[1];
  const region = fromHost ?? text;
  return AWS_REGION.test(region) ? region : undefined;
}

/**
 * A Bedrock API key is used as a bearer token. An access key ID and secret, and an optional
 * session token, are written in one field separated by colons.
 */
export function parseBedrockKey(apiKey?: string): {
  apiKey?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  sessionToken?: string;
} {
  const raw = apiKey?.trim() ?? '';
  if (!raw) return {};
  const first = raw.indexOf(':');
  if (first === -1) return { apiKey: raw };
  const accessKeyId = raw.slice(0, first).trim();
  const rest = raw.slice(first + 1);
  const second = rest.indexOf(':');
  if (second === -1) return { accessKeyId, secretAccessKey: rest.trim() };
  const sessionToken = rest.slice(second + 1).trim();
  return { accessKeyId, secretAccessKey: rest.slice(0, second).trim(), ...(sessionToken ? { sessionToken } : {}) };
}

/**
 * A fetch that hides the entered key in a refused response. AWS's error text can quote the request it expected, with the
 * session token in it, and that text is shown to the user and kept in the conversation. Each part of the key, as it is
 * and URL-encoded, becomes `[redacted]`; a part shorter than 8 characters is left, so ordinary words are not replaced.
 * A response that is OK is passed through unread.
 */
export function redactingFetch(apiKey: string | undefined, base?: typeof fetch): typeof fetch {
  const creds = parseBedrockKey(apiKey);
  const parts = [creds.apiKey, creds.accessKeyId, creds.secretAccessKey, creds.sessionToken]
    .filter((part): part is string => !!part && part.length >= 8)
    // As entered, URL-encoded, and escaped inside a JSON string (`/` may be written `\/`).
    .flatMap(part => [part, encodeURIComponent(part), JSON.stringify(part).slice(1, -1).replaceAll('/', '\\/')]);
  // The longest first, so a part inside another is not replaced in it first.
  const unique = [...new Set(parts)].sort((a, b) => b.length - a.length);
  // The global fetch is looked up at each call, as the SDK does when it is given none.
  const send: typeof fetch = base ?? ((input, init) => globalThis.fetch(input, init));
  if (unique.length === 0) return send;
  return async (input, init) => {
    const response = await send(input, init);
    if (response.ok) return response;
    let body = await response.text();
    for (const part of unique) body = body.split(part).join('[redacted]');
    // The body is now plain text of another length.
    const headers = new Headers(response.headers);
    headers.delete('content-length');
    headers.delete('content-encoding');
    return new Response(body, { status: response.status, statusText: response.statusText, headers });
  };
}

/**
 * Why a Bedrock card cannot be used as it stands, or undefined when it can. A key with a part missing is refused: the
 * AWS SDK would fill the gap from the environment's AWS credentials.
 */
export function bedrockProblem(baseUrl?: string, apiKey?: string): string | undefined {
  if (!bedrockRegion(baseUrl)) return 'The Bedrock region must be an AWS region, such as us-east-1.';
  const creds = parseBedrockKey(apiKey);
  if (creds.apiKey || (creds.accessKeyId && creds.secretAccessKey)) return undefined;
  return 'Bedrock needs an API key, or an access key ID and secret separated by a colon.';
}

/**
 * The OpenAI-compatible endpoint of an Ollama or LM Studio server: `/v1` is added unless the address ends with it,
 * so the user can type the server's address (ported).
 */
export function openAICompatibleBaseUrl(kind: ProviderKind, baseUrl?: string): string | undefined {
  const fallback = DEFAULT_BASE_URLS[kind];
  // OpenRouter's address is fixed: the card has no field for it.
  if (kind === 'openrouter' || kind === 'groq' || kind === 'mistral') return fallback;
  const url = (baseUrl?.trim() || fallback)?.replace(/\/+$/, '');
  if (!url) return undefined;
  if (kind === 'ollama' || kind === 'lmstudio') return url.endsWith('/v1') ? url : `${url}/v1`;
  return url;
}

/**
 * A stable opaque key for OpenAI prompt caching, the same for every request to one model at one endpoint. OpenAI uses
 * a cache key to route matching prompt prefixes to the same cached copy.
 */
export function promptCacheKey(spec: Pick<ModelSpec, 'kind' | 'modelName' | 'baseUrl'>): string {
  const text = `${spec.kind}|${spec.modelName}|${spec.baseUrl ?? ''}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `nb-${hash.toString(16).padStart(8, '0')}`;
}

/** Anthropic's own API root, used when an Anthropic card has no address. */
export const ANTHROPIC_API = 'https://api.anthropic.com/v1';

/**
 * The API root of an Anthropic card with an address of its own, such as a proxy or another service that speaks
 * Anthropic's Messages API; undefined when it has none, for Anthropic's own. `/v1` is added unless the address ends
 * with it, so both forms such services give work: `https://host/anthropic`, as Anthropic's SDKs take it, and
 * `https://host/anthropic/v1`.
 */
export function anthropicBaseUrl(baseUrl?: string): string | undefined {
  const url = baseUrl?.trim().replace(/\/+$/, '');
  if (!url) return undefined;
  return url.endsWith('/v1') ? url : `${url}/v1`;
}

export function createModel(spec: ModelSpec, options: CreateModelOptions = {}): ChatModel {
  const { kind, modelName, apiKey } = spec;
  const fetch = options.fetch;
  switch (kind) {
    case 'anthropic': {
      const baseURL = anthropicBaseUrl(spec.baseUrl);
      const anthropic = createAnthropic({
        apiKey,
        ...(baseURL ? { baseURL } : {}),
        // The service worker sends an Origin header, so Anthropic requires this opt-in for browser access.
        headers: { 'anthropic-dangerous-direct-browser-access': 'true' },
        fetch,
      });
      // The prompt cache, switched on for the whole request: the API places the breakpoint itself.
      return {
        spec,
        model: anthropic(modelName),
        providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
      };
    }
    case 'gemini': {
      const google = createGoogle({ apiKey, ...(spec.baseUrl ? { baseURL: spec.baseUrl } : {}), fetch });
      return { spec, model: google(modelName) };
    }
    case 'openai': {
      // The Responses API: GPT-6 models refuse function tools with reasoning on chat completions. Nothing is stored
      // at OpenAI; each turn sends the whole history, and tool calls go back without item ids. The SDK detects the
      // reasoning models itself.
      const openai = createOpenAI({ apiKey, ...(spec.baseUrl ? { baseURL: spec.baseUrl } : {}), fetch });
      return {
        spec,
        model: openai.responses(modelName),
        // The prompt cache is on by default at OpenAI; a stable key keeps a conversation's prefix on the same cache.
        providerOptions: { openai: { strictJsonSchema: false, store: false, promptCacheKey: promptCacheKey(spec) } },
      };
    }
    case 'bedrock': {
      const problem = bedrockProblem(spec.baseUrl, apiKey);
      if (problem) {
        // Refused at the first request rather than here, so the user sees it as a failed test or turn. The placeholder
        // key and the endpoint keep the SDK from reading AWS settings from the environment.
        const refused = createAmazonBedrock({
          region: 'us-east-1',
          baseURL: bedrockEndpoint('bedrock-runtime', 'us-east-1'),
          apiKey: 'none',
          fetch: () => Promise.reject(new Error(problem)),
        });
        return { spec, model: refused(modelName) };
      }
      const region = bedrockRegion(spec.baseUrl)!;
      const creds = parseBedrockKey(apiKey);
      // The endpoint and the auth are both given, so the SDK reads neither from the environment (AWS_ENDPOINT_URL,
      // AWS_BEARER_TOKEN_BEDROCK): an empty apiKey means SigV4 with the access key entered.
      const bedrock = createAmazonBedrock({
        region,
        baseURL: bedrockEndpoint('bedrock-runtime', region),
        ...creds,
        apiKey: creds.apiKey ?? '',
        fetch: redactingFetch(apiKey, fetch),
      });
      return { spec, model: bedrock(modelName) };
    }
    default: {
      // Ollama, LM Studio, OpenRouter and any other OpenAI-compatible server: chat completions at the base URL.
      const base = fetch ?? globalThis.fetch;
      const accounting = kind === 'openrouter' ? usageAccounting(base) : null;
      // A local server may take no key, and the SDK sends whatever placeholder it is given as a bearer token: a request
      // must not carry an invented one, so the header is dropped instead. OpenRouter always needs a key, and says so
      // before the first request rather than answering for it with a made-up token.
      const request: typeof fetch = !apiKey
        ? kind === 'openrouter'
          ? () => Promise.reject(new Error('OpenRouter needs an API key. Add one in Settings → Providers.'))
          : (input, init) => {
              const headers = new Headers(init?.headers);
              headers.delete('authorization');
              return base(input, { ...init, headers });
            }
        : (accounting?.fetch ?? base);
      const headers = {
        ...(kind === 'openrouter' ? { 'HTTP-Referer': 'https://nanobrowser.ai', 'X-Title': 'Nanobrowser' } : {}),
        ...(spec.headers ?? {}),
      };
      const openai = createOpenAI({
        // The SDK refuses an empty key; the placeholder never leaves the machine (see `request`).
        apiKey: apiKey || 'none',
        baseURL: openAICompatibleBaseUrl(kind, spec.baseUrl),
        ...(Object.keys(headers).length ? { headers } : {}),
        // OpenRouter reports a request's cost in its usage when asked.
        fetch: request,
      });
      return {
        spec,
        model: openai.chat(modelName),
        providerOptions: { openai: { strictJsonSchema: false } },
        ...(accounting ? { takeCost: accounting.takeCost } : {}),
      };
    }
  }
}

/**
 * OpenRouter's usage accounting: each request asks for it, and the cost in the final usage chunk is read from a copy of
 * the stream, because the SDK's schema does not keep it.
 */
export function usageAccounting(base: typeof fetch): {
  fetch: typeof fetch;
  takeCost: () => Promise<number | undefined>;
} {
  let latest: Promise<number | undefined> = Promise.resolve(undefined);
  const wrapped: typeof fetch = async (input, init) => {
    if (typeof init?.body === 'string') {
      try {
        const body = JSON.parse(init.body) as Record<string, unknown>;
        init = { ...init, body: JSON.stringify({ ...body, usage: { include: true } }) };
      } catch {
        // Not JSON: sent as it is.
      }
    }
    const response = await base(input, init);
    if (!response.body) return response;
    const [forSdk, forCost] = response.body.tee();
    latest = (async () => {
      const reader = forCost.getReader();
      const decoder = new TextDecoder();
      let text = '';
      let cost: number | undefined;
      for (;;) {
        const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
        if (done) break;
        text += decoder.decode(value, { stream: true });
        const lines = text.split('\n');
        text = lines.pop() ?? '';
        for (const line of lines) {
          const found = /"usage"\s*:\s*\{[^}]*"cost"\s*:\s*([0-9.eE+-]+)/.exec(line)?.[1];
          if (found !== undefined && Number.isFinite(Number(found))) cost = Number(found);
        }
      }
      return cost;
    })();
    return new Response(forSdk, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };
  return {
    fetch: wrapped,
    takeCost: async () => {
      const cost = await latest;
      latest = Promise.resolve(undefined);
      return cost;
    },
  };
}
