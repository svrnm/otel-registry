// Groups instrumentations into the list the page renders: one entry per instrumented thing,
// best option first. An entry carries facts only; names, labels, languages and links to
// registry pages follow from the ids and are derived where they are shown.
import { nameOf, repoFromId, typeOf } from './ids.ts';
import type { Id } from './ids.ts';
import { TIERS } from './records.ts';
import type { Tier } from './records.ts';
import { OTEL_ORGS, repoOf } from './resolve.ts';
import type { Instrumentation } from './resolve.ts';
import type { Lookup } from './registries.ts';
import { repoKey } from './facts.ts';
import type { CncfLevel } from './facts.ts';
import type { Finding } from './checks.ts';

export interface RegistryOption {
  /** Absent for native support: the option is the entry itself. */
  package?: Id;
  tier: Tier;
  repo?: string;
  docs?: string;
  license?: string;
}

export interface RegistryEntry {
  instruments: Id;
  /** Only closed products have one; everything else is called by its id. */
  name?: string;
  cncf?: CncfLevel;
  options: RegistryOption[];
}

const compare = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' });
/** What an entry sorts under: its name, or its id without type and npm scope marker. */
const sortKey = (e: RegistryEntry) => e.name ?? nameOf(e.instruments).replace(/^@/, '');

export function buildRegistry(items: Instrumentation[], lookup: Lookup, cncf: Map<string, CncfLevel>, findings: Finding[]): RegistryEntry[] {
  const hidden = new Set(findings.map((f) => f.file));
  const entries = new Map<Id, RegistryEntry>();

  for (const i of items) {
    if (i.file && hidden.has(i.file)) continue;
    let e = entries.get(i.instruments);
    if (!e) {
      const key = repoKey(repoOf(lookup, i.instruments));
      const org = key?.split('/')[0];
      // OpenTelemetry is itself a CNCF project; a badge on its own repositories would say nothing.
      const level = key && !OTEL_ORGS.includes(org!) ? (cncf.get(key) ?? cncf.get(org!)) : undefined;
      e = { instruments: i.instruments, ...(level ? { cncf: level } : {}), options: [] };
      entries.set(i.instruments, e);
    }
    if (i.name && typeOf(i.instruments) === 'web') e.name = i.name;
    e.options.push({
      ...(i.self ? {} : { package: i.id }),
      tier: i.tier,
      // Left out only where the entry's own id already gives it, as a GitHub id does.
      ...(i.repo && !(i.self && i.repo === repoFromId(i.instruments)) ? { repo: i.repo } : {}),
      ...(i.docs ? { docs: i.docs } : {}),
      ...(i.license ? { license: i.license } : {}),
    });
  }

  for (const e of entries.values()) {
    e.options.sort((a, b) => TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier) || compare(a.package ? nameOf(a.package) : '', b.package ? nameOf(b.package) : ''));
  }
  // Key order is part of the output: what is instrumented first, options last.
  return [...entries.values()]
    .map(({ instruments, name, cncf: level, options }) => ({ instruments, ...(name ? { name } : {}), ...(level ? { cncf: level } : {}), options }))
    .sort((a, b) => compare(sortKey(a), sortKey(b)) || compare(a.instruments, b.instruments));
}
