import { describe, expect, it } from 'vitest';
import { noProxyMatches, pacForProviders, proxyUrlFor, proxyUrlToPac } from '../proxy';

describe('provider proxy', () => {
  it('picks the proxy by scheme and falls back to ALL_PROXY', () => {
    const proxy = {
      httpProxy: 'http://127.0.0.1:8080',
      httpsProxy: 'http://127.0.0.1:8443',
      allProxy: 'socks5://127.0.0.1:1080',
    };
    expect(proxyUrlFor('https://api.openai.com/v1', proxy)).toBe('http://127.0.0.1:8443');
    expect(proxyUrlFor('http://api.example.com/v1', proxy)).toBe('http://127.0.0.1:8080');
    expect(proxyUrlFor('https://api.openai.com/v1', { allProxy: 'socks5://127.0.0.1:1080' })).toBe(
      'socks5://127.0.0.1:1080',
    );
    expect(proxyUrlFor('https://api.openai.com/v1')).toBeUndefined();
  });

  it('skips hosts that match NO_PROXY', () => {
    expect(noProxyMatches('api.openai.com', '443', 'localhost, .openai.com')).toBe(true);
    expect(noProxyMatches('api.openai.com', '443', 'api.openai.com:443')).toBe(true);
    expect(noProxyMatches('api.openai.com', '443', 'api.openai.com:8443')).toBe(false);
    expect(noProxyMatches('api.openai.com', '443', '*')).toBe(true);
    expect(
      proxyUrlFor('https://api.openai.com/v1', { allProxy: 'http://127.0.0.1:8080', noProxy: '.openai.com' }),
    ).toBeUndefined();
  });

  it('turns a provider into a PAC script and ignores local or unproxied ones', () => {
    const pac = pacForProviders([
      { baseUrl: 'https://api.openai.com/v1', proxy: { httpsProxy: 'http://127.0.0.1:8080' } },
      { baseUrl: 'http://localhost:11434', proxy: { allProxy: 'http://127.0.0.1:8080' } },
      { baseUrl: 'https://api.other.com', proxy: {} },
    ]);
    expect(pac?.hosts).toEqual(['api.openai.com']);
    expect(pac?.script).toContain('host === "api.openai.com"');
    expect(pac?.script).toContain('return "PROXY 127.0.0.1:8080"');
    expect(pac?.script).toContain('return "DIRECT"');
    expect(pacForProviders([{ baseUrl: 'https://api.other.com', proxy: {} }])).toBeUndefined();
    expect(proxyUrlToPac('socks5://127.0.0.1:1080')).toBe('SOCKS5 127.0.0.1:1080');
  });

  it('adds a NO_PROXY bypass condition', () => {
    const pac = pacForProviders([
      { baseUrl: 'https://api.openai.com/v1', proxy: { allProxy: 'http://127.0.0.1:8080', noProxy: '*.internal' } },
    ]);
    expect(pac?.script).toContain('shExpMatch(host, "*.internal")');
  });
});
