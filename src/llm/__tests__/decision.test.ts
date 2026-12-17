import { describe, expect, it } from 'vitest';
import { ScriptedModel } from '../scripted';
import { decisionShouldFinish } from '../decision';

describe('the decision model finish check', () => {
  it('returns true for YES and false for NO', async () => {
    const yes = new ScriptedModel([{ text: 'YES' }]);
    expect(await decisionShouldFinish(yes.chat(), 'task and evidence')).toBe(true);
    const no = new ScriptedModel([{ text: 'No, more steps remain.' }]);
    expect(await decisionShouldFinish(no.chat(), 'task and evidence')).toBe(false);
  });

  it('returns false for an empty state', async () => {
    const model = new ScriptedModel([{ text: 'YES' }]);
    expect(await decisionShouldFinish(model.chat(), '   ')).toBe(false);
  });
});
