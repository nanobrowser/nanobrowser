// Provider factories, ported from the current Nanobrowser's src/background/llm/providers.ts and reduced to the
// providers of the first release. The loop runs tools itself, so a model handle is only a model, its call settings and
// its provider options.
import { createAmazonBedrock } from '@ai-sdk/amazon-bedrock';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogle } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import { isLocalHost } from './catalogue';

export type ProviderKind =
  'anthropic' | 'openai' | 'gemini' | 'openai-compatible' | 'ollama' | 'lmstudio' | 'openrouter' | 'bedrock';

/** Everything needed to call one model. The key is passed in; src/llm never reads storage. */
export interface ModelSpec {
  kind: ProviderKind;
  modelName: string;
  apiKey?: string;
  baseUrl?: string;
  maxOutputTokens?: number;
  /** For a local server: at most this many requests at once to it. */
  maxConcurrent?: number;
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
};

/** The kinds that are a vendor's own API: they carry a key for that vendor and its address in `VENDOR_BASE_URLS`. */
export const VENDOR_KINDS: readonly ProviderKind[] = ['anthropic', 'openai', 'gemini'];

/** A vendor's own API address, version suffix included: the base a vendor card uses when none is set. */
const VENDOR_BASE_URLS: Partial<Record<ProviderKind, string>> = {
  anthropic: 'https://api.anthropic.com/v1',
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
};

/**
 * The API base of a vendor card: the address set, or the vendor's own. The SDKs append their paths (`/messages`,
 * `/responses`, `/models/…:generateContent`) to the base as it is, so an address that carries a path is used as typed.
 * A bare IP address or DNS name is taken as http on a local network (private, loopback, link-local, a single-label
 * host, .local or .localhost) and https elsewhere, and one with no path is completed with the API's version suffix, so
 * a user's own system is reached at the paths the vendor's API uses. Throws when the text is not an HTTP(S) address.
 */
export function vendorBaseUrl(kind: ProviderKind, baseUrl?: string): string {
  const text = baseUrl?.trim();
  const fallback = VENDOR_BASE_URLS[kind];
  if (!fallback) throw new Error(`${kind} has no vendor address`);
  if (!text) return fallback;
  // Do not quote the text back: an address a user pasted may carry a key in its userinfo or query.
  const invalid = () =>
    new Error(
      'The server address is not a valid address: use http:// or https://, with no credentials, query or fragment.',
    );
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  let url: URL;
  try {
    // Only an HTTP(S) API can be called from the worker. A scheme is taken as typed; a bare address chooses one below.
    if ((hasScheme && !/^https?:\/\//i.test(text)) || text.startsWith('//')) throw invalid();
    url = new URL(hasScheme ? text : `https://${text}`);
  } catch {
    throw invalid();
  }
  if (url.username || url.password || url.search || url.hash) throw invalid();
  // A private network speaks plain http; a bare address there is not https.
  if (!hasScheme && isLocalHost(url.hostname)) url.protocol = 'http:';
  const path = url.pathname.replace(/\/+$/, '');
  url.pathname = path || (kind === 'gemini' ? '/v1beta' : '/v1');
  return url.toString().replace(/\/$/, '');
}

/**
 * Whether a card is pointed at a system of the user's own: an address is set on it. The settings page's endpoint
 * choice and the API the card speaks (a self-hosted OpenAI card's chat completions, OpenAI's own Responses) both ask
 * this one predicate, so the two cannot disagree about which system a card is at.
 */
export function isSelfHosted(baseUrl?: string): boolean {
  return Boolean(baseUrl?.trim());
}

/**
 * The kinds that speak chat completions at a base URL. Their servers may refuse `reasoning_effort`, which the run's
 * fallback handles, and Test models probes them for reasoning.
 */
export const CHAT_COMPLETIONS_KINDS: readonly ProviderKind[] = [
  'openai-compatible',
  'ollama',
  'lmstudio',
  'openrouter',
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
 * The OpenAI-compatible endpoint of a card's address: Ollama and LM Studio always get `/v1` unless the address ends
 * with it; any other kind gets it only when the address carries no path, so a bare address reaches a server whose
 * chat lives under `/v1` even when its listing also answers at the root. An address with a path is as typed.
 */
export function openAICompatibleBaseUrl(kind: ProviderKind, baseUrl?: string): string | undefined {
  const fallback = DEFAULT_BASE_URLS[kind];
  // OpenRouter's address is fixed: the card has no field for it.
  if (kind === 'openrouter') return fallback;
  const url = (baseUrl?.trim() || fallback)?.replace(/\/+$/, '');
  if (!url) return undefined;
  if (kind === 'ollama' || kind === 'lmstudio') return url.endsWith('/v1') ? url : `${url}/v1`;
  // A bare address gets the API's version path, as the vendor cards and the local kinds do, so a server whose chat
  // lives under /v1 is reached even when its listing also answers at the root; an address with a path is as typed.
  try {
    const parsed = new URL(url);
    if (!parsed.pathname.replace(/\/+$/, '')) parsed.pathname = '/v1';
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return url;
  }
}

export function createModel(spec: ModelSpec, options: CreateModelOptions = {}): ChatModel {
  const { kind, modelName, apiKey } = spec;
  const fetch = options.fetch;
  switch (kind) {
    case 'anthropic': {
      const anthropic = createAnthropic({
        apiKey,
        baseURL: vendorBaseUrl('anthropic', spec.baseUrl),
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
      const google = createGoogle({ apiKey, baseURL: vendorBaseUrl('gemini', spec.baseUrl), fetch });
      return { spec, model: google(modelName) };
    }
    case 'openai': {
      // At OpenAI's own address, the Responses API: GPT-6 models refuse function tools with reasoning on chat
      // completions. A self-hosted address speaks chat completions, the form every OpenAI-compatible server
      // implements, so a card pointed at one does too. Nothing is stored at OpenAI; each turn sends the whole
      // history, and tool calls go back without item ids. The SDK detects the reasoning models itself.
      const openai = createOpenAI({ apiKey, baseURL: vendorBaseUrl('openai', spec.baseUrl), fetch });
      const selfHosted = isSelfHosted(spec.baseUrl);
      return {
        spec,
        model: selfHosted ? openai.chat(modelName) : openai.responses(modelName),
        providerOptions: selfHosted
          ? { openai: { strictJsonSchema: false } }
          : { openai: { strictJsonSchema: false, store: false } },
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
      const accounting = kind === 'openrouter' ? usageAccounting(fetch ?? globalThis.fetch) : null;
      const openai = createOpenAI({
        apiKey: apiKey || kind,
        baseURL: openAICompatibleBaseUrl(kind, spec.baseUrl),
        ...(kind === 'openrouter'
          ? { headers: { 'HTTP-Referer': 'https://nanobrowser.ai', 'X-Title': 'Nanobrowser' } }
          : {}),
        // OpenRouter reports a request's cost in its usage when asked.
        fetch: accounting?.fetch ?? fetch,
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
