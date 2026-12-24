import { afterEach, expect, it, vi } from 'vitest';
import { streamTurn } from '@src/llm';
import { livePair, ModelUnavailable, resolveModel } from '../models';

afterEach(() => vi.unstubAllGlobals());

it('runs the first managed model without a personal key and checks policy again before the next run', async () => {
  const policy = { baseUrl: 'http://127.0.0.1:9000/v1', models: ['alpha', 'beta'] };
  const managed = { get: vi.fn().mockResolvedValue({ ManagedProvider: policy }) };
  const local = { get: vi.fn().mockResolvedValue({}), set: vi.fn() };
  vi.stubGlobal('chrome', { storage: { local, managed } });
  const pair = await livePair(null);
  expect(pair?.model.model).toBe('alpha');
  expect(managed.get).toHaveBeenCalledWith('ManagedProvider');
  local.get.mockResolvedValue({ 'nb.keys': { [pair!.model.providerId]: 'personal' } });
  const model = await resolveModel(pair);
  expect(model.chat.spec.apiKey).toBeUndefined();
  expect(model.learn).toBeUndefined();
  expect(local.set).not.toHaveBeenCalled();
  expect(local.get).not.toHaveBeenCalledWith(['nb.keys']);

  const send = vi.fn(async (_request: Request) => new Response('refused', { status: 400 }));
  vi.stubGlobal('fetch', send);
  await streamTurn({ chat: model.chat, system: 'test', messages: [{ role: 'user', content: 'hello' }], tools: {} });
  expect(send).toHaveBeenCalledTimes(1);
  const request = send.mock.calls[0][0];
  expect(request.url).toBe(`${policy.baseUrl}/chat/completions`);
  expect(request.headers.has('authorization')).toBe(false);
  expect(request.credentials).toBe('omit');
  expect(request.redirect).toBe('error');
  expect(await request.json()).toMatchObject({ model: 'alpha' });

  managed.get.mockResolvedValue({ ManagedProvider: { ...policy, baseUrl: 'https://other.example/v1' } });
  await expect(resolveModel(pair)).rejects.toThrow(ModelUnavailable);
  managed.get.mockResolvedValue({});
  await expect(resolveModel(pair)).rejects.toThrow(ModelUnavailable);
  expect(await livePair(null)).toBeNull();
});
