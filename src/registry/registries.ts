// What a package's own registry says about it: where its source is, its licence, whether it
// has been withdrawn, and (PyPI only) what it declares that it instruments.
// Nothing here is stored; it is asked at build time.
import { nameOf, repoFromId, typeOf } from './ids.ts';
import type { Id } from './ids.ts';

export interface PackageInfo {
  exists: boolean;
  repo?: string;
  license?: string;
  deprecated?: boolean;
  declares?: Id[];
}
/** 'unknown' means the registry gave no definite answer, or the type has no registry to ask. */
export type Lookup = Map<Id, PackageInfo | 'unknown'>;

/** One https link for the ways registries spell a GitHub repository; undefined for anything else. */
export function toGithub(url: string | undefined | null): string | undefined {
  if (!url) return undefined;
  const m = /github\.com[/:]([^/\s]+)\/([^/\s#?]+?)(?:\.git)?(\/[^\s#?]*)?(?:[#?].*)?$/i.exec(url.trim()) ?? /^github:([^/\s]+)\/([^/\s#?]+?)(?:\.git)?()$/i.exec(url.trim());
  if (!m) return undefined;
  const rest = (m[3] ?? '').replace(/\/+$/, '');
  return `https://github.com/${m[1]}/${m[2]}${rest}`;
}

const first = <T>(xs: T[] | undefined | null): T | undefined => (Array.isArray(xs) ? xs[0] : undefined);
const pypiName = (requirement: string) => requirement.split(/[\s<>=!~;\[(]/)[0].toLowerCase().replace(/[._-]+/g, '-');
const clean = (info: PackageInfo): PackageInfo => Object.fromEntries(Object.entries(info).filter(([, v]) => v !== undefined && v !== false && v !== '' && !(Array.isArray(v) && !v.length))) as PackageInfo;

const PARSERS: Record<string, (j: any) => PackageInfo> = {
  npm: (j) => {
    const repo = toGithub(typeof j.repository === 'string' ? j.repository : j.repository?.url);
    const dir = j.repository?.directory;
    return { exists: true, repo: repo && dir ? `${repo}/tree/HEAD/${dir}` : repo, license: typeof j.license === 'string' ? j.license : undefined, deprecated: !!j.deprecated };
  },
  pypi: (j) => {
    const i = j.info ?? {};
    const urls = Object.entries((i.project_urls ?? {}) as Record<string, string>);
    const preferred = urls.filter(([k]) => /source|repo|code|github/i.test(k)).concat(urls).map(([, v]) => toGithub(v)).find(Boolean);
    const license = i.license_expression || (typeof i.license === 'string' && i.license.length < 40 ? i.license : undefined);
    const declares = ((i.requires_dist ?? []) as string[]).filter((r) => /extra\s*==\s*['"]instruments['"]/.test(r)).map((r) => `pypi:${pypiName(r)}` as Id);
    return { exists: true, repo: preferred ?? toGithub(i.home_page), license: license || undefined, deprecated: i.yanked === true, declares: [...new Set(declares)] };
  },
  gem: (j) => ({ exists: true, repo: toGithub(j.source_code_uri) ?? toGithub(j.homepage_uri), license: first<string>(j.licenses) }),
  hex: (j) => {
    const links = Object.entries((j.meta?.links ?? {}) as Record<string, string>);
    const repo = links.filter(([k]) => /github|source|repo/i.test(k)).concat(links).map(([, v]) => toGithub(v)).find(Boolean);
    return { exists: true, repo, license: first<string>(j.meta?.licenses), deprecated: !!j.retirements && Object.keys(j.retirements).length > 0 && !j.latest_stable_version };
  },
  crates: (j) => ({ exists: true, repo: toGithub(j.crate?.repository), license: first<any>(j.versions)?.license }),
  packagist: (j) => {
    const p = first<any>(Object.values(j.packages ?? {})[0] as any[]) ?? {};
    return { exists: true, repo: toGithub(p.source?.url), license: first<string>(p.license), deprecated: !!p.abandoned };
  },
  nuget: (j) => {
    const page = j.items?.[j.items.length - 1];
    const e = page?.items?.[page.items.length - 1]?.catalogEntry ?? {};
    return { exists: true, repo: toGithub(e.projectUrl), license: e.licenseExpression || undefined, deprecated: !!e.deprecation || e.listed === false };
  },
};

export function parsePackage(type: string, json: unknown): PackageInfo {
  return clean(PARSERS[type](json));
}

const ENDPOINTS: Record<string, (name: string) => string> = {
  npm: (n) => `https://registry.npmjs.org/${n.replace('/', '%2F')}/latest`,
  pypi: (n) => `https://pypi.org/pypi/${n}/json`,
  gem: (n) => `https://rubygems.org/api/v1/gems/${n}.json`,
  hex: (n) => `https://hex.pm/api/packages/${n}`,
  crates: (n) => `https://crates.io/api/v1/crates/${n}`,
  packagist: (n) => `https://repo.packagist.org/p2/${n}.json`,
  nuget: (n) => `https://api.nuget.org/v3/registration5-gz-semver2/${n.toLowerCase()}/index.json`,
  // Maven Central has no metadata API worth the name; the artifact's metadata file proves it exists.
  maven: (n) => { const [group, artifact] = n.split(':'); return `https://repo1.maven.org/maven2/${group.replace(/\./g, '/')}/${artifact}/maven-metadata.xml`; },
};

export const endpoint = (id: Id): string | undefined => ENDPOINTS[typeOf(id)]?.(nameOf(id));

const CONCURRENCY = 8;
const TIMEOUT_MS = 20_000;

async function ask(id: Id, fetchImpl: typeof fetch): Promise<PackageInfo | 'unknown'> {
  const url = endpoint(id);
  if (!url) {
    const repo = repoFromId(id);
    return repo ? { exists: true, repo } : 'unknown';
  }
  const get = (u: string) => fetchImpl(u, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'user-agent': 'otel-registry', accept: 'application/json' } });
  try {
    const res = await get(url);
    if (res.status === 404) return { exists: false };
    if (!res.ok) return 'unknown';
    if (typeOf(id) === 'maven') return { exists: true };
    let json = await res.json();
    // NuGet lists versions in pages and inlines only some of them.
    const last = typeOf(id) === 'nuget' ? json.items?.[json.items.length - 1] : undefined;
    if (last && !last.items && last['@id']) {
      const page = await get(last['@id']);
      if (!page.ok) return 'unknown';
      json = { items: [await page.json()] };
    }
    return parsePackage(typeOf(id), json);
  } catch {
    return 'unknown';
  }
}

/** Asks each id's registry once. A failure to get an answer is 'unknown', never "gone". */
export async function lookupAll(ids: Id[], fetchImpl: typeof fetch = fetch): Promise<Lookup> {
  const result: Lookup = new Map();
  const queue = [...new Set(ids)];
  const worker = async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) result.set(id, await ask(id, fetchImpl));
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return result;
}
