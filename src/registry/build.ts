// CLI: reads data/, the Ecosystem Explorer, the package registries, GitHub and the CNCF
// landscape, and writes the registry the page renders plus a report of check findings.
//
//   node src/registry/build.ts [--data data] [--explorer <ecosystem-registry dir>]
//        [--out public/registry.json] [--report report.json]
//        [--baseline <tracking issue body>] [--changed <file>...]
//
// Exit codes: 0 ok; 1 invalid files or an unreachable source; 2 a --changed file has a finding
// that the tracking issue (--baseline) does not already list.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { loadRecords } from './records.ts';
import { applyExplorerMap, fetchExplorer, readExplorer, readExplorerMap } from './explorer.ts';
import { lookupAll, tooManyMissing, unanswered } from './registries.ts';
import type { Lookup } from './registries.ts';
import { instrumentedIds, repoOf, resolve } from './resolve.ts';
import { fetchFacts, fetchLandscape, repoKey } from './facts.ts';
import type { CncfLevel } from './facts.ts';
import { checkLinks, linksToCheck, runChecks, unknownChecks } from './checks.ts';
import type { LinkStatus } from './checks.ts';
import { buildRegistry } from './merge.ts';
import { parseIssue } from './lifecycle.ts';
import { languageOf } from './ids.ts';
import type { Id } from './ids.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    data: { type: 'string', default: 'data' },
    explorer: { type: 'string' },
    out: { type: 'string', default: 'public/registry.json' },
    report: { type: 'string', default: 'report.json' },
    baseline: { type: 'string' },
    changed: { type: 'boolean', default: false },
  },
});
const token = process.env.GITHUB_TOKEN || undefined;
// Test-only switch: nothing is asked of any registry, the CNCF landscape or a link.
const offline = process.env.REGISTRY_OFFLINE === '1';

const write = (file: string, value: unknown) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 1) + '\n');
};

try {
  const files = loadRecords(values.data);
  const explorer = applyExplorerMap(readExplorer(values.explorer ?? fetchExplorer('.cache/explorer')), readExplorerMap(values.data));

  // First the records themselves, then what they turn out to instrument. What only Explorer
  // items instrument is not looked up: nothing is checked or inferred from it.
  const ask = async (ids: Id[]): Promise<Lookup> => (offline ? new Map(ids.map((id) => [id, 'unknown' as const])) : lookupAll(ids));
  const lookup: Lookup = await ask(files.map((f) => f.id));
  for (const [id, info] of await ask(instrumentedIds(files, [], lookup).filter((id) => !lookup.has(id)))) lookup.set(id, info);

  // What a registry says decides what a record instruments, its tier and whether it is shown.
  // Without an answer the build stops, and the last deploy stays, rather than publish a guess.
  if (!offline) {
    const silent = unanswered(lookup);
    if (silent.length) throw new Error(`${silent.length} package lookup(s) got no answer after retrying: ${silent.slice(0, 8).join(', ')}${silent.length > 8 ? ', ...' : ''}. Nothing is built from a guess; run it again.`);
    const odd = tooManyMissing(lookup);
    if (odd.length) throw new Error(`${odd.join('; ')}. That looks like a registry changing, not packages being withdrawn; nothing is marked. Check src/registry/registries.ts against the registry's API.`);
  }

  // GitHub is asked about every record's repository, and about what a record instruments
  // where that is in no package registry: its language is read from there.
  const repos = resolve(files, explorer, lookup, new Map())
    .flatMap((i) => [i.repo, languageOf(i.instruments) ? undefined : repoOf(lookup, i.instruments)])
    .map(repoKey)
    .filter((k): k is string => !!k);
  const facts = await fetchFacts([...new Set(repos)], token);
  // The same caution for GitHub: many repositories "not found" at once is a token or an API problem.
  const gone = [...facts.values()].filter((f) => f !== 'unknown' && !f.exists).length;
  if (gone >= 5 && gone * 5 > facts.size) throw new Error(`${gone} of ${facts.size} repositories are reported missing at once. That looks like a problem with the token or the GitHub API; nothing is marked.`);
  const items = resolve(files, explorer, lookup, facts);
  const cncf = offline ? new Map<string, CncfLevel>() : await fetchLandscape();
  const links = offline ? new Map<string, LinkStatus>() : await checkLinks(linksToCheck(items));

  const findings = runChecks(items, new Set(explorer.map((e) => e.id)), lookup, facts, links);
  // What only OpenTelemetry's own instrumentation instruments is asked for one thing: what the
  // package says about itself, as words to search by. No answer here costs only those words.
  const SAYS = ['npm', 'pypi', 'gem', 'nuget', 'crates', 'hex', 'packagist'];
  const more = await ask([...new Set(explorer.flatMap((e) => (e.instruments && !lookup.has(e.instruments) && SAYS.includes(e.instruments.split(':')[0]) ? [e.instruments] : [])))]);
  const registry = buildRegistry(items, lookup, cncf, findings, facts, more);
  // A repository that moved still answers under its old name; say so, so the record can be updated.
  const moved = items.flatMap((i) => {
    const fact = facts.get(repoKey(i.repo) ?? '');
    return i.file && fact && fact !== 'unknown' && fact.movedTo ? [{ file: i.file, from: repoKey(i.repo)!, to: fact.movedTo }] : [];
  });
  // Explorer items that do not say what they instrument; each shows as its own entry until mapped in data/explorer.yml.
  const unmapped = explorer.filter((e) => !e.instruments).map((e) => e.id);
  // How each hand-written record was read, so a wrong reading is visible in a pull request.
  const readings = items.filter((i) => i.file).map((i) => ({ file: i.file!, instruments: i.instruments, how: i.how, tier: i.tier }));

  write(values.out, registry);
  write(values.report, { generatedAt: new Date().toISOString(), tokenUsed: !!token, findings, unknown: unknownChecks(items, lookup, facts, links), moved, unmapped, readings });

  for (const f of findings) console.log(`marked  ${f.file}  ${f.check}: ${f.reason}`);
  for (const m of moved) console.log(`moved   ${m.file}  ${m.from} is now ${m.to}`);
  const options = registry.reduce((n, e) => n + e.options.length, 0);
  console.log(`${registry.length} entries, ${options} instrumentations, ${findings.length} marked, ${unmapped.length} Explorer items that do not say what they instrument${token ? '' : ' (no GITHUB_TOKEN: repositories were not checked)'}`);

  if (values.changed) {
    const isChanged = (file: string) => positionals.some((p) => p === file || p.endsWith(`/${file}`));
    for (const r of readings.filter((r) => isChanged(r.file))) {
      console.log(`read    ${r.file}  ${r.how === 'itself' ? 'native support: instruments itself' : `instruments ${r.instruments} (${r.how})`}, tier ${r.tier}`);
    }
    // Editing a file must not be blocked by a finding that is already marked and tracked.
    const marks = values.baseline && existsSync(values.baseline) ? parseIssue(readFileSync(values.baseline, 'utf8')) : {};
    const tracked = new Set(Object.entries(marks).map(([file, m]) => `${file}|${m.reason}`));
    const hit = findings.filter((f) => !tracked.has(`${f.file}|${f.reason}`) && isChanged(f.file));
    if (hit.length) {
      console.error(`${hit.length} new finding(s) in changed files: ${[...new Set(hit.map((f) => f.file))].join(', ')}`);
      process.exit(2);
    }
  }
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
