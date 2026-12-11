// Provider factories, ported from the current Nanobrowser's src/background/llm/providers.ts and reduced to the
// providers of the first release. The loop runs tools itself, so a model handle is only a model, its call settings and
// its provider options.
import { createAmazonBedrock } from '@ai-sdk/amazon-bedrock';
import { createAnthropic } from '@ai-sdk/anthropic';
import { AnthropicLanguageModel } from '@ai-sdk/anthropic/internal';
import { createGoogle } from '@ai-sdk/google';
import { GoogleLanguageModel } from '@ai-sdk/google/internal';
import { createOpenAI } from '@ai-sdk/openai';
import { APICallError } from 'ai';
import type { LanguageModel } from 'ai';

export type ProviderKind =
  'anthropic' | 'openai' | 'gemini' | 'vertex' | 'openai-compatible' | 'ollama' | 'lmstudio' | 'openrouter' | 'bedrock';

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
 * A fetch that hides secrets in a refused response. Provider error text can echo back the credentials or bearer token,
 * and that text is shown to the user and kept in the conversation. Each secret, as it is, URL-encoded, and escaped
 * inside JSON, becomes `[redacted]`; parts shorter than 8 characters are left so ordinary words are not replaced.
 * A response that is OK is passed through unread.
 */
export function redactSecretsFetch(getSecrets: () => Array<string | undefined>, base?: typeof fetch): typeof fetch {
  const send: typeof fetch = base ?? ((input, init) => globalThis.fetch(input, init));
  return async (input, init) => {
    const response = await send(input, init);
    if (response.ok) return response;
    const parts = getSecrets()
      .filter((part): part is string => !!part && part.length >= 8)
      // As entered, URL-encoded, and escaped inside a JSON string (`/` may be written `\/`).
      .flatMap(part => [part, encodeURIComponent(part), JSON.stringify(part).slice(1, -1).replaceAll('/', '\\/')]);
    // The longest first, so a part inside another is not replaced in it first.
    const unique = [...new Set(parts)].sort((a, b) => b.length - a.length);
    if (unique.length === 0) return response;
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
 * A fetch that hides the entered Bedrock key in a refused response.
 */
export function redactingFetch(apiKey: string | undefined, base?: typeof fetch): typeof fetch {
  const creds = parseBedrockKey(apiKey);
  return redactSecretsFetch(() => [creds.apiKey, creds.accessKeyId, creds.secretAccessKey, creds.sessionToken], base);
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

const DEFAULT_GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const GCP_LOCATION = /^(?:global|us|eu|[a-z]+-[a-z]+\d+)$/;
const GCP_PROJECT = /^[a-z0-9](?:[a-z0-9:.-]{0,62}[a-z0-9])?$/;

export type ParsedVertexKey =
  | {
      kind: 'service_account';
      projectId?: string;
      clientEmail: string;
      privateKey: string;
      privateKeyId?: string;
      tokenUri: string;
    }
  | {
      kind: 'authorized_user';
      projectId?: string;
      clientId: string;
      clientSecret: string;
      refreshToken: string;
      tokenUri: string;
    }
  | { kind: 'api_key'; apiKey: string }
  | { kind: 'invalid'; error: string };

function isAllowedGoogleTokenUri(uri: string): boolean {
  try {
    const u = new URL(uri);
    return (
      u.protocol === 'https:' &&
      (u.hostname === 'oauth2.googleapis.com' ||
        u.hostname === 'accounts.google.com' ||
        u.hostname.endsWith('.googleapis.com'))
    );
  } catch {
    return false;
  }
}

function isValidGcpProject(project: string): boolean {
  return GCP_PROJECT.test(project) && !project.includes('..');
}

/**
 * Parses Google Vertex AI credentials from the key field: a Google Cloud `service_account` JSON file, an `authorized_user`
 * ADC JSON file, or a Vertex AI Express API key.
 */
export function parseVertexKey(apiKey?: string): ParsedVertexKey {
  const raw = apiKey?.trim() ?? '';
  if (!raw) return { kind: 'invalid', error: 'Google Vertex AI needs a service account JSON file or an API key.' };
  if (!raw.startsWith('{')) return { kind: 'api_key', apiKey: raw };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { kind: 'invalid', error: 'The Vertex AI credentials must be valid JSON or an API key.' };
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    return { kind: 'invalid', error: 'The Vertex AI credentials JSON must be an object.' };
  }
  const obj = json as Record<string, unknown>;
  const type = typeof obj.type === 'string' ? obj.type.trim() : undefined;
  const tokenUri =
    typeof obj.token_uri === 'string' && obj.token_uri.trim() ? obj.token_uri.trim() : DEFAULT_GOOGLE_TOKEN_URI;
  if (!isAllowedGoogleTokenUri(tokenUri)) {
    return { kind: 'invalid', error: 'Credentials token_uri must be an HTTPS googleapis.com URL.' };
  }
  const str = (key: string) => (typeof obj[key] === 'string' ? (obj[key] as string).trim() : '');
  if (type === 'service_account' || (!type && str('client_email') && str('private_key'))) {
    const clientEmail = str('client_email');
    const privateKey = str('private_key');
    if (!clientEmail || !privateKey) {
      return { kind: 'invalid', error: 'Service account JSON must contain client_email and private_key.' };
    }
    const normalizedKey = privateKey.replace(/\\n/g, '\n');
    if (!/-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----/.test(normalizedKey)) {
      return { kind: 'invalid', error: 'Service account private_key must be a PKCS#8 PEM private key.' };
    }
    const projectId = str('project_id') || undefined;
    const privateKeyId = str('private_key_id') || undefined;
    return { kind: 'service_account', projectId, clientEmail, privateKey: normalizedKey, privateKeyId, tokenUri };
  }
  if (type === 'authorized_user' || (!type && str('client_id') && str('client_secret') && str('refresh_token'))) {
    const clientId = str('client_id');
    const clientSecret = str('client_secret');
    const refreshToken = str('refresh_token');
    if (!clientId || !clientSecret || !refreshToken) {
      return {
        kind: 'invalid',
        error: 'Authorized user JSON must contain client_id, client_secret and refresh_token.',
      };
    }
    const projectId = str('project_id') || str('quota_project_id') || undefined;
    return { kind: 'authorized_user', projectId, clientId, clientSecret, refreshToken, tokenUri };
  }
  return {
    kind: 'invalid',
    error: 'JSON credentials must be a Google Cloud service_account or authorized_user file.',
  };
}

/** Vertex AI API origin for a Google Cloud location (`global`, `us`, `eu`, or a region such as `us-central1`). */
export function vertexEndpoint(location: string): string {
  if (location === 'global') return 'https://aiplatform.googleapis.com';
  if (location === 'us' || location === 'eu') return `https://aiplatform.${location}.rep.googleapis.com`;
  return `https://${location}-aiplatform.googleapis.com`;
}

/**
 * Resolves the Vertex AI location and project ID from the card's Location field (`global`, `us-central1`,
 * `project/location`, or an `aiplatform.googleapis.com` URL) and the credentials JSON's `project_id`. Returns
 * undefined when the text does not name a valid Google Cloud location or project, so credentials are never sent to
 * another host.
 */
export function parseVertexTarget(
  baseUrl?: string,
  fallbackProjectId?: string,
): { location: string; projectId?: string } | undefined {
  const text = baseUrl?.trim() ?? '';
  const fallback = fallbackProjectId?.trim();
  if (fallback && !isValidGcpProject(fallback)) return undefined;
  if (!text) return { location: 'global', ...(fallback ? { projectId: fallback } : {}) };
  if (/^https?:\/\//i.test(text)) {
    let parsed: URL;
    try {
      parsed = new URL(text);
    } catch {
      return undefined;
    }
    if (parsed.protocol !== 'https:') return undefined;
    const host = parsed.hostname.toLowerCase();
    let hostLoc: string | undefined;
    if (host === 'aiplatform.googleapis.com') hostLoc = 'global';
    else {
      const multi = /^aiplatform\.(us|eu)\.rep\.googleapis\.com$/.exec(host)?.[1];
      const regional = /^([a-z]+-[a-z]+\d+)-aiplatform\.googleapis\.com$/.exec(host)?.[1];
      hostLoc = multi ?? regional;
    }
    if (!hostLoc || !GCP_LOCATION.test(hostLoc)) return undefined;
    const pathMatch = /^\/(?:v\d+(?:beta\d*)?\/)?projects\/([^/]+)\/locations\/([^/]+)\/?$/.exec(parsed.pathname);
    if (parsed.pathname && parsed.pathname !== '/' && !pathMatch) return undefined;
    const projectId = pathMatch?.[1] ?? fallback;
    const location = (pathMatch?.[2] ?? hostLoc).toLowerCase();
    if (!GCP_LOCATION.test(location)) return undefined;
    if (projectId && !isValidGcpProject(projectId)) return undefined;
    return { location, ...(projectId ? { projectId } : {}) };
  }
  const sep = text.includes('/') ? '/' : text.includes('@') ? '@' : null;
  if (sep) {
    const parts = text.split(sep);
    if (parts.length !== 2) return undefined;
    const projectId = parts[0]!.trim();
    const location = parts[1]!.trim().toLowerCase();
    if (!isValidGcpProject(projectId) || !GCP_LOCATION.test(location)) return undefined;
    return { location, projectId };
  }
  const location = text.toLowerCase();
  if (!GCP_LOCATION.test(location)) return undefined;
  return { location, ...(fallback ? { projectId: fallback } : {}) };
}

/** Why a Google Vertex AI card cannot be used as it stands, or undefined when it can. */
export function vertexProblem(baseUrl?: string, apiKey?: string): string | undefined {
  const creds = parseVertexKey(apiKey);
  if (creds.kind === 'invalid') return creds.error;
  const target = parseVertexTarget(baseUrl, creds.kind === 'api_key' ? undefined : creds.projectId);
  if (!target) {
    return 'The Vertex AI location must be a Google Cloud location, such as global or us-central1 (or project/location).';
  }
  if (creds.kind !== 'api_key' && !target.projectId) {
    return 'Vertex AI needs a Google Cloud project ID (missing project_id in JSON; enter project/location in Location).';
  }
  return undefined;
}

export type VertexModelRoute =
  | { family: 'gemini'; modelId: string; isFullResource: boolean }
  | { family: 'anthropic'; modelId: string }
  | { family: 'openai-maas'; modelId: string };

/** Chooses the Vertex AI protocol (Google Gemini, Anthropic Claude rawPredict, or OpenAI-compatible MaaS) by model ID. */
export function classifyVertexModel(modelName: string): VertexModelRoute {
  const trimmed = modelName.trim();
  if (trimmed.startsWith('projects/')) return { family: 'gemini', modelId: trimmed, isFullResource: true };
  if (trimmed.startsWith('publishers/google/models/')) {
    return { family: 'gemini', modelId: trimmed.slice('publishers/google/models/'.length), isFullResource: false };
  }
  if (trimmed.startsWith('publishers/anthropic/models/')) {
    return { family: 'anthropic', modelId: trimmed.slice('publishers/anthropic/models/'.length) };
  }
  if (trimmed.startsWith('google/')) {
    return { family: 'gemini', modelId: trimmed.slice('google/'.length), isFullResource: false };
  }
  if (trimmed.startsWith('anthropic/')) {
    return { family: 'anthropic', modelId: trimmed.slice('anthropic/'.length) };
  }
  if (trimmed.startsWith('claude-')) return { family: 'anthropic', modelId: trimmed };
  if (trimmed.includes('/') || trimmed.endsWith('-maas')) return { family: 'openai-maas', modelId: trimmed };
  return { family: 'gemini', modelId: trimmed, isFullResource: false };
}

function pemToDer(pem: string): ArrayBuffer {
  const match = /-----BEGIN PRIVATE KEY-----([\s\S]*?)-----END PRIVATE KEY-----/.exec(pem);
  if (!match) throw new Error('Service account private_key must be a PKCS#8 PEM private key.');
  const b64 = match[1]!.replace(/\s+/g, '');
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function signServiceAccountJwt(
  creds: Extract<ParsedVertexKey, { kind: 'service_account' }>,
  nowSec: number,
): Promise<string> {
  const header = base64UrlEncode(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', ...(creds.privateKeyId ? { kid: creds.privateKeyId } : {}) }),
  );
  const claims = base64UrlEncode(
    JSON.stringify({
      iss: creds.clientEmail,
      sub: creds.clientEmail,
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      aud: creds.tokenUri,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const unsigned = `${header}.${claims}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(creds.privateKey),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned)));
  return `${unsigned}.${base64UrlEncode(sig)}`;
}

// Per-fetch token cache: production shares globalThis.fetch; each unit test's mock fetch gets its own isolated cache.
const vertexTokenCaches = new WeakMap<typeof fetch, Map<string, { token: string; expiresAt: number }>>();
const vertexInflightTokens = new WeakMap<typeof fetch, Map<string, Promise<string>>>();

function vertexSecretsOf(creds: ParsedVertexKey, extraToken?: string): Array<string | undefined> {
  if (creds.kind === 'api_key') return [creds.apiKey, extraToken];
  if (creds.kind === 'service_account') {
    const keyBody = creds.privateKey
      .replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----/g, '')
      .replace(/\s+/g, '');
    return [creds.privateKey, keyBody, creds.privateKeyId, extraToken];
  }
  if (creds.kind === 'authorized_user') return [creds.clientSecret, creds.refreshToken, extraToken];
  return [extraToken];
}

function redactInline(text: string, secrets: Array<string | undefined>): string {
  let out = text;
  const parts = secrets
    .filter((s): s is string => !!s && s.length >= 8)
    .flatMap(s => [s, encodeURIComponent(s), JSON.stringify(s).slice(1, -1).replaceAll('/', '\\/')]);
  for (const part of [...new Set(parts)].sort((a, b) => b.length - a.length)) out = out.split(part).join('[redacted]');
  return out;
}

async function credentialCacheKey(rawKey: string, tokenUri: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${tokenUri}\u0000${rawKey}`)),
  );
  return base64UrlEncode(digest);
}

/**
 * Exchanges Google Cloud service account or authorized user JSON credentials for a short-lived OAuth2 access token,
 * cached per fetch function until 60s before expiry.
 */
export async function getVertexAccessToken(
  creds: Extract<ParsedVertexKey, { kind: 'service_account' | 'authorized_user' }>,
  rawKey: string,
  fetchFn?: typeof fetch,
): Promise<string> {
  const cacheOwner = fetchFn ?? globalThis.fetch;
  const send: typeof fetch = fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  let cache = vertexTokenCaches.get(cacheOwner);
  if (!cache) {
    cache = new Map();
    vertexTokenCaches.set(cacheOwner, cache);
  }
  const cacheKey = await credentialCacheKey(rawKey, creds.tokenUri);
  const cached = cache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt - 60_000) return cached.token;

  let inflight = vertexInflightTokens.get(cacheOwner);
  if (!inflight) {
    inflight = new Map();
    vertexInflightTokens.set(cacheOwner, inflight);
  }
  const existing = inflight.get(cacheKey);
  if (existing) return existing;

  const promise = (async () => {
    const form =
      creds.kind === 'service_account'
        ? new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion: await signServiceAccountJwt(creds, Math.floor(Date.now() / 1000)),
          })
        : new URLSearchParams({
            grant_type: 'refresh_token',
            client_id: creds.clientId,
            client_secret: creds.clientSecret,
            refresh_token: creds.refreshToken,
          });
    let response: Response;
    try {
      response = await send(creds.tokenUri, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
    } catch (error) {
      throw Object.assign(new Error(`Could not reach ${new URL(creds.tokenUri).host}`), {
        cause: error,
        originRefused: false,
      });
    }
    if (!response.ok) {
      const secrets = vertexSecretsOf(creds);
      const rawBody = redactInline(await response.text().catch(() => ''), secrets);
      let detail = response.statusText;
      try {
        const parsed = JSON.parse(rawBody) as { error_description?: unknown; error?: unknown };
        const msg = parsed.error_description ?? parsed.error;
        if (typeof msg === 'string' && msg) detail = msg;
      } catch {
        if (rawBody) detail = rawBody.slice(0, 300);
      }
      const err = new APICallError({
        message: `Vertex OAuth ${response.status}: ${detail}`.trim(),
        url: creds.tokenUri,
        requestBodyValues: undefined,
        statusCode: response.status,
      });
      throw Object.assign(err, { originRefused: false });
    }
    const payload = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof payload.access_token !== 'string' || !payload.access_token) {
      throw new Error('Google OAuth response did not contain an access_token.');
    }
    const expiresSec = typeof payload.expires_in === 'number' && payload.expires_in > 0 ? payload.expires_in : 3600;
    cache.set(cacheKey, { token: payload.access_token, expiresAt: Date.now() + expiresSec * 1000 });
    return payload.access_token;
  })();
  inflight.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    inflight.delete(cacheKey);
  }
}

