import { parse } from 'tldts';

export interface UrlKeys {
  readonly host: string;
  readonly domain: string;
  readonly hostOnly: boolean;
  readonly page: string;
}

export function urlKeys(raw: unknown): UrlKeys | undefined {
  if (typeof raw !== 'string') return undefined;
  let url: URL;
  try { url = new URL(raw); } catch { return undefined; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  const hostname = url.hostname.toLowerCase();
  // tldts guesses a domain for unknown suffixes. Only group hosts under a
  // listed suffix, excluding home.arpa because it names local network hosts.
  const suffix = parse(hostname, { allowPrivateDomains: true });
  const registered = (suffix.isIcann || suffix.isPrivate) && suffix.publicSuffix !== 'home.arpa'
    ? suffix.domain : null;
  // www can itself be a tenant (www.github.io) or a local hostname.
  const bare = registered && suffix.subdomain && hostname.startsWith('www.')
    ? hostname.slice(4) : hostname;
  const host = bare + (url.port ? `:${url.port}` : '');
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/$/, '') : url.pathname;
  // URL.hash alone cannot distinguish a trailing '#' from no fragment.
  const fragment = url.href.includes('#') ? url.hash : null;
  return Object.freeze({
    host, domain: registered ?? hostname, hostOnly: !registered,
    // Structured components prevent delimiter collisions. Preserve userinfo too:
    // only the explicitly specified normalization rules discard URL components.
    page: JSON.stringify([url.username, url.password, host, path, url.search, fragment]),
  });
}
