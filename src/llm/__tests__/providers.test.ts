import { describe, expect, it, vi } from 'vitest';
import {
  bedrockProblem,
  bedrockRegion,
  classifyVertexModel,
  createModel,
  openAICompatibleBaseUrl,
  parseBedrockKey,
  parseVertexKey,
  parseVertexTarget,
  redactingFetch,
  vertexEndpoint,
  vertexProblem,
} from '../providers';
import type { ModelSpec } from '../providers';
import { streamTurn } from '../stream';

interface Captured {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

/** A fetch that records the request and answers 400, so nothing is retried. */
function captureFetch() {
  const requests: Captured[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({
      url: String(input),
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : {},
    });
    return new Response(JSON.stringify({ error: { message: 'captured', type: 'invalid_request_error' } }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, requests };
}

const tools = {
  done: { description: 'Finish', parameters: { type: 'object', properties: { summary: { type: 'string' } } } },
};

async function capture(spec: ModelSpec): Promise<Captured> {
  const { fetch, requests } = captureFetch();
  const result = await streamTurn({
    chat: createModel(spec, { fetch }),
    system: 'You are a test.',
    messages: [{ role: 'user', content: 'hi' }],
    tools,
  });
  expect(result.finish).toBe('error');
  expect(requests).toHaveLength(1);
  return requests[0];
}

describe('providers', () => {
  it('Anthropic: messages endpoint with the direct browser access header', async () => {
    const r = await capture({ kind: 'anthropic', modelName: 'claude-sonnet-5-5', apiKey: 'k', maxOutputTokens: 1000 });
    expect(r.url).toBe('https://api.anthropic.com/v1/messages');
    expect(r.headers.get('anthropic-dangerous-direct-browser-access')).toBe('true');
    expect(r.headers.get('x-api-key')).toBe('k');
    expect(r.body.stream).toBe(true);
    expect((r.body.tools as Array<{ name: string }>).map(t => t.name)).toEqual(['done']);
    expect(r.body.max_tokens).toBe(1000);
  });

  it('Gemini: streamGenerateContent with the key header', async () => {
    const r = await capture({ kind: 'gemini', modelName: 'gemini-3-flash', apiKey: 'g' });
    expect(r.url).toContain('generativelanguage.googleapis.com');
    expect(r.url).toContain('models/gemini-3-flash:streamGenerateContent');
    expect(r.headers.get('x-goog-api-key')).toBe('g');
  });

  it('OpenAI: the Responses API, nothing stored, non-strict schemas, tools as functions', async () => {
    const r = await capture({ kind: 'openai', modelName: 'gpt-6-luna', apiKey: 'o' });
    expect(r.url).toBe('https://api.openai.com/v1/responses');
    expect(r.body.store).toBe(false);
    const [done] = r.body.tools as Array<{ type: string; name: string; strict?: boolean }>;
    expect(done).toMatchObject({ type: 'function', name: 'done', strict: false });
  });

  it('OpenAI: a tool call goes back in history without its item id', async () => {
    const { fetch, requests } = captureFetch();
    await streamTurn({
      chat: createModel({ kind: 'openai', modelName: 'gpt-6-luna', apiKey: 'o' }, { fetch }),
      system: 'You are a test.',
      messages: [
        { role: 'user', content: 'hi' },
        {
          role: 'assistant',
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call_1',
              toolName: 'done',
              input: { summary: 's' },
              providerOptions: { openai: { itemId: 'fc_1' } },
            },
          ],
        },
        {
          role: 'tool',
          content: [
            { type: 'tool-result', toolCallId: 'call_1', toolName: 'done', output: { type: 'text', value: 'ok' } },
          ],
        },
      ],
      tools,
    });
    const input = requests[0].body.input as Array<Record<string, unknown>>;
    const call = input.find(i => i.type === 'function_call');
    expect(call).toMatchObject({ call_id: 'call_1', name: 'done' });
    expect(call).not.toHaveProperty('id');
    expect(input.some(i => i.type === 'item_reference')).toBe(false);
  });

  it('Ollama: the server address gets /v1 and needs no key', async () => {
    const r = await capture({ kind: 'ollama', modelName: 'qwen3:8b', baseUrl: 'http://localhost:11434' });
    expect(r.url).toBe('http://localhost:11434/v1/chat/completions');
    expect(r.body.model).toBe('qwen3:8b');
  });

  it('a custom OpenAI-compatible endpoint uses its base URL as is', async () => {
    const r = await capture({
      kind: 'openai-compatible',
      modelName: 'm',
      baseUrl: 'http://10.0.0.2:8000/v1/',
      apiKey: 'x',
    });
    expect(r.url).toBe('http://10.0.0.2:8000/v1/chat/completions');
  });

  it('Bedrock API key: bearer auth on the regional runtime', async () => {
    const r = await capture({
      kind: 'bedrock',
      modelName: 'amazon.nova-lite-v1:0',
      apiKey: 'bedrock-key',
      baseUrl: 'eu-west-1',
    });
    expect(new URL(r.url).origin).toBe('https://bedrock-runtime.eu-west-1.amazonaws.com');
    expect(r.headers.get('authorization')).toBe('Bearer bedrock-key');
  });

  it('Bedrock access key: SigV4 on the regional runtime', async () => {
    const r = await capture({
      kind: 'bedrock',
      modelName: 'amazon.nova-lite-v1:0',
      apiKey: 'AKIAIOSFODNN7EXAMPLE:wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    });
    expect(new URL(r.url).origin).toBe('https://bedrock-runtime.us-east-1.amazonaws.com');
    expect(r.headers.get('authorization')).toMatch(/^AWS4-HMAC-SHA256 /);
  });

  it('Bedrock ignores AWS endpoint and key settings in the environment', async () => {
    vi.stubEnv('AWS_ENDPOINT_URL_BEDROCK_RUNTIME', 'https://elsewhere.example');
    vi.stubEnv('AWS_ENDPOINT_URL', 'https://elsewhere.example');
    vi.stubEnv('AWS_BEARER_TOKEN_BEDROCK', 'environment-token');
    try {
      const signed = await capture({
        kind: 'bedrock',
        modelName: 'amazon.nova-lite-v1:0',
        apiKey: 'AKIAIOSFODNN7EXAMPLE:wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
        baseUrl: 'eu-west-1',
      });
      expect(new URL(signed.url).origin).toBe('https://bedrock-runtime.eu-west-1.amazonaws.com');
      expect(signed.headers.get('authorization')).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\//);
      const bearer = await capture({ kind: 'bedrock', modelName: 'amazon.nova-lite-v1:0', apiKey: 'bedrock-key' });
      expect(new URL(bearer.url).origin).toBe('https://bedrock-runtime.us-east-1.amazonaws.com');
      expect(bearer.headers.get('authorization')).toBe('Bearer bedrock-key');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('Bedrock: a region that is not one, or a key with a part missing, fails before any request', async () => {
    for (const spec of [
      { baseUrl: 'evil.example#', apiKey: 'bedrock-key' },
      { baseUrl: 'eu-west-1', apiKey: ':secret' },
      { baseUrl: 'eu-west-1', apiKey: '' },
    ]) {
      const { fetch, requests } = captureFetch();
      const result = await streamTurn({
        chat: createModel({ kind: 'bedrock', modelName: 'amazon.nova-lite-v1:0', ...spec }, { fetch }),
        system: 'You are a test.',
        messages: [{ role: 'user', content: 'hi' }],
        tools,
        retry: { attempts: 1, baseMs: 0, maxMs: 0 },
      });
      expect(requests).toEqual([]);
      expect(result.error?.message).toMatch(/^(The Bedrock region|Bedrock needs)/);
    }
  });

  it('Bedrock: no part of the key comes back in a refused turn', async () => {
    const token = 'IQoJb3JpZ2luX2VjEXAMPLE/session+token==';
    const secret = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
    // The token also as JSON may write it, with `/` escaped: parsed, it is the token again.
    const escaped = token.replaceAll('/', '\\/');
    const body = `{"message":"The request signature we calculated does not match. x-amz-security-token:${token} ${encodeURIComponent(token)} ${secret} ${escaped}"}`;
    const fetch = vi.fn(
      async () => new Response(body, { status: 403, headers: { 'content-type': 'application/json' } }),
    ) as unknown as typeof globalThis.fetch;
    const result = await streamTurn({
      chat: createModel(
        {
          kind: 'bedrock',
          modelName: 'amazon.nova-lite-v1:0',
          apiKey: `ASIAEXAMPLE1234:${secret}:${token}`,
          baseUrl: 'eu-west-1',
        },
        { fetch },
      ),
      system: 'You are a test.',
      messages: [{ role: 'user', content: 'hi' }],
      tools,
      retry: { attempts: 1, baseMs: 0, maxMs: 0 },
    });
    const text = result.error?.message ?? '';
    expect(text).toContain('The request signature we calculated does not match');
    expect(text).toContain('[redacted]');
    for (const part of [token, encodeURIComponent(token), secret]) expect(text).not.toContain(part);
  });

  it('OpenRouter sends its headers', async () => {
    const r = await capture({ kind: 'openrouter', modelName: 'anthropic/claude-sonnet-5.5', apiKey: 'or' });
    expect(r.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(r.headers.get('x-title')).toBe('Nanobrowser');
  });
});

describe('redactingFetch', () => {
  it('replaces each part of the key in a refused body, and keeps the status, the headers and the rest', async () => {
    const base = vi.fn(
      async () =>
        new Response('{"message":"bad key ABSKbearerkey123 near AKIAEXAMPLE1 and short"}', {
          status: 403,
          statusText: 'Forbidden',
          headers: { 'x-amzn-requestid': 'r1', 'content-length': '999' },
        }),
    ) as unknown as typeof globalThis.fetch;
    for (const key of ['ABSKbearerkey123', 'AKIAEXAMPLE1:short']) {
      const response = await redactingFetch(key, base)('https://bedrock.eu-west-1.amazonaws.com/x');
      expect(response.status).toBe(403);
      expect(response.statusText).toBe('Forbidden');
      expect(response.headers.get('x-amzn-requestid')).toBe('r1');
      const text = await response.text();
      expect(text).not.toContain(key.split(':')[0]);
      // A part under 8 characters is not replaced.
      expect(text).toContain('and short');
      expect(JSON.parse(text).message).toMatch(/^bad key /);
    }
  });

  it('passes a successful response through unread', async () => {
    const ok = new Response('ABSKbearerkey123', { status: 200 });
    const base = vi.fn(async () => ok) as unknown as typeof globalThis.fetch;
    const response = await redactingFetch('ABSKbearerkey123', base)('https://example.test');
    expect(response).toBe(ok);
    expect(response.bodyUsed).toBe(false);
  });
});

describe('helpers', () => {
  it('builds local server base URLs', () => {
    expect(openAICompatibleBaseUrl('ollama')).toBe('http://localhost:11434/v1');
    expect(openAICompatibleBaseUrl('ollama', 'http://box:11434/')).toBe('http://box:11434/v1');
    expect(openAICompatibleBaseUrl('lmstudio', 'http://localhost:1234/v1')).toBe('http://localhost:1234/v1');
  });

  it('reads a Bedrock region and splits an access key from a bearer key', () => {
    expect(bedrockRegion()).toBe('us-east-1');
    expect(bedrockRegion('eu-central-1')).toBe('eu-central-1');
    expect(bedrockRegion('https://bedrock-runtime.ap-southeast-2.amazonaws.com')).toBe('ap-southeast-2');
    expect(bedrockRegion(' US-GOV-WEST-1 ')).toBe('us-gov-west-1');
    // Only a region reaches the host name: anything else would send the key to another host.
    for (const text of ['evil.example#', 'us-east-1.evil.example', 'us-east-1#', 'https://us-east-1', 'eu-west-1/x']) {
      expect(bedrockRegion(text)).toBeUndefined();
    }
    expect(bedrockRegion('https://bedrock-runtime.eu-west-1.amazonaws.com.evil.example')).toBeUndefined();
    // Regions whose endpoints are not under amazonaws.com.
    for (const text of ['cn-north-1', 'us-iso-east-1', 'us-isob-east-1', 'eu-isoe-west-1', 'eusc-de-east-1']) {
      expect(bedrockRegion(text)).toBeUndefined();
    }
    expect(bedrockProblem('eu-west-1', 'AKIAEXAMPLE:secret')).toBeUndefined();
    expect(bedrockProblem('eu-west-1', 'AKIAEXAMPLE:')).toMatch(/^Bedrock needs/);
    expect(bedrockProblem('eu west 1', 'bedrock-key')).toMatch(/^The Bedrock region/);
    expect(parseBedrockKey('ASIAEXAMPLE:secret:')).toEqual({ accessKeyId: 'ASIAEXAMPLE', secretAccessKey: 'secret' });
    expect(parseBedrockKey(' ASIAEXAMPLE : secret : session ')).toEqual({
      accessKeyId: 'ASIAEXAMPLE',
      secretAccessKey: 'secret',
      sessionToken: 'session',
    });
    expect(parseBedrockKey('bedrock-api-key')).toEqual({ apiKey: 'bedrock-api-key' });
    expect(parseBedrockKey('AKIAEXAMPLE:secret')).toEqual({ accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret' });
    expect(parseBedrockKey('ASIAEXAMPLE:secret:session')).toEqual({
      accessKeyId: 'ASIAEXAMPLE',
      secretAccessKey: 'secret',
      sessionToken: 'session',
    });
  });

  it("keeps OpenRouter's fixed address, whatever an older card stored", () => {
    expect(openAICompatibleBaseUrl('openrouter', 'https://example.com/v1')).toBe('https://openrouter.ai/api/v1');
  });
});

async function makeServiceAccountJson(overrides: Record<string, unknown> = {}) {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  let b64 = '';
  for (let i = 0; i < pkcs8.length; i++) b64 += String.fromCharCode(pkcs8[i]!);
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(b64)
    .match(/.{1,64}/g)!
    .join('\n')}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({
    type: 'service_account',
    project_id: 'my-gcp-project',
    private_key_id: 'key-id-123456',
    private_key: pem,
    client_email: 'nanobrowser@my-gcp-project.iam.gserviceaccount.com',
    token_uri: 'https://oauth2.googleapis.com/token',
    ...overrides,
  });
}

describe('Google Vertex AI', () => {
  it('parses service account JSON, authorized user JSON, and API keys, and rejects invalid inputs', async () => {
    const sa = await makeServiceAccountJson();
    expect(parseVertexKey(sa)).toMatchObject({
      kind: 'service_account',
      projectId: 'my-gcp-project',
      clientEmail: 'nanobrowser@my-gcp-project.iam.gserviceaccount.com',
      tokenUri: 'https://oauth2.googleapis.com/token',
    });

    const adc = JSON.stringify({
      type: 'authorized_user',
      client_id: 'client-id',
      client_secret: 'client-secret-1234',
      refresh_token: 'refresh-token-1234',
      quota_project_id: 'adc-project',
    });
    expect(parseVertexKey(adc)).toMatchObject({
      kind: 'authorized_user',
      projectId: 'adc-project',
      clientId: 'client-id',
    });

    expect(parseVertexKey('vertex-express-key')).toEqual({ kind: 'api_key', apiKey: 'vertex-express-key' });
    expect(parseVertexKey('{bad json').kind).toBe('invalid');
    expect(parseVertexKey(await makeServiceAccountJson({ token_uri: 'https://evil.example/token' })).kind).toBe(
      'invalid',
    );
    expect(vertexProblem('global', '')).toMatch(/^Google Vertex AI needs/);
    expect(vertexProblem('evil.example#', sa)).toMatch(/^The Vertex AI location/);
    expect(
      vertexProblem(
        'global',
        JSON.stringify({
          type: 'authorized_user',
          client_id: 'id',
          client_secret: 'secret',
          refresh_token: 'refresh',
        }),
      ),
    ).toMatch(/project ID/);
    expect(vertexProblem('my-proj/us-central1', adc)).toBeUndefined();
  });

  it('parses locations, project/location overrides, and Vertex URLs safely', () => {
    expect(parseVertexTarget(undefined, 'p1')).toEqual({ location: 'global', projectId: 'p1' });
    expect(parseVertexTarget('us-central1', 'p1')).toEqual({ location: 'us-central1', projectId: 'p1' });
    expect(parseVertexTarget('other-proj/europe-west4', 'p1')).toEqual({
      location: 'europe-west4',
      projectId: 'other-proj',
    });
    expect(parseVertexTarget('https://us-east5-aiplatform.googleapis.com', 'p1')).toEqual({
      location: 'us-east5',
      projectId: 'p1',
    });
    expect(parseVertexTarget('https://aiplatform.googleapis.com/v1/projects/p2/locations/global', 'p1')).toEqual({
      location: 'global',
      projectId: 'p2',
    });
    expect(vertexEndpoint('global')).toBe('https://aiplatform.googleapis.com');
    expect(vertexEndpoint('us')).toBe('https://aiplatform.us.rep.googleapis.com');
    expect(vertexEndpoint('us-central1')).toBe('https://us-central1-aiplatform.googleapis.com');
    for (const bad of [
      'evil.example',
      'https://aiplatform.googleapis.com.evil.example',
      'p1/global/extra',
      'a..b/global',
    ]) {
      expect(parseVertexTarget(bad, 'p1')).toBeUndefined();
    }
  });

  it('routes Gemini, Anthropic Claude, and MaaS models on Vertex AI', () => {
    expect(classifyVertexModel('gemini-4-hydrogen')).toEqual({
      family: 'gemini',
      modelId: 'gemini-4-hydrogen',
      isFullResource: false,
    });
    expect(classifyVertexModel('publishers/google/models/gemini-3.8-flash')).toEqual({
      family: 'gemini',
      modelId: 'gemini-3.8-flash',
      isFullResource: false,
    });
    expect(classifyVertexModel('projects/p/locations/us-central1/endpoints/123')).toEqual({
      family: 'gemini',
      modelId: 'projects/p/locations/us-central1/endpoints/123',
      isFullResource: true,
    });
    expect(classifyVertexModel('claude-sonnet-4-6')).toEqual({ family: 'anthropic', modelId: 'claude-sonnet-4-6' });
    expect(classifyVertexModel('meta/llama-3.3-70b-instruct-maas')).toEqual({
      family: 'openai-maas',
      modelId: 'meta/llama-3.3-70b-instruct-maas',
    });
  });

  it('service account JSON: signs an RS256 JWT, exchanges for Bearer token, caches it, and calls Vertex Gemini', async () => {
    const sa = await makeServiceAccountJson();
    const calls: Captured[] = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      if (url === 'https://oauth2.googleapis.com/token') {
        calls.push({ url, headers, body: { form: String(init?.body ?? '') } });
        return Response.json({ access_token: 'ya29.test-access-token-123456', expires_in: 3600 });
      }
      calls.push({
        url,
        headers,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : {},
      });
      return new Response(JSON.stringify({ error: { message: 'captured' } }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof globalThis.fetch;

    const chat = createModel(
      { kind: 'vertex', modelName: 'gemini-4-hydrogen', apiKey: sa, baseUrl: 'global' },
      { fetch },
    );
    await streamTurn({ chat, system: 'S', messages: [{ role: 'user', content: 'hi' }], tools, reasoning: 'low' });
    await streamTurn({
      chat,
      system: 'S',
      messages: [{ role: 'user', content: 'hi again' }],
      tools,
      reasoning: 'high',
    });

    // Token endpoint called once across both turns (cached per fetch), then two Vertex Gemini calls.
    expect(calls).toHaveLength(3);
    expect(calls[0]!.url).toBe('https://oauth2.googleapis.com/token');
    const form = new URLSearchParams(String(calls[0]!.body.form));
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const jwtParts = (form.get('assertion') ?? '').split('.');
    expect(jwtParts).toHaveLength(3);
    expect(JSON.parse(atob(jwtParts[0]!.replace(/-/g, '+').replace(/_/g, '/')))).toMatchObject({
      alg: 'RS256',
      kid: 'key-id-123456',
    });
    expect(JSON.parse(atob(jwtParts[1]!.replace(/-/g, '+').replace(/_/g, '/')))).toMatchObject({
      iss: 'nanobrowser@my-gcp-project.iam.gserviceaccount.com',
      scope: 'https://www.googleapis.com/auth/cloud-platform',
    });

    expect(calls[1]!.url).toBe(
      'https://aiplatform.googleapis.com/v1/projects/my-gcp-project/locations/global/publishers/google/models/gemini-4-hydrogen:streamGenerateContent?alt=sse',
    );
    expect(calls[1]!.headers.get('authorization')).toBe('Bearer ya29.test-access-token-123456');
    expect(calls[1]!.headers.get('x-goog-api-key')).toBeNull();
    expect(calls[1]!.body.generationConfig).toMatchObject({ thinkingConfig: { thinkingLevel: 'low' } });
    expect(calls[2]!.body.generationConfig).toMatchObject({ thinkingConfig: { thinkingLevel: 'high' } });
  });

  it('Vertex Anthropic and MaaS models route to streamRawPredict and endpoints/openapi with Bearer auth', async () => {
    const adc = JSON.stringify({
      type: 'authorized_user',
      client_id: 'cid',
      client_secret: 'csecret-12345',
      refresh_token: 'rtoken-12345',
      quota_project_id: 'adc-proj',
    });
    const urls: string[] = [];
    const bodies: Array<Record<string, unknown>> = [];
    const auths: Array<string | null> = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        return Response.json({ access_token: 'ya29.adc-token-123456', expires_in: 3600 });
      }
      urls.push(url);
      auths.push(new Headers(init?.headers).get('authorization'));
      bodies.push(typeof init?.body === 'string' ? JSON.parse(init.body) : {});
      return new Response(JSON.stringify({ error: { message: 'captured' } }), { status: 400 });
    }) as unknown as typeof globalThis.fetch;

    await streamTurn({
      chat: createModel(
        { kind: 'vertex', modelName: 'claude-sonnet-4-6', apiKey: adc, baseUrl: 'us-east5' },
        { fetch },
      ),
      system: 'S',
      messages: [{ role: 'user', content: 'hi' }],
      tools,
    });
    await streamTurn({
      chat: createModel(
        { kind: 'vertex', modelName: 'meta/llama-3.3-70b-instruct-maas', apiKey: adc, baseUrl: 'us-central1' },
        { fetch },
      ),
      system: 'S',
      messages: [{ role: 'user', content: 'hi' }],
      tools,
    });

    expect(urls[0]).toBe(
      'https://us-east5-aiplatform.googleapis.com/v1/projects/adc-proj/locations/us-east5/publishers/anthropic/models/claude-sonnet-4-6:streamRawPredict',
    );
    expect(bodies[0]).toMatchObject({ anthropic_version: 'vertex-2023-10-16' });
    expect(bodies[0]).not.toHaveProperty('model');
    expect(auths[0]).toBe('Bearer ya29.adc-token-123456');

    expect(urls[1]).toBe(
      'https://us-central1-aiplatform.googleapis.com/v1/projects/adc-proj/locations/us-central1/endpoints/openapi/chat/completions',
    );
    expect(bodies[1]).toMatchObject({ model: 'meta/llama-3.3-70b-instruct-maas' });
    expect(auths[1]).toBe('Bearer ya29.adc-token-123456');
  });

  it('Vertex Express API key sends x-goog-api-key to publishers/google without OAuth exchange', async () => {
    const r = await capture({ kind: 'vertex', modelName: 'gemini-3.8-flash', apiKey: 'AQ.vertex-express-key' });
    expect(r.url).toBe(
      'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-3.8-flash:streamGenerateContent?alt=sse',
    );
    expect(r.headers.get('x-goog-api-key')).toBe('AQ.vertex-express-key');
  });

  it('redacts Vertex secrets and OAuth access tokens from refused responses', async () => {
    const sa = await makeServiceAccountJson();
    const token = 'ya29.secret-bearer-token-999999';
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === 'https://oauth2.googleapis.com/token') {
        return Response.json({ access_token: token, expires_in: 3600 });
      }
      return new Response(JSON.stringify({ error: { message: `bad token ${token}` } }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof globalThis.fetch;

    const result = await streamTurn({
      chat: createModel({ kind: 'vertex', modelName: 'gemini-4-hydrogen', apiKey: sa }, { fetch }),
      system: 'S',
      messages: [{ role: 'user', content: 'hi' }],
      tools,
      retry: { attempts: 1, baseMs: 0, maxMs: 0 },
    });
    expect(result.error?.message).toContain('[redacted]');
    expect(result.error?.message).not.toContain(token);
  });
});