/** Auth headers for a Vertex AI request, using either OAuth2 Bearer tokens from JSON credentials or an API key. */
export async function vertexAuthHeaders(
  spec: Pick<ModelSpec, 'apiKey' | 'baseUrl'>,
  fetchFn?: typeof fetch,
): Promise<{ headers: Record<string, string>; token?: string }> {
  const problem = vertexProblem(spec.baseUrl, spec.apiKey);
  if (problem) throw Object.assign(new Error(problem), { originRefused: false });
  const creds = parseVertexKey(spec.apiKey);
  if (creds.kind === 'api_key') return { headers: { 'x-goog-api-key': creds.apiKey } };
  if (creds.kind === 'invalid') throw Object.assign(new Error(creds.error), { originRefused: false });
  const token = await getVertexAccessToken(creds, spec.apiKey ?? '', fetchFn);
  return { headers: { authorization: `Bearer ${token}` }, token };
}

/**
 * The OpenAI-compatible endpoint of an Ollama or LM Studio server: `/v1` is added unless the address ends with it,
 * so the user can type the server's address (ported).
 */
export function openAICompatibleBaseUrl(kind: ProviderKind, baseUrl?: string): string | undefined {
  const fallback = DEFAULT_BASE_URLS[kind];
  // OpenRouter's address is fixed: the card has no field for it.
  if (kind === 'openrouter') return fallback;
  const url = (baseUrl?.trim() || fallback)?.replace(/\/+$/, '');
  if (!url) return undefined;
  if (kind === 'ollama' || kind === 'lmstudio') return url.endsWith('/v1') ? url : `${url}/v1`;
  return url;
}

