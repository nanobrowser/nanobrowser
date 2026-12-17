import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { ScriptedModel, resolveProfile } from '@src/llm';
import { activeBranch, appendEntry, createConversation } from '@src/store/conversations';
import { closeDb } from '@src/store/db';
import { AgentLoop } from '../loop';
import { toolsForRun } from '../tools';
import { FakeHost, FakeLayer } from '../testing/fake-layer';
import { agentSystemPrompt } from '../prompt';

afterEach(async () => {
  await closeDb();
  globalThis.indexedDB = new IDBFactory();
});

describe('single-tab mode', () => {
  it('refuses tab open, close and select calls, and lets reads run', async () => {
    const c = await createConversation({ mode: 'ask' });
    await appendEntry(c.id, {
      type: 'message',
      message: { role: 'user', parts: [{ type: 'text', text: 'Do it here' }] },
    });
    const layer = new FakeLayer();
    const scripted = new ScriptedModel([
      { toolCalls: [{ name: 'snapshot', input: {}, id: 's' }] },
      { toolCalls: [{ name: 'tabs', input: { action: 'open', url: 'https://example.com' }, id: 'o' }] },
      { toolCalls: [{ name: 'tabs', input: { action: 'list' }, id: 'l' }] },
      { toolCalls: [{ name: 'done', input: { outcome: 'partial', summary: 'Stayed put.' }, id: 'd' }] },
    ]);
    const loop = new AgentLoop({
      conversationId: c.id,
      runId: 'r1',
      model: {
        ref: { providerId: 'p', model: 'm' },
        chat: scripted.chat(),
        profile: resolveProfile({ kind: 'openai-compatible', modelName: 'm' }),
        reasoning: 'none',
      },
      system: 'sys',
      tools: toolsForRun({ disabled: ['hover'], vision: false }),
      layer,
      host: new FakeHost(),
      signal: new AbortController().signal,
      emit: () => undefined,
      turnCap: 100,
      singleTab: true,
    });
    const end = await loop.run();
    expect(end).toMatchObject({ status: 'done', outcome: 'partial' });
    // The refused open never reached the layer; the list in the next turn did.
    expect(layer.calls.map(x => x.tool)).toEqual(['snapshot', 'tabs']);
    const texts: string[] = [];
    for (const e of await activeBranch(c.id)) {
      if (e.type !== 'message' || e.message.role !== 'tool') continue;
      for (const p of e.message.parts) if (p.type === 'tool-result') texts.push(p.text);
    }
    expect(texts.find(t => t.startsWith('refused: single-tab mode'))).toContain('Do not open, close or switch tabs.');
  });

  it('describes single-tab mode in the system prompt only when it is on', () => {
    expect(agentSystemPrompt({ singleTab: true })).toContain('## Single-tab mode');
    expect(agentSystemPrompt({})).not.toContain('## Single-tab mode');
  });
});
