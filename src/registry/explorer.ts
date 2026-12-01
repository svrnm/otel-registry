// OpenTelemetry-maintained instrumentation, read from the Ecosystem Explorer's registry data
// and put into the same form as hand-written records: an id, and the id of what it instruments.
// The Explorer's layout is not a published contract: each ecosystem has its own small adapter,
// and anything that looks like a change in that layout fails the build.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'js-yaml';
import { parseId } from './ids.ts';
import type { Id } from './ids.ts';
import { EXPLORER_MAP } from './records.ts';

export interface ExplorerRecord {
  id: Id;
  instruments?: Id;
  repo: string;
}

const EXPLORER_REPO = 'https://github.com/open-telemetry/opentelemetry-ecosystem-explorer';
const GITHUB = 'https://github.com';

const byVersion = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
const list = (dir: string) => (existsSync(dir) ? readdirSync(dir) : []);
const latest = (names: string[]) => names.filter((n) => /^v\d/.test(n)).sort(byVersion).pop();
const yaml = (file: string) => load(readFileSync(file, 'utf8')) as any;
const pypiName = (s: string) => s.toLowerCase().replace(/[._-]+/g, '-');

function commonParent(paths: string[]): string {
  const parts = paths.map((p) => p.split('/'));
  const first = parts[0];
  let n = first.length;
  for (const p of parts) {
    let i = 0;
    while (i < n && i < p.length && p[i] === first[i]) i++;
    n = i;
  }
  return first.slice(0, n).join('/');
}

/** "org.springframework:spring-webmvc:[3.1,6)" is a Maven artifact; "Java 8+" is not. */
function mavenId(target: unknown): Id | undefined {
  const m = typeof target === 'string' ? /^([\w.-]+\.[\w.-]+):([\w.-]+)(?::|$)/.exec(target.trim()) : null;
  return m ? `maven:${m[1]}:${m[2]}` : undefined;
}

/** What an adapter read, and how many items it had to leave out for lack of a field it needs. */
interface Read {
  items: ExplorerRecord[];
  skipped: number;
}

/** The libraries a Java module names. A library built for several Scala versions counts once, as the first listed. */
function mavenIds(targets: unknown): Id[] {
  const firstOf = new Map<string, Id>();
  for (const t of Array.isArray(targets) ? targets : []) {
    const id = mavenId(t);
    const library = id?.replace(/_(2\.\d+|3)$/, '');
    if (id && !firstOf.has(library!)) firstOf.set(library!, id);
  }
  return [...firstOf.values()];
}

// The Java agent splits one library over several modules by version range (jedis-1.4, jedis-4.0).
// Modules for the same Maven artifact are one record, named without the version. A module that
// names several libraries is listed under each of them.
function java(dir: string): Read {
  const base = join(dir, 'java', 'javaagent');
  const version = latest(list(base));
  if (!version) return { items: [], skipped: 0 };
  const all: any[] = yaml(join(base, version, 'instrumentation.yaml')).libraries ?? [];
  const modules = all.filter((m: any) => m.name && m.source_path);
  const groups = new Map<string, { name: string; first: string; instruments?: Id; paths: string[] }>();
  for (const m of modules) {
    const name = String(m.name).replace(/-\d+(\.\d+)*$/, '');
    const targets = mavenIds(m.javaagent_target_versions);
    for (const instruments of targets.length ? targets : [undefined]) {
      const key = instruments ?? name;
      const g = groups.get(key) ?? { name, first: String(m.name), instruments, paths: [] };
      g.paths.push(m.source_path);
      groups.set(key, g);
    }
  }
  // Two artifacts can share a base name (okhttp 2 and okhttp 3); those keep their module name.
  const count = new Map<string, number>();
  for (const g of groups.values()) count.set(g.name, (count.get(g.name) ?? 0) + 1);
  const items = [...groups.values()].map((g) => ({
    id: `javaagent:${count.get(g.name)! > 1 ? g.first : g.name}` as Id,
    ...(g.instruments ? { instruments: g.instruments } : {}),
    repo: `${GITHUB}/open-telemetry/opentelemetry-java-instrumentation/tree/main/${commonParent(g.paths)}`,
  }));
  return { items, skipped: all.length - modules.length };
}

/** JavaScript and Python share a layout: <ecosystem>/<package>/<version>.yaml */
function packages(dir: string, ecosystem: string, read: (p: any, dirName: string) => { id: Id; instruments?: Id }): Read {
  const base = join(dir, ecosystem);
  const out: ExplorerRecord[] = [];
  let skipped = 0;
  for (const name of list(base)) {
    const version = latest(list(join(base, name)).map((f) => f.replace(/\.ya?ml$/, '')));
    if (!version) continue;
    const p = yaml(join(base, name, `${version}.yaml`));
    if (!p?.repository || !p?.source_path) {
      skipped++;
      continue;
    }
    const { id, instruments } = read(p, name);
    out.push({ id, ...(instruments ? { instruments } : {}), repo: `${GITHUB}/${p.repository}/tree/main/${p.source_path}` });
  }
  return { items: out, skipped };
}

