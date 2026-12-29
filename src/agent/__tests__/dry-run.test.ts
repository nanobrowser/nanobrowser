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

async function setup() {
  const c = await createConversation({ mode: 'ask' });
  await appendEntry(c.id, {
    type: 'message',
    message: { role: 'user', parts: [{ type: 'text', text: 'Buy the thing' }] },
  });
  const layer = new FakeLayer();
  const scripted = new ScriptedModel([
    { toolCalls: [{ name: 'snapshot', input: {}, id: 's' }] },
    { toolCalls: [{ name: 'click', input: { target: { ref: 'a1', role: 'button', name: 'Buy' } }, id: 'c' }] },
    { toolCalls: [{ name: 'done', input: { outcome: 'partial', summary: 'I would click Buy.' }, id: 'd' }] },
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
    dryRun: true,
  });
  return { loop, layer, c };
}

describe('dry run', () => {
  it('does not dispatch a page action and gives the model a preview line', async () => {
    const { loop, layer, c } = await setup();
    const end = await loop.run();
    expect(end).toMatchObject({ status: 'done', outcome: 'partial', summary: 'I would click Buy.' });
    expect(layer.calls.map(x => x.tool)).toEqual(['snapshot']);
    const results = [];
    for (const e of await activeBranch(c.id)) {
      if (e.type !== 'message' || e.message.role !== 'tool') continue;
      for (const p of e.message.parts) if (p.type === 'tool-result') results.push(p.text);
    }
    expect(results.find(t => t.includes('dry run'))).toContain('click button "Buy" [a1]');
  });

  it('describes dry run in the system prompt only when it is on', () => {
    expect(agentSystemPrompt({ dryRun: true })).toContain('## Dry run');
    expect(agentSystemPrompt({})).not.toContain('## Dry run');
  });
});
