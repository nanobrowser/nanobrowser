import { describe, expect, it } from 'vitest';
import { shouldPauseForInput } from '../input';

describe('pause on page input', () => {
  it('pauses only for trusted input and never while the agent is acting', () => {
    expect(shouldPauseForInput({ isTrusted: true }, false)).toBe(true);
    expect(shouldPauseForInput({ isTrusted: false }, false)).toBe(false);
    expect(shouldPauseForInput({ isTrusted: true }, true)).toBe(false);
    expect(shouldPauseForInput({}, false)).toBe(false);
  });
});
