// Cloud OpenAI-compatible presets: base URL, key requirement, key page link, and cloud endpoint detection.
import { describe, expect, it } from 'vitest';
import { openAICompatibleBaseUrl } from '@src/llm';
import type { ProviderConfig } from '@src/store/settings';
import { wholeTestOnAdd } from '../model-test';
import { keyUrlOf, needsKey, PRESETS } from '../ProvidersSection';

describe('provider presets', () => {
  it('registers OpenDesign Go as an OpenAI-compatible cloud preset', () => {
    const preset = PRESETS.find(p => p.id === 'opendesign-go');
    expect(preset).toEqual({
      id: 'opendesign-go',
      label: 'OpenDesign Go',
      baseUrl: 'https://amr-link.open-design.ai/v1',
      keyUrl: 'https://go.open-design.ai/',
    });

    const provider: ProviderConfig = {
      id: 'preset-opendesign-go',
      kind: 'openai-compatible',
      name: preset!.label,
      baseUrl: preset!.baseUrl,
      models: [],
    };
    expect(needsKey(provider)).toBe(true);
    expect(keyUrlOf(provider)).toBe('https://go.open-design.ai/');
    expect(wholeTestOnAdd(provider)).toBe(true);
    expect(openAICompatibleBaseUrl(provider.kind, provider.baseUrl)).toBe('https://amr-link.open-design.ai/v1');
  });
});
