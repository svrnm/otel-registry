// What the page derives from an entry instead of the data repeating it: headings, rows,
// owners, whether something is an application. Imports only ids.ts, so the browser can use it.
import { languageOf, nameOf, pageOf, repoFromId, typeOf } from './ids.ts';
import type { Id } from './ids.ts';

interface EntryLike {
  instruments: Id;
  name?: string;
  language?: string;
  options: { package?: Id; tier?: string }[];
}

const TYPE_LABELS: Record<string, string> = {
  npm: 'npm', pypi: 'PyPI', gem: 'RubyGems', nuget: 'NuGet', maven: 'Maven', go: 'Go', crates: 'crates.io', hex: 'Hex', packagist: 'Packagist', cpan: 'CPAN', pub: 'pub.dev', github: 'GitHub', javaagent: 'Java agent', language: 'Language',
};

const LANGUAGE_NAMES: Record<string, string> = { cpp: 'C++', dotnet: '.NET', erlang: 'Erlang and Elixir', js: 'JavaScript', matlab: 'MATLAB', ocaml: 'OCaml', php: 'PHP' };
export const languageName = (code: string): string => LANGUAGE_NAMES[code] ?? code.charAt(0).toUpperCase() + code.slice(1);

/** The four kinds of support, in the order they are listed. */
export const TIER_NAMES: Record<string, string> = { native: 'Native', 'first-party': 'First party', otel: 'OpenTelemetry', 'third-party': 'Third party' };

export const typeLabel = (id: Id): string | undefined => TYPE_LABELS[typeOf(id)];

/** What an entry is called: a closed product's or a language's name, otherwise the id as its ecosystem writes it. */
export const heading = (e: EntryLike): string => e.name ?? (typeOf(e.instruments) === 'language' ? languageName(nameOf(e.instruments)) : nameOf(e.instruments));

/** The language of an entry: what the build read from GitHub for it, else what its package registry implies. */
export const languageFor = (e: { instruments: Id; language?: string }): string | undefined => e.language ?? languageOf(e.instruments);

/** A thing on GitHub or the web that emits telemetry itself is an application; packages are libraries. A language is its own kind. */
export function kindOf(e: EntryLike): 'application' | 'library' | 'language' {
  if (typeOf(e.instruments) === 'language') return 'language';
  return ['github', 'web'].includes(typeOf(e.instruments)) && e.options.some((o) => !o.package && o.tier === 'native') ? 'application' : 'library';
}

export function ownerOf(url: string | undefined): string | undefined {
  return url ? /^https?:\/\/github\.com\/([^/\s]+)\//i.exec(url)?.[1] : undefined;
}

// What a row says where there is no package to name: the entry itself is what you use.
const ITSELF: Record<string, string> = { github: 'This project', web: 'This project' };
const JAVA_AGENT = 'https://opentelemetry.io/docs/zero-code/java/agent/';

/**
 * One row of an entry: what to install, and where each link goes. A package's ecosystem is
 * named only where it is not the entry's, and each place is linked once: the label goes to
 * the package's page (its repository where it has no page), and the source is left out when
 * the label or the entry's name already goes there.
 */
export function rowOf(e: EntryLike, o: { package?: Id; tier?: string; repo?: string; docs?: string }) {
  const repo = o.repo ?? (o.package ? undefined : repoFromId(e.instruments));
  // A module of the Java agent is not something to install: the agent is. The module is where its source is.
  if (typeOf(o.package ?? e.instruments) === 'javaagent') {
    return { label: 'OpenTelemetry Java agent', isPackage: false, type: o.package ? `module ${nameOf(o.package)}` : undefined, href: JAVA_AGENT, docs: o.docs, source: repo };
  }
  const href = o.package ? (pageOf(o.package) ?? repo) : undefined;
  return {
    label: o.package ? nameOf(o.package) : o.tier === 'native' ? 'Built in' : (ITSELF[typeOf(e.instruments)] ?? 'This package'),
    isPackage: !!o.package,
    type: o.package && typeOf(o.package) !== typeOf(e.instruments) ? typeLabel(o.package) : undefined,
    href,
    docs: o.docs,
    source: repo === href || repo === pageOf(e.instruments) ? undefined : repo,
  };
}