export function createModel(spec: ModelSpec, options: CreateModelOptions = {}): ChatModel {
  const { kind, modelName, apiKey } = spec;
  const fetch = options.fetch;
  switch (kind) {
    case 'anthropic': {
      const anthropic = createAnthropic({
        apiKey,
        ...(spec.baseUrl ? { baseURL: spec.baseUrl } : {}),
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
    case 'vertex': {
      const problem = vertexProblem(spec.baseUrl, apiKey);
      if (problem) {
        // Refused at the first request rather than here, so the user sees it as a failed test or turn.
        const refused = new GoogleLanguageModel(modelName, {
          provider: 'google.vertex.chat',
          baseURL: 'https://aiplatform.googleapis.com/v1/publishers/google',
          fetch: () => Promise.reject(new Error(problem)),
          generateId: () => crypto.randomUUID(),
        });
        return { spec, model: refused };
      }
      const creds = parseVertexKey(apiKey);
      const jsonProjectId =
        creds.kind === 'service_account' || creds.kind === 'authorized_user' ? creds.projectId : undefined;
      const target = parseVertexTarget(spec.baseUrl, jsonProjectId)!;
      const route = classifyVertexModel(modelName);
      if (creds.kind === 'api_key' && route.family !== 'gemini') {
        const refused = new GoogleLanguageModel(modelName, {
          provider: 'google.vertex.chat',
          baseURL: 'https://aiplatform.googleapis.com/v1/publishers/google',
          fetch: () =>
            Promise.reject(
              new Error(
                'Claude and partner models on Vertex AI require Google Cloud JSON credentials, not an API key.',
              ),
            ),
          generateId: () => crypto.randomUUID(),
        });
        return { spec, model: refused };
      }
      let latestToken: string | undefined;
      const safeFetch = redactSecretsFetch(() => vertexSecretsOf(creds, latestToken), fetch);
      const getHeaders = async () => {
        if (creds.kind === 'api_key') return { 'x-goog-api-key': creds.apiKey };
        if (creds.kind === 'invalid') throw new Error(creds.error);
        const token = await getVertexAccessToken(creds, apiKey ?? '', fetch);
        latestToken = token;
        return { Authorization: `Bearer ${token}` };
      };
      const endpoint = vertexEndpoint(target.location);
      if (route.family === 'anthropic') {
        const baseURL = `${endpoint}/v1/projects/${target.projectId}/locations/${target.location}/publishers/anthropic/models/${encodeURIComponent(route.modelId)}`;
        const anthropic = new AnthropicLanguageModel(route.modelId, {
          provider: 'anthropic.vertex',
          baseURL,
          headers: getHeaders,
          buildRequestUrl: (base, isStreaming) => `${base}:${isStreaming ? 'streamRawPredict' : 'rawPredict'}`,
          transformRequestBody: (args, betas) => {
            const body: Record<string, unknown> = { ...args, anthropic_version: 'vertex-2023-10-16' };
            delete body.model;
            if (betas.size > 0) body.anthropic_beta = Array.from(betas);
            return body;
          },
          transformRequestHeaders: headers => {
            const rest = { ...headers };
            delete rest['anthropic-beta'];
            return rest;
          },
          fetch: safeFetch,
          generateId: () => crypto.randomUUID(),
          supportedUrls: () => ({
            'image/*': [/^https?:\/\/.*$/],
            'application/pdf': [/^https?:\/\/.*$/],
          }),
        });
        return {
          spec,
          model: anthropic,
          providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
        };
      }
      if (route.family === 'openai-maas') {
        const baseURL = `${endpoint}/v1/projects/${target.projectId}/locations/${target.location}/endpoints/openapi`;
        const maasFetch: typeof fetch = async (input, init) => {
          const auth = await getHeaders();
          const headers = new Headers(init?.headers);
          for (const [k, v] of Object.entries(auth)) headers.set(k, v);
          return safeFetch(input, { ...init, headers });
        };
        const openai = createOpenAI({ apiKey: 'vertex', baseURL, fetch: maasFetch });
        return {
          spec,
          model: openai.chat(route.modelId),
          providerOptions: { openai: { strictJsonSchema: false } },
        };
      }
      const baseURL =
        creds.kind === 'api_key' && !target.projectId
          ? `${endpoint}/v1/publishers/google`
          : route.isFullResource
            ? `${endpoint}/v1`
            : `${endpoint}/v1/projects/${target.projectId}/locations/${target.location}/publishers/google`;
      const gemini = new GoogleLanguageModel(route.modelId, {
        provider: 'google.vertex.chat',
        baseURL,
        headers: getHeaders,
        fetch: safeFetch,
        generateId: () => crypto.randomUUID(),
      });
      return { spec, model: gemini };
    }
    case 'openai': {
      // The Responses API: GPT-6 models refuse function tools with reasoning on chat completions. Nothing is stored
      // at OpenAI; each turn sends the whole history, and tool calls go back without item ids. The SDK detects the
      // reasoning models itself.
      const openai = createOpenAI({ apiKey, ...(spec.baseUrl ? { baseURL: spec.baseUrl } : {}), fetch });
      return {
        spec,
        model: openai.responses(modelName),
        providerOptions: { openai: { strictJsonSchema: false, store: false } },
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
