import { afterEach, describe, expect, it, vi } from 'vitest';
import { managedProvider, readManagedProvider, watchManagedProvider, withManagedProvider } from '../managed-provider';
import { usableModel } from '../settings';
import type { ProviderConfig } from '../settings';

const policy = { baseUrl: 'https://gateway.example/v1', models: ['alpha', 'beta'] };
const personal: ProviderConfig = { id: 'local', name: 'Mine', kind: 'openai', models: [{ name: 'alpha' }] };

afterEach(() => vi.unstubAllGlobals());

describe('ManagedProvider', () => {
  it('keeps the order, drops duplicates and binds the ID to the normalized address', async () => {
    const provider = await managedProvider({ baseUrl: `${policy.baseUrl}/`, models: ['alpha', ' beta ', 'alpha'] });
    expect(provider).toEqual({
      id: expect.stringMatching(/^managed-[a-f0-9]{64}$/),
      name: 'gateway.example',
      kind: 'openai-compatible',
      baseUrl: policy.baseUrl,
      models: [{ name: 'alpha' }, { name: 'beta' }],
    });
    expect((await managedProvider({ ...policy, models: ['gamma'] }))?.id).toBe(provider?.id);
    expect((await managedProvider({ ...policy, baseUrl: 'https://other.example/v1' }))?.id).not.toBe(provider?.id);
  });

  it.each(['localhost', '127.0.0.1', '[::1]'])('accepts HTTP on %s', async host => {
    const baseUrl = `http://${host}:9000/v1`;
    expect((await managedProvider({ ...policy, baseUrl }))?.baseUrl).toBe(baseUrl);
  });

  it.each([
    undefined,
    {},
    { ...policy, apiKey: 'ignored' },
    { ...policy, headers: {} },
    { ...policy, models: [] },
    { ...policy, models: ['valid', ' '] },
    { ...policy, models: ['bad\0model'] },
    { ...policy, models: Array(101).fill('a') },
    ...[
      'invalid',
      'file:///local',
      'http://localhost.example/v1',
      'https://user:pass@host/v1',
      'https://host/v1?key=value',
      'https://host/v1#fragment',
    ].map(baseUrl => ({ ...policy, baseUrl })),
  ])('ignores an invalid policy (%#)', async value => {
    expect(await managedProvider(value)).toBeNull();
  });

  it('keeps local choices first and requires a new choice when a gateway disappears', async () => {
    const provider = (await managedProvider(policy))!;
    const mine = { providerId: personal.id, model: 'alpha' };
    const work = { providerId: provider.id, model: 'alpha' };
    const both = withManagedProvider([personal], provider);
    expect(usableModel(both)).toEqual(mine);
    expect(usableModel(both, work)).toEqual(work);
    expect(usableModel([provider])).toEqual(work);
    expect(usableModel([personal], work, mine)).toBeNull();
    expect(usableModel([provider], mine, work)).toBeNull();
    expect(withManagedProvider([personal, provider], null)).toEqual([personal]);
  });

  it('treats a missing or unreadable managed area as no policy', async () => {
    expect(await readManagedProvider()).toBeNull();
    const get = vi.fn().mockRejectedValue(new Error('No schema'));
    vi.stubGlobal('chrome', { storage: { managed: { get } } });
    expect(await readManagedProvider()).toBeNull();
  });

  it('ignores an older policy update that arrives after removal', async () => {
    const slow = Promise.withResolvers<unknown>();
    const get = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ ManagedProvider: policy })
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValue({});
    const onChanged = { addListener: vi.fn(), removeListener: vi.fn() };
    vi.stubGlobal('chrome', { storage: { managed: { get, onChanged } } });
    const show = vi.fn();
    const stop = watchManagedProvider(show);
    const refresh = onChanged.addListener.mock.calls[0][0];
    await refresh();
    expect(show).toHaveBeenCalledWith(await managedProvider(policy));
    const pending = refresh();
    await refresh();
    slow.resolve({ ManagedProvider: policy });
    await pending;
    expect(show).toHaveBeenLastCalledWith(null);
    expect(show).toHaveBeenCalledTimes(2);
    stop();
    expect(onChanged.removeListener).toHaveBeenCalledWith(refresh);
  });
});
