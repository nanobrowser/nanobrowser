// Per-provider proxy settings: the familiar HTTP_PROXY, HTTPS_PROXY, ALL_PROXY and NO_PROXY values as fields on a
// provider. The worker turns them into a PAC script so Chrome routes that provider's calls through the proxy.
export interface ProxyEnv {
  /** Proxy for http:// calls; falls back to ALL_PROXY. */
  httpProxy?: string;
  /** Proxy for https:// calls; falls back to ALL_PROXY. */
  httpsProxy?: string;
  /** Proxy for either scheme when the one for it is empty. */
  allProxy?: string;
  /** Comma- or space-separated hosts that skip the proxy: *, exact host, or suffix with a leading dot. */
  noProxy?: string;
}

/** Whether a host (and port) matches a NO_PROXY value. */
export function noProxyMatches(host: string, port: string, noProxy?: string): boolean {
  if (!noProxy?.trim()) return false;
  const lower = host.toLowerCase();
  for (const raw of noProxy.split(/[\s,]+/)) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    // host:port entries match only that port.
    const match = /^([^:]+):(\d+)$/.exec(entry);
    if (match) {
      if (match[2] === port && (lower === match[1] || lower.endsWith(`.${match[1]}`))) return true;
      continue;
    }
    if (entry.startsWith('.')) {
      if (lower === entry.slice(1) || lower.endsWith(entry)) return true;
    } else if (lower === entry || lower.endsWith(`.${entry}`)) {
      return true;
    }
  }
  return false;
}

/** The proxy URL for a target URL, or undefined when it goes direct. */
export function proxyUrlFor(targetUrl: string, proxy?: ProxyEnv): string | undefined {
  if (!proxy) return undefined;
  let url: URL;
  try {
    url = new URL(targetUrl);
  } catch {
    return undefined;
  }
  if (noProxyMatches(url.hostname, url.port || (url.protocol === 'https:' ? '443' : '80'), proxy.noProxy)) {
    return undefined;
  }
  const chosen = url.protocol === 'https:' ? proxy.httpsProxy || proxy.allProxy : proxy.httpProxy || proxy.allProxy;
  const value = chosen?.trim();
  return value ? value : undefined;
}

/** A proxy URL as a PAC return value, e.g. "PROXY 127.0.0.1:8080" or "SOCKS5 127.0.0.1:1080". */
export function proxyUrlToPac(proxyUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(proxyUrl);
  } catch {
    return null;
  }
  const socks = url.protocol === 'socks:' || url.protocol === 'socks5:' || url.protocol === 'socks5h:';
  const port = url.port || (url.protocol === 'https:' ? '443' : socks ? '1080' : '80');
  return `${socks ? 'SOCKS5' : 'PROXY'} ${url.hostname}:${port}`;
}

function isLocal(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function bypassCondition(entry: string): string {
  if (entry === '*') return 'true';
  if (entry.startsWith('.') || entry.startsWith('*.')) {
    const suffix = entry.replace(/^\*\.|^\./, '');
    return `(host === ${JSON.stringify(suffix)} || shExpMatch(host, ${JSON.stringify(`*.${suffix}`)}))`;
  }
  return `host === ${JSON.stringify(entry)}`;
}

/**
 * A PAC script with one route per provider that has a base URL and a proxy. Returns undefined when no provider routes
 * through a proxy. NO_PROXY entries on a provider skip the proxy for that provider's host.
 */
export function pacForProviders(
  providers: Array<{ baseUrl?: string; proxy?: ProxyEnv }>,
): { script: string; hosts: string[] } | undefined {
  const rules: Array<{ host: string; pac: string; noProxy: string[] }> = [];
  for (const provider of providers) {
    if (!provider.baseUrl || !provider.proxy) continue;
    let url: URL;
    try {
      url = new URL(
        /^[a-z][a-z0-9+.-]*:\/\//i.test(provider.baseUrl) ? provider.baseUrl : `https://${provider.baseUrl}`,
      );
    } catch {
      continue;
    }
    if (isLocal(url.hostname)) continue;
    const chosen = proxyUrlFor(url.href, provider.proxy);
    if (!chosen) continue;
    const pac = proxyUrlToPac(chosen);
    if (!pac) continue;
    const noProxy = (provider.proxy.noProxy ?? '')
      .split(/[\s,]+/)
      .map(s => s.trim().toLowerCase())
      .filter(Boolean);
    rules.push({ host: url.hostname.toLowerCase(), pac, noProxy });
  }
  if (!rules.length) return undefined;
  const lines = ['function FindProxyForURL(url, host) {'];
  for (const rule of rules) {
    const hostCheck = `host === ${JSON.stringify(rule.host)}`;
    const bypass = rule.noProxy.map(bypassCondition);
    const condition = bypass.length ? `(${hostCheck} && !(${bypass.join(' || ')}))` : hostCheck;
    lines.push(`  if (${condition}) return ${JSON.stringify(rule.pac)};`);
  }
  lines.push('  return "DIRECT";', '}');
  return { script: lines.join('\n'), hosts: rules.map(r => r.host) };
}
