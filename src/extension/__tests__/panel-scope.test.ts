import { describe, expect, it } from 'vitest';
import { mergeSettings } from '../../store/settings';
import { panelConversation } from '../panel-scope';

describe('panelConversation', () => {
  it('binds a global panel to the last conversation, not to the tab', () => {
    expect(panelConversation('global', undefined, 'g1', 't1')).toBe('g1');
    expect(panelConversation('global', undefined, null, 't1')).toBeNull();
  });

  it('binds a tab panel to its tab’s conversation', () => {
    expect(panelConversation('tab', undefined, 'g1', 't1')).toBe('t1');
    expect(panelConversation('tab', undefined, 'g1', null)).toBeNull();
  });

  it('treats the first subscribe’s null as what the scope shows, not as an empty chat', () => {
    expect(panelConversation('global', null, 'g1', 't1')).toBe('g1');
    expect(panelConversation('tab', null, 'g1', 't1')).toBe('t1');
  });

  it('honours a conversation the panel asks for', () => {
    expect(panelConversation('global', 'chosen', 'g1', 't1')).toBe('chosen');
    expect(panelConversation('tab', 'chosen', null, 't1')).toBe('chosen');
  });
});

describe('the conversation scope setting', () => {
  it('defaults to one conversation for all tabs', () => {
    expect(mergeSettings(undefined).conversationScope).toBe('global');
    expect(mergeSettings({ conversationScope: 'tab' }).conversationScope).toBe('tab');
  });
});
