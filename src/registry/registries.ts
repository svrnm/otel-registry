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
  /** Its own description and keywords, as one line. Words to search by; never shown, never checked. */
  about?: string;
}
/** 'unknown' means the registry gave no answer. A build does not go on with one: see unanswered(). */
export type Lookup = Map<Id, PackageInfo | 'unknown'>;

/** One https link for the ways registries spell a GitHub repository; undefined for anything else. */
export function toGithub(url: string | undefined | null): string | undefined {
  if (!url) return undefined;
  const m = /(?:^|[/@.])github\.com[/:]([^/\s]+)\/([^/\s#?]+?)(?:\.git)?(\/[^\s#?]*)?(?:[#?].*)?$/i.exec(url.trim()) ?? /^github:([^/\s]+)\/([^/\s#?]+?)(?:\.git)?()$/i.exec(url.trim());
  // github.com/sponsors/alice and the like are pages of GitHub itself, not somebody's repository.
  if (!m || NOT_OWNERS.includes(m[1].toLowerCase())) return undefined;
  const rest = (m[3] ?? '').replace(/\/+$/, '');
  return `https://github.com/${m[1]}/${m[2]}${rest}`;
}

const NOT_OWNERS = ['sponsors', 'orgs', 'users', 'apps', 'marketplace', 'topics', 'features', 'about', 'settings'];
// Among the links a registry lists, the ones that say where the source is, then the project's home.
const repoAmong = (links: [string, string][]) =>
  [/source|repo|code|github/i, /home|project/i].flatMap((wanted) => links.filter(([k]) => wanted.test(k))).map(([, v]) => toGithub(v)).find(Boolean);

const said = (...texts: unknown[]) =>
  texts.flat().filter((t): t is string => typeof t === 'string' && !!t.trim()).join(' ').replace(/\s+/g, ' ').trim().slice(0, 240) || undefined;

const first = <T>(xs: T[] | undefined | null): T | undefined => (Array.isArray(xs) ? xs[0] : undefined);
const pypiName = (requirement: string) => requirement.split(/[\s<>=!~;\[(]/)[0].toLowerCase().replace(/[._-]+/g, '-');
const clean = (info: PackageInfo): PackageInfo => Object.fromEntries(Object.entries(info).filter(([, v]) => v !== undefined && v !== false && v !== '' && !(Array.isArray(v) && !v.length))) as PackageInfo;

const PARSERS: Record<string, (j: any) => PackageInfo> = {
  npm: (j) => {
    const repo = toGithub(typeof j.repository === 'string' ? j.repository : j.repository?.url);
    const dir = j.repository?.directory;
    return { exists: true, repo: repo && dir ? `${repo}/tree/HEAD/${dir}` : repo, license: typeof j.license === 'string' ? j.license : undefined, deprecated: !!j.deprecated, about: said(j.description, j.keywords) };
  },
  pypi: (j) => {
    const i = j.info ?? {};
    const preferred = repoAmong(Object.entries((i.project_urls ?? {}) as Record<string, string>));
    const license = i.license_expression || (typeof i.license === 'string' && i.license.length < 40 ? i.license : undefined);
    const declares = ((i.requires_dist ?? []) as string[]).filter((r) => /extra\s*==\s*['"]instruments['"]/.test(r)).map((r) => `pypi:${pypiName(r)}` as Id);
    return { exists: true, repo: preferred ?? toGithub(i.home_page), license: license || undefined, deprecated: i.yanked === true, declares: [...new Set(declares)], about: said(i.summary, i.keywords) };
  },
  gem: (j) => ({ exists: true, repo: toGithub(j.source_code_uri) ?? toGithub(j.homepage_uri), license: first<string>(j.licenses), about: said(j.info) }),
  hex: (j) => {
    const repo = repoAmong(Object.entries((j.meta?.links ?? {}) as Record<string, string>));
    return { exists: true, repo, license: first<string>(j.meta?.licenses), deprecated: !!j.retirements && Object.keys(j.retirements).length > 0 && !j.latest_stable_version, about: said(j.meta?.description) };
  },
  crates: (j) => ({ exists: true, repo: toGithub(j.crate?.repository), license: first<any>(j.versions)?.license, about: said(j.crate?.description, j.crate?.keywords) }),
  packagist: (j) => {
    const p = first<any>(Object.values(j.packages ?? {})[0] as any[]) ?? {};
    return { exists: true, repo: toGithub(p.source?.url), license: first<string>(p.license), deprecated: !!p.abandoned, about: said(p.description, p.keywords) };
  },
  // "backpan": every release has been deleted from CPAN, and only the archive still has it.
  cpan: (j) => ({ exists: true, repo: toGithub(j.resources?.repository?.web ?? j.resources?.repository?.url), license: CPAN_LICENSES[first<string>(j.license) ?? ''], deprecated: j.status === 'backpan', about: said(j.abstract) }),
  pub: (j) => {
    const p = j.latest?.pubspec ?? {};
    // pub.dev does not say the licence in this answer; GitHub is asked, as for any repository.
    return { exists: true, repo: toGithub(p.repository) ?? toGithub(p.homepage), deprecated: !!j.isDiscontinued, about: said(p.description, p.topics) };
  },
  nuget: (j) => {
    // The newest version that is listed speaks for the package: an unlisted preview on top of
    // it says nothing. With no listed version left on the newest page, the package is withdrawn.
    const all: any[] = (j.items?.[j.items.length - 1]?.items ?? []).map((i: any) => i.catalogEntry ?? {});
    const e = all.findLast((v) => v.listed !== false);
    const any = e ?? all.at(-1) ?? {};
    return { exists: true, repo: toGithub(any.projectUrl), license: any.licenseExpression || undefined, deprecated: !e || !!e.deprecation, about: said(any.description, any.tags) };
  },
};

// CPAN names licences its own way. One that is not listed here is left to what GitHub detects.
const CPAN_LICENSES: Record<string, string> = { perl_5: 'Artistic-1.0-Perl OR GPL-1.0-or-later', mit: 'MIT' };

export function parsePackage(type: string, json: unknown): PackageInfo {
  return clean(PARSERS[type](json));
}

/** What a Maven POM says: the repository named under <scm>, and its description. */
export function parsePom(xml: string): PackageInfo {
  const scm = /<scm>([\s\S]*?)<\/scm>/.exec(xml)?.[1] ?? '';
  // A module of a larger build may name its own folder, in whatever form its build tool writes.
  const repo = [...scm.matchAll(/<(?:url|connection|developerConnection)>([^<]+)</g)].map((m) => toGithub(m[1])?.split('/').slice(0, 5).join('/')).find(Boolean);
  return clean({ exists: true, repo, about: said(/<description>([^<]+)/.exec(xml)?.[1]) });
}

const ENDPOINTS: Record<string, (name: string) => string> = {
  npm: (n) => `https://registry.npmjs.org/${n.replace('/', '%2F')}/latest`,
  pypi: (n) => `https://pypi.org/pypi/${n}/json`,
  gem: (n) => `https://rubygems.org/api/v1/gems/${n}.json`,
  hex: (n) => `https://hex.pm/api/packages/${n}`,
  crates: (n) => `https://crates.io/api/v1/crates/${n}`,
  packagist: (n) => `https://repo.packagist.org/p2/${n}.json`,
  nuget: (n) => `https://api.nuget.org/v3/registration5-gz-semver2/${n.toLowerCase()}/index.json`,
  cpan: (n) => `https://fastapi.metacpan.org/v1/release/${n}`,
  pub: (n) => `https://pub.dev/api/packages/${n}`,
  // Maven Central has no metadata API: the artifact's metadata file proves it exists and names
  // the newest release, whose POM is then read (see ask).
  maven: (n) => { const [group, artifact] = n.split(':'); return `https://repo1.maven.org/maven2/${group.replace(/\./g, '/')}/${artifact}/maven-metadata.xml`; },
};

export const endpoint = (id: Id): string | undefined => ENDPOINTS[typeOf(id)]?.(nameOf(id));

const CONCURRENCY = 8;
const TIMEOUT_MS = 20_000;
const TRIES = 3;

async function ask(id: Id, fetchImpl: typeof fetch, retryMs: number): Promise<PackageInfo | 'unknown'> {
  const url = endpoint(id);
  // No registry to ask (Go, GitHub, a closed product, an agent module, a language): nothing
  // can be wrong, and where the id gives the repository away, that is all there is to know.
  if (!url) return clean({ exists: true, repo: repoFromId(id) });
  const get = (u: string) => fetchImpl(u, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'user-agent': 'otel-registry', accept: 'application/json' } });
  const once = async (): Promise<PackageInfo | 'unknown'> => {
    try {
      const res = await get(url);
      if (res.status === 404) return { exists: false };
      if (!res.ok) return 'unknown';
      if (typeOf(id) === 'maven') {
        const meta = await res.text();
        const version = /<release>([^<]+)/.exec(meta)?.[1] ?? /<latest>([^<]+)/.exec(meta)?.[1];
        if (!version) return { exists: true };
        const pom = await get(url.replace('maven-metadata.xml', `${version}/${nameOf(id).split(':')[1]}-${version}.pom`));
        // ponytail: a POM that inherits its <scm> from a parent says nothing here, and parents
        // are not followed. Such a record states `repo` itself; follow parents if that gets common.
        return pom.ok ? parsePom(await pom.text()) : pom.status === 404 ? { exists: true } : 'unknown';
      }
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
  };
  // A busy registry or a dropped connection gets another try before the lookup counts as unanswered.
  for (let attempt = 1; ; attempt++) {
    const answer = await once();
    if (answer !== 'unknown' || attempt === TRIES) return answer;
    await new Promise((r) => setTimeout(r, retryMs * attempt));
  }
}

export async function lookupAll(ids: Id[], fetchImpl: typeof fetch = fetch, retryMs = 800): Promise<Lookup> {
  const result: Lookup = new Map();
  const queue = [...new Set(ids)];
  const worker = async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) result.set(id, await ask(id, fetchImpl, retryMs));
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return result;
}

/** The lookups that got no answer even after retrying. Nothing may be published from a guess about them. */
export const unanswered = (lookup: Lookup): Id[] => [...lookup].filter(([, v]) => v === 'unknown').map(([id]) => id).sort();

/**
 * A registry that reports many of its packages missing in one run has more likely moved its
 * API than lost them. Per registry: at least five missing, and more than a fifth of what was asked.
 */
export function tooManyMissing(lookup: Lookup): string[] {
  const asked: Record<string, number> = {};
  const missing: Record<string, number> = {};
  for (const [id, v] of lookup) {
    asked[typeOf(id)] = (asked[typeOf(id)] ?? 0) + 1;
    if (v !== 'unknown' && !v.exists) missing[typeOf(id)] = (missing[typeOf(id)] ?? 0) + 1;
  }
  return Object.keys(missing)
    .filter((t) => missing[t] >= 5 && missing[t] * 5 > asked[t])
    .map((t) => `${missing[t]} of ${asked[t]} ${t} packages are reported missing at once`);
}
