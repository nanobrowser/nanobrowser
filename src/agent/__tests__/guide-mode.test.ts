import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { ScriptedModel, resolveProfile } from '@src/llm';
import type { ScriptedReply } from '@src/llm';
import { activeBranch, appendEntry, createConversation } from '@src/store/conversations';
import { closeDb } from '@src/store/db';
import { AgentLoop } from '../loop';
import { toolsForRun } from '../tools';
import { FakeHost, FakeLayer } from '../testing/fake-layer';
import { describeAction } from '../describe';
import { agentSystemPrompt } from '../prompt';

afterEach(async () => {
  await closeDb();
  globalThis.indexedDB = new IDBFactory();
});

async function run(script: ScriptedReply[], guide: (call: { toolName: string }) => Promise<string>) {
  const c = await createConversation({ mode: 'ask' });
  await appendEntry(c.id, {
    type: 'message',
    message: { role: 'user', parts: [{ type: 'text', text: 'Sign in' }] },
  });
  const layer = new FakeLayer();
  const scripted = new ScriptedModel(script);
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
    guide: guide as never,
  });
  const end = await loop.run();
  const results: Record<string, string> = {};
  for (const e of await activeBranch(c.id)) {
    if (e.type !== 'message' || e.message.role !== 'tool') continue;
    for (const p of e.message.parts) if (p.type === 'tool-result') results[p.toolCallId] = p.text;
  }
  return { end, layer, results };
}

describe('guide-only mode', () => {
  it('does not dispatch a page action and shows the step instead', async () => {
    const shown: string[] = [];
    const { end, layer, results } = await run(
      [
        { toolCalls: [{ name: 'snapshot', input: {}, id: 's' }] },
        { toolCalls: [{ name: 'click', input: { target: { ref: 'a1' } }, id: 'c' }] },
        { toolCalls: [{ name: 'done', input: { outcome: 'partial', summary: 'Click Sign in.' }, id: 'd' }] },
      ],
      async call => {
        shown.push(call.toolName);
        return 'guide mode: nothing was dispatched. The step is: click [a1].';
      },
    );
    expect(end).toMatchObject({ status: 'done', outcome: 'partial', summary: 'Click Sign in.' });
    expect(shown).toEqual(['click']);
    // The read ran; the click never reached the layer.
    expect(layer.calls.map(c => c.tool)).toEqual(['snapshot']);
    expect(results.c).toContain('nothing was dispatched');
  });

  it('still lets a read tool run and a plain-text end close the run', async () => {
    const { end, layer } = await run(
      [{ toolCalls: [{ name: 'snapshot', input: {}, id: 's' }] }, { text: 'Done reading.' }],
      async () => '',
    );
    expect(end).toMatchObject({ status: 'done', outcome: 'success' });
    expect(layer.calls.map(c => c.tool)).toEqual(['snapshot']);
  });
});

describe('describeAction', () => {
  it('names the tool, its target and its value', () => {
    expect(describeAction('click', { target: { ref: 'a1', role: 'button', name: 'Sign in' } })).toBe(
      'click button "Sign in" [a1]',
    );
    expect(describeAction('set', { target: { ref: 'b2', role: 'textbox', name: 'Email' }, value: 'a@b.c' })).toBe(
      'set textbox "Email" [b2] to "a@b.c"',
    );
    expect(describeAction('navigate', { url: 'https://example.com' })).toBe('go to https://example.com');
    expect(describeAction('navigate', { action: 'back' })).toBe('go back');
    expect(describeAction('fill_form', { fields: [{}, {}], submit: true })).toBe('fill 2 fields and submit the form');
    expect(describeAction('scroll', { by: { pages: -1 } })).toBe('scroll up 1 page(s)');
  });
});

describe('the system prompt', () => {
  it('describes guide-only mode only when it is on', () => {
    expect(agentSystemPrompt({ guideMode: true })).toContain('## Guide-only mode');
    expect(agentSystemPrompt({})).not.toContain('## Guide-only mode');
  });
});
