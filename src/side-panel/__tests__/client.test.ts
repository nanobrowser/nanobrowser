import { afterEach, describe, expect, it, vi } from 'vitest';
import { PanelClient } from '../client';
import type { PanelCommand, PanelEvent } from '@src/ui/protocol';

interface FakePort {
  posted: PanelCommand[];
  postMessage: (command: PanelCommand) => void;
  onMessage: { addListener: (listener: (event: PanelEvent) => void) => void };
  onDisconnect: { addListener: (listener: () => void) => void };
  disconnect: () => void;
  emit: (event: PanelEvent) => void;
  drop: () => void;
  failPost?: boolean;
}

function fakePort(): FakePort {
  const messages: Array<(event: PanelEvent) => void> = [];
  const disconnects: Array<() => void> = [];
  return {
    posted: [],
    postMessage(command) {
      if (this.failPost) throw new Error('port closed');
      this.posted.push(command);
    },
    onMessage: { addListener: listener => void messages.push(listener) },
    onDisconnect: { addListener: listener => void disconnects.push(listener) },
    disconnect() {
      disconnects.forEach(listener => listener());
    },
    emit(event) {
      messages.forEach(listener => listener(event));
    },
    drop() {
      disconnects.forEach(listener => listener());
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('PanelClient', () => {
  it('queues a command while connect fails, then sends it when the worker returns', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('console', { ...console, error: vi.fn() });
    vi.stubGlobal('chrome', {
      runtime: {
        connect: vi
          .fn()
          .mockImplementationOnce(() => {
            throw new Error('worker unavailable');
          })
          .mockImplementationOnce(() => port),
      },
    });
    const port = fakePort();
    const client = new PanelClient(7);
    client.send({ type: 'history', query: 'x' });
    expect(port.posted).toEqual([]);
    await vi.advanceTimersByTimeAsync(300);
    expect(port.posted).toEqual([{ type: 'history', query: 'x' }]);
    client.close();
  });

  it('reconnects after a worker restart and subscribes again with the last sequence number', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('console', { ...console, error: vi.fn() });
    const ports = [fakePort(), fakePort()];
    const opened: FakePort[] = [];
    vi.stubGlobal('chrome', {
      runtime: {
        connect: vi.fn(() => {
          const port = ports.shift()!;
          opened.push(port);
          return port;
        }),
      },
    });
    const client = new PanelClient(4);
    client.subscribe('c1');
    const first = opened[0]!;
    expect(first.posted[0]).toMatchObject({ type: 'subscribe', tabId: 4, conversationId: 'c1' });
    first.emit({ type: 'bound', conversationId: 'c1', seq: 12, tabId: 4 } as unknown as PanelEvent);
    first.drop();
    await vi.advanceTimersByTimeAsync(300);
    const second = opened[1]!;
    expect(second.posted[0]).toMatchObject({
      type: 'subscribe',
      tabId: 4,
      conversationId: 'c1',
      sinceSeq: 12,
    });
    client.close();
  });

  it('keeps sending to other listeners when one listener throws', () => {
    vi.stubGlobal('console', { ...console, error: vi.fn() });
    const port = fakePort();
    vi.stubGlobal('chrome', { runtime: { connect: vi.fn(() => port) } });
    const client = new PanelClient(1);
    const seen: string[] = [];
    client.onEvent(() => {
      throw new Error('boom');
    });
    client.onEvent(event => void seen.push(event.type));
    client.send({ type: 'history' });
    port.emit({ type: 'history', items: [], seq: 1, conversationId: null } as PanelEvent);
    expect(seen).toEqual(['history']);
    client.close();
  });
});
