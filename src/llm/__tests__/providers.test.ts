import { describe, expect, it, vi } from 'vitest';
import {
  bedrockProblem,
  bedrockRegion,
  createModel,
  openAICompatibleBaseUrl,
  isSelfHosted,
  parseBedrockKey,
  redactingFetch,
  vendorBaseUrl,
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
    // An OpenAI-compatible address with no path gets /v1, so a server whose chat lives under it is reached; one
    // with a path is as typed.
    expect(openAICompatibleBaseUrl('openai-compatible', 'http://192.168.1.185:8080')).toBe(
      'http://192.168.1.185:8080/v1',
    );
    expect(openAICompatibleBaseUrl('openai-compatible', 'https://gw.example.com/openai')).toBe(
      'https://gw.example.com/openai',
    );
    expect(openAICompatibleBaseUrl('openai-compatible', 'http://box:9000/v1')).toBe('http://box:9000/v1');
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

  it('a vendor card points at the vendor when no address is set', () => {
    expect(vendorBaseUrl('anthropic')).toBe('https://api.anthropic.com/v1');
    expect(vendorBaseUrl('openai', '  ')).toBe('https://api.openai.com/v1');
    expect(vendorBaseUrl('gemini')).toBe('https://generativelanguage.googleapis.com/v1beta');
  });

  it('a bare address on a private network is http, elsewhere https, with the version path added', () => {
    expect(vendorBaseUrl('anthropic', '192.168.1.5:8080')).toBe('http://192.168.1.5:8080/v1');
    expect(vendorBaseUrl('openai', '10.0.0.2:8000')).toBe('http://10.0.0.2:8000/v1');
    expect(vendorBaseUrl('openai', '172.20.1.7')).toBe('http://172.20.1.7/v1');
    expect(vendorBaseUrl('gemini', 'localhost:9000')).toBe('http://localhost:9000/v1beta');
    expect(vendorBaseUrl('openai', 'gw.local')).toBe('http://gw.local/v1');
    expect(vendorBaseUrl('openai', 'gpu-box')).toBe('http://gpu-box/v1');
    expect(vendorBaseUrl('openai', '[fd00::1]:8000')).toBe('http://[fd00::1]:8000/v1');
    expect(vendorBaseUrl('openai', '169.254.1.2')).toBe('http://169.254.1.2/v1');
    expect(vendorBaseUrl('openai', 'gateway.example.com')).toBe('https://gateway.example.com/v1');
    expect(vendorBaseUrl('anthropic', '52.94.23.1')).toBe('https://52.94.23.1/v1');
    // A scheme is taken as typed.
    expect(vendorBaseUrl('openai', 'http://gateway.example.com')).toBe('http://gateway.example.com/v1');
    expect(vendorBaseUrl('openai', 'https://192.168.1.5:8080')).toBe('https://192.168.1.5:8080/v1');
  });

  it('an address with a path is used as typed, the version path added only when it carries none', () => {
    expect(vendorBaseUrl('anthropic', 'https://gw.example.com/v1/')).toBe('https://gw.example.com/v1');
    expect(vendorBaseUrl('openai', 'https://gw.example.com/v2')).toBe('https://gw.example.com/v2');
    expect(vendorBaseUrl('anthropic', 'https://gw.example.com/anthropic')).toBe('https://gw.example.com/anthropic');
    expect(vendorBaseUrl('gemini', 'https://gw.example.com/v1beta/models')).toBe(
      'https://gw.example.com/v1beta/models',
    );
  });

  it('a vendor card whose text is not an address fails with a clear message', () => {
    for (const text of [
      'not an address!',
      'ftp://example.com',
      '//example.com/v1',
      'https://user:pass@example.com/v1',
      'https://example.com/v1?key=value',
      'https://example.com/v1#fragment',
    ]) {
      expect(() => vendorBaseUrl('openai', text)).toThrow(/is not a valid address/);
    }
  });

  it('does not echo credentials or query text in a refused address', () => {
    let message = '';
    try {
      vendorBaseUrl('openai', 'https://user:secret-token@example.com/v1?api_key=hidden');
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/is not a valid address/);
    expect(message).not.toContain('secret-token');
    expect(message).not.toContain('api_key=hidden');
  });

  it('a card is self-hosted only once an address is set, which decides the API the OpenAI card speaks', () => {
    expect(isSelfHosted()).toBe(false);
    expect(isSelfHosted('')).toBe(false);
    expect(isSelfHosted('   ')).toBe(false);
    expect(isSelfHosted('192.168.1.185:8080')).toBe(true);
    expect(isSelfHosted('https://gw.example.com')).toBe(true);
  });

  it('the vendors take a custom address: chat, and its version path, go to the user\u2019s system', async () => {
    const anthropic = await capture({
      kind: 'anthropic',
      modelName: 'claude-sonnet-5-5',
      apiKey: 'k',
      baseUrl: 'https://gw.example.com/v1',
    });
    expect(anthropic.url).toBe('https://gw.example.com/v1/messages');
    // A self-hosted OpenAI card speaks chat completions, the form every OpenAI-compatible server implements.
    const openai = await capture({ kind: 'openai', modelName: 'gpt-6-luna', apiKey: 'o', baseUrl: '10.0.0.2:8000' });
    expect(openai.url).toBe('http://10.0.0.2:8000/v1/chat/completions');
    const gemini = await capture({ kind: 'gemini', modelName: 'gemini-3-flash', apiKey: 'g', baseUrl: 'gw.internal' });
    expect(gemini.url).toContain('https://gw.internal/v1beta/models/gemini-3-flash:streamGenerateContent');
  });
});
