// Turns records into instrumentations with everything settled: what each one instruments,
// where it lives, its licence and its tier. Pure: registry answers and GitHub facts are passed in.
import { nameOf, repoFromId, typeOf } from './ids.ts';
import type { Id } from './ids.ts';
import type { FileRecord, Tier } from './records.ts';
import type { ExplorerRecord } from './explorer.ts';
import type { Lookup, PackageInfo } from './registries.ts';
import { repoKey } from './facts.ts';
import type { Facts } from './facts.ts';

export interface Instrumentation {
  id: Id;
  /** Set for hand-written records, not for what the Ecosystem Explorer lists. */
  written?: true;
  /** Its own id when it instruments nothing else. */
  instruments: Id;
  self: boolean;
  /** Where `instruments` came from. */
  how: 'written' | 'declared' | 'explorer' | 'itself';
  tier: Tier;
  repo?: string;
  docs?: string;
  name?: string;
  license?: string;
}

/** GitHub orgs that hold OpenTelemetry-maintained code. PHP packages are published from read-only splits. */
export const OTEL_ORGS = ['open-telemetry', 'opentelemetry-php'];
// Namespaces only the OpenTelemetry project can publish under.
const OTEL_NAMESPACES: Record<string, RegExp> = { npm: /^@opentelemetry\//, nuget: /^OpenTelemetry\./, packagist: /^open-telemetry\//, javaagent: /./ };

const info = (lookup: Lookup, id: Id): PackageInfo | undefined => {
  const v = lookup.get(id);
  return v && v !== 'unknown' ? v : undefined;
};
const owner = (repo: string | undefined) => repoKey(repo)?.split('/')[0];
export const repoOf = (lookup: Lookup, id: Id): string | undefined => info(lookup, id)?.repo ?? repoFromId(id);
const isOtel = (id: Id, repo: string | undefined) => OTEL_ORGS.includes(owner(repo) ?? '') || !!OTEL_NAMESPACES[typeOf(id)]?.test(nameOf(id));

function instrumentsOf(f: FileRecord, lookup: Lookup): { instruments: Id; how: Instrumentation['how'] } {
  if (f.instruments) return { instruments: f.instruments, how: 'written' };
  const declared = info(lookup, f.id)?.declares?.[0];
  return declared ? { instruments: declared, how: 'declared' } : { instruments: f.id, how: 'itself' };
}

/** After the records themselves have been looked up: the ids they instrument, for the second pass. */
export function instrumentedIds(files: FileRecord[], explorer: ExplorerRecord[], lookup: Lookup): Id[] {
  const ids = [...files.map((f) => instrumentsOf(f, lookup).instruments).filter((id, i) => id !== files[i].id), ...explorer.flatMap((e) => (e.instruments ? [e.instruments] : []))];
  return [...new Set(ids)].sort();
}

export function resolve(files: FileRecord[], explorer: ExplorerRecord[], lookup: Lookup, facts: Facts): Instrumentation[] {
  const fromFiles = files.map((f): Instrumentation => {
    const { instruments, how } = instrumentsOf(f, lookup);
    const self = instruments === f.id;
    const repo = f.repo ?? repoOf(lookup, f.id);
    const fact = facts.get(repoKey(repo) ?? '');
    const license = f.license ?? info(lookup, f.id)?.license ?? (fact && fact !== 'unknown' ? fact.license : undefined);
    const sameOwner = !!owner(repo) && owner(repo) === owner(repoOf(lookup, instruments));
    const tier = f.tier ?? (isOtel(f.id, repo) ? 'otel' : self ? 'native' : sameOwner ? 'first-party' : 'third-party');
    return {
      id: f.id, written: true, instruments, self, how, tier,
      ...(repo ? { repo } : {}), ...(f.docs ? { docs: f.docs } : {}), ...(f.name ? { name: f.name } : {}), ...(license ? { license } : {}),
    };
  });
  const fromExplorer = explorer.map((e): Instrumentation => {
    const fact = facts.get(repoKey(e.repo) ?? '');
    const license = info(lookup, e.id)?.license ?? (fact && fact !== 'unknown' ? fact.license : undefined);
    return { id: e.id, instruments: e.instruments ?? e.id, self: !e.instruments, how: e.instruments ? 'explorer' : 'itself', tier: 'otel', repo: e.repo, ...(license ? { license } : {}) };
  });
  return [...fromFiles, ...fromExplorer].sort((a, b) => a.id.localeCompare(b.id));
}
