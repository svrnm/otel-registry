// What the page derives from an entry instead of the data repeating it: headings, labels,
// owners, whether something is an application. Imports only ids.ts, so the browser can use it.
import { nameOf, typeOf } from './ids.ts';
import type { Id } from './ids.ts';

interface EntryLike {
  instruments: Id;
  name?: string;
  options: { package?: Id; tier?: string }[];
}

const TYPE_LABELS: Record<string, string> = {
  npm: 'npm', pypi: 'PyPI', gem: 'RubyGems', nuget: 'NuGet', maven: 'Maven', go: 'Go', crates: 'crates.io', hex: 'Hex', packagist: 'Packagist', github: 'GitHub', javaagent: 'Java agent',
};

export const typeLabel = (id: Id): string | undefined => TYPE_LABELS[typeOf(id)];

/** The card heading: a closed product's name, otherwise the id as its ecosystem writes it. */
export const heading = (e: EntryLike): string => e.name ?? nameOf(e.instruments);

/** A thing on GitHub or the web that emits telemetry itself is an application; packages are libraries. */
export function kindOf(e: EntryLike): 'application' | 'library' {
  return ['github', 'web'].includes(typeOf(e.instruments)) && e.options.some((o) => !o.package && o.tier === 'native') ? 'application' : 'library';
}

export const optionLabel = (o: { package?: Id }): string => (o.package ? nameOf(o.package) : 'Built in');

export function ownerOf(url: string | undefined): string | undefined {
  return url ? /^https?:\/\/github\.com\/([^/\s]+)\//i.exec(url)?.[1] : undefined;
}