function dotnet(dir: string): Read {
  const base = join(dir, 'dotnet');
  const version = latest(list(base));
  if (!version) return { items: [], skipped: 0 };
  const modules: any[] = yaml(join(base, version, 'instrumentation.yaml')).modules ?? [];
  // Modules of other kinds are in the same list; they are not instrumentation and not counted as left out.
  const items = modules
    .filter((m) => typeof m.name === 'string' && m.name.startsWith('OpenTelemetry.Instrumentation.'))
    .map((m) => ({ id: `nuget:${m.name}` as Id, repo: `${GITHUB}/open-telemetry/opentelemetry-dotnet-contrib/tree/main/src/${m.name}` }));
  return { items, skipped: modules.filter((m) => typeof m.name !== 'string').length };
}

// The ecosystems whose items say what they instrument. If none of them does any more, a field was renamed.
const SAYS_WHAT_IT_INSTRUMENTS = ['java', 'javascript', 'python'];

const ADAPTERS: Record<string, (dir: string) => Read> = {
  java,
  javascript: (dir) =>
    packages(dir, 'javascript', (p, name) => {
      const target = (p.supported_versions ?? [])[0]?.package;
      return { id: `npm:${p.npm_package ?? `@opentelemetry/${name}`}`, instruments: target ? `npm:${target}` : undefined };
    }),
  python: (dir) =>
    packages(dir, 'python', (p, name) => {
      const target = (p.instruments ?? [])[0]?.library;
      return { id: `pypi:${p.name ?? name}`, instruments: target ? `pypi:${pypiName(target)}` : undefined };
    }),
  dotnet,
};

/**
 * registryDir is <explorer checkout>/ecosystem-registry. The Explorer's layout is not a contract,
 * so anything that looks like it changed stops the build: an ecosystem with no items, one where
 * more than a tenth of the items lack a field that is needed, or one whose items used to say
 * what they instrument and now never do.
 */
export function readExplorer(registryDir: string): ExplorerRecord[] {
  const all: ExplorerRecord[] = [];
  for (const [ecosystem, adapter] of Object.entries(ADAPTERS)) {
    const { items, skipped } = adapter(registryDir);
    const changed = (what: string) => new Error(`Ecosystem Explorer, "${ecosystem}" in ${registryDir}: ${what}. Its layout may have changed; check src/registry/explorer.ts against it.`);
    if (items.length === 0 && skipped === 0) throw changed('no items found');
    if (skipped * 10 > items.length + skipped) throw changed(`${skipped} of ${items.length + skipped} items lack a field that is needed to list them`);
    if (SAYS_WHAT_IT_INSTRUMENTS.includes(ecosystem) && !items.some((i) => i.instruments)) throw changed(`none of the ${items.length} items says what it instruments`);
    all.push(...items);
  }
  return all.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * data/explorer.yml: `<instrumentation id>: <id of what it instruments>`, for Explorer items
 * that do not say, or say it differently. Empty when the file is missing.
 */
export function readExplorerMap(dataDir: string): Map<Id, Id> {
  const file = join(dataDir, EXPLORER_MAP);
  if (!existsSync(file)) return new Map();
  const raw = (load(readFileSync(file, 'utf8')) ?? {}) as Record<string, unknown>;
  const bad = Object.entries(raw).filter(([k, v]) => !parseId(k) || typeof v !== 'string' || !parseId(v)).map(([k]) => k);
  if (bad.length) throw new Error(`${EXPLORER_MAP}: both sides must be <type>:<name>; check ${bad.join(', ')}`);
  return new Map(Object.entries(raw) as [Id, Id][]);
}

export function applyExplorerMap(records: ExplorerRecord[], map: Map<Id, Id>): ExplorerRecord[] {
  const mapped = records.map((r) => (map.has(r.id) ? { ...r, instruments: map.get(r.id)! } : r));
  // An item listed under several libraries and then mapped to one would otherwise appear there several times.
  return mapped.filter((r, i) => mapped.findIndex((o) => o.id === r.id && o.instruments === r.instruments) === i);
}

/** Shallow-clones the Explorer repo into cacheDir and returns its ecosystem-registry path. Throws on failure. */
export function fetchExplorer(cacheDir: string): string {
  rmSync(cacheDir, { recursive: true, force: true });
  execFileSync('git', ['clone', '--quiet', '--depth', '1', EXPLORER_REPO, cacheDir], { stdio: ['ignore', 'ignore', 'inherit'] });
  return join(cacheDir, 'ecosystem-registry');
}
