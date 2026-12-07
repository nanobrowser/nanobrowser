// The card's address field decisions, kept out of the component so a unit test can hold them: which placeholder a
// kind's field shows, and when a "My own system" card with no address says turns would still go to the vendor.
import { describe, expect, it } from 'vitest';
import { baseUrlPlaceholder, needsOwnAddressNotice } from '../ProvidersSection';

describe('a provider card address field', () => {
  it('shows the region for Bedrock, not an address', () => {
    expect(baseUrlPlaceholder('bedrock')).toBe('us-east-1');
  });

  it("shows the address the kind's API lives at, or a generic one", () => {
    expect(baseUrlPlaceholder('ollama', 'http://localhost:11434/v1')).toBe('http://localhost:11434/v1');
    expect(baseUrlPlaceholder('lmstudio', 'http://localhost:1234/v1')).toBe('http://localhost:1234/v1');
    expect(baseUrlPlaceholder('openai-compatible')).toBe('http://localhost:8000/v1');
    expect(baseUrlPlaceholder('openai-compatible', 'http://box:9000/v1')).toBe('http://box:9000/v1');
  });
});

describe('the "no address yet" notice', () => {
  it('shows when My own system is chosen with nothing typed', () => {
    expect(needsOwnAddressNotice(true, undefined)).toBe(true);
    expect(needsOwnAddressNotice(true, '')).toBe(true);
    expect(needsOwnAddressNotice(true, '   ')).toBe(true);
  });

  it("stays away when an address is typed or the vendor's API is chosen", () => {
    expect(needsOwnAddressNotice(true, '192.168.1.185:8080')).toBe(false);
    expect(needsOwnAddressNotice(false, undefined)).toBe(false);
    expect(needsOwnAddressNotice(false, 'https://gw.example.com')).toBe(false);
  });
});
