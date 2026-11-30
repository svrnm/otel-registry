// Correctness checks for hand-written records. A check fails only on a definite answer:
// a registry, GitHub or a link that could not be reached never marks anything.
import { typeOf } from './ids.ts';
import type { Id } from './ids.ts';
import type { Instrumentation } from './resolve.ts';
import type { Lookup } from './registries.ts';
import { isSubdirectory, repoKey } from './facts.ts';
import type { Facts } from './facts.ts';

export type Check = 'duplicate' | 'package' | 'abandoned' | 'repo' | 'licence' | 'instruments' | 'links';
export interface Finding {
  file: string;
  check: Check;
  reason: string;
}
export type LinkStatus = 'ok' | 'dead' | 'unknown';

const written = (items: Instrumentation[]) => items.filter((i): i is Instrumentation & { file: string } => !!i.file);

/**
 * GitHub answers for a repository, not for a path inside it; a path that follows from our own id
 * (GitHub and Go ids) is checked as a link. A path a package registry reports is not: the registry
 * says whether the package exists, and stale metadata there must not hide it.
 */
const pathToCheck = (i: Instrumentation) => (i.repo && isSubdirectory(i.repo) && ['github', 'go'].includes(typeOf(i.id)) ? i.repo : undefined);

export function linksToCheck(items: Instrumentation[]): string[] {
  return [...new Set(written(items).flatMap((i) => [i.docs, pathToCheck(i)].filter((u): u is string => !!u)))];
}

const CONCURRENCY = 8;
const TIMEOUT_MS = 15_000;

export async function checkLinks(urls: string[], fetchImpl: typeof fetch = fetch): Promise<Map<string, LinkStatus>> {
  const result = new Map<string, LinkStatus>();
  const queue = [...urls];
  const worker = async () => {
    for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
      try {
        const res = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'user-agent': 'otel-registry link check' } });
        result.set(url, res.status < 400 ? 'ok' : res.status === 404 || res.status === 410 ? 'dead' : 'unknown');
      } catch {
        result.set(url, 'unknown');
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return result;
}

/** At most one finding per file; the first matching rule wins. */
export function runChecks(items: Instrumentation[], explorerIds: Set<Id>, lookup: Lookup, facts: Facts, links: Map<string, LinkStatus>): Finding[] {
  const findings: Finding[] = [];
  for (const i of written(items)) {
    const add = (check: Check, reason: string) => findings.push({ file: i.file, check, reason });
    const pkg = lookup.get(i.id);
    const known = pkg && pkg !== 'unknown' ? pkg : undefined;
    const key = repoKey(i.repo);
    const fact = key ? facts.get(key) : undefined;
    const repo = fact && fact !== 'unknown' ? fact : undefined;
    const target = lookup.get(i.instruments);

    if (explorerIds.has(i.id)) add('duplicate', 'the Ecosystem Explorer already lists this package');
    else if (known && !known.exists) add('package', `${i.id} no longer exists in its registry`);
    else if (known?.deprecated) add('abandoned', `${i.id} is deprecated or withdrawn in its registry`);
    else if (repo && !repo.exists) add('repo', `repository ${key} no longer exists`);
    else if (repo?.archived) add('abandoned', `repository ${key} is archived`);
    else if (typeOf(i.id) !== 'web' && repo && !i.license) add('licence', `no licence found for ${i.id}: none in its registry, none detected in ${key}, none declared`);
    else if (!i.self && target && target !== 'unknown' && !target.exists) add('instruments', `says it instruments ${i.instruments}, which does not exist`);
    else if (i.docs && links.get(i.docs) === 'dead') add('links', `docs link does not resolve: ${i.docs}`);
    else if (pathToCheck(i) && links.get(i.repo!) === 'dead') add('links', `repository path does not resolve: ${i.repo}`);
  }
  return findings;
}

/**
 * Per file, the checks that got no answer this run: from a registry, from GitHub or from a link.
 * A mark is carried over only while its own check is in this list, so that it clears as soon as
 * that check can be answered, whatever else about the record cannot be.
 */
export function unknownChecks(items: Instrumentation[], lookup: Lookup, facts: Facts, links: Map<string, LinkStatus>): Record<string, Check[]> {
  const definite = (url: string) => links.get(url) === 'ok' || links.get(url) === 'dead';
  const out: Record<string, Check[]> = {};
  for (const i of written(items)) {
    const key = repoKey(i.repo);
    const fact = key ? facts.get(key) : undefined;
    const noPackage = lookup.get(i.id) === 'unknown';
    const noRepo = !!key && (!fact || fact === 'unknown');
    const noTarget = !i.self && lookup.get(i.instruments) === 'unknown';
    const noLink = (!!i.docs && !definite(i.docs)) || (!!pathToCheck(i) && !definite(i.repo!));
    const checks: (Check | false)[] = [noPackage && 'package', (noPackage || noRepo) && 'abandoned', noRepo && 'repo', (noPackage || noRepo) && 'licence', noTarget && 'instruments', noLink && 'links'];
    if (checks.some(Boolean)) out[i.file] = checks.filter((c): c is Check => !!c);
  }
  return out;
}
