import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkLinks, linksToCheck, runChecks, unknownChecks } from '../src/registry/checks.ts';
import type { LinkStatus } from '../src/registry/checks.ts';
import type { Instrumentation } from '../src/registry/resolve.ts';
import type { Lookup, PackageInfo } from '../src/registry/registries.ts';
import type { Facts, RepoFacts } from '../src/registry/facts.ts';
import type { Id } from '../src/registry/ids.ts';

const item = (over: Partial<Instrumentation> = {}): Instrumentation => ({
  id: 'npm:x-otel', file: 'npm/x-otel.yml', instruments: 'npm:x', self: false, how: 'written', tier: 'third-party', repo: 'https://github.com/acme/x-otel', license: 'MIT', ...over,
});
const lookup = (o: Record<string, PackageInfo | 'unknown'>): Lookup => new Map(Object.entries(o) as [Id, PackageInfo][]);
const ok = (over: Partial<RepoFacts> = {}): RepoFacts => ({ exists: true, archived: false, license: 'MIT', owner: 'acme', ...over });
const facts = (o: Record<string, RepoFacts | 'unknown'>): Facts => new Map(Object.entries(o));
const GOOD = lookup({ 'npm:x-otel': { exists: true }, 'npm:x': { exists: true } });
const FACTS = facts({ 'acme/x-otel': ok() });
const noLinks = new Map<string, LinkStatus>();
const none = new Set<Id>();
const check = (i: Instrumentation, l = GOOD, f = FACTS, links = noLinks, ex = none) => runChecks([i], ex, l, f, links).map((x) => [x.file, x.check]);

test('a healthy record has no finding', () => assert.deepEqual(check(item()), []));

test('a package the Explorer already lists is a duplicate', () => {
  assert.deepEqual(check(item(), GOOD, FACTS, noLinks, new Set<Id>(['npm:x-otel'])), [['npm/x-otel.yml', 'duplicate']]);
});

test('a package its registry no longer has is marked', () => {
  assert.deepEqual(check(item(), lookup({ 'npm:x-otel': { exists: false }, 'npm:x': { exists: true } })), [['npm/x-otel.yml', 'package']]);
});

test('deprecated in the registry, or an archived repository, is abandoned', () => {
  assert.deepEqual(check(item(), lookup({ 'npm:x-otel': { exists: true, deprecated: true }, 'npm:x': { exists: true } })), [['npm/x-otel.yml', 'abandoned']]);
  assert.deepEqual(check(item(), GOOD, facts({ 'acme/x-otel': ok({ archived: true }) })), [['npm/x-otel.yml', 'abandoned']]);
});

test('a repository that is gone is marked', () => {
  assert.deepEqual(check(item(), GOOD, facts({ 'acme/x-otel': { exists: false, archived: false, owner: 'acme' } })), [['npm/x-otel.yml', 'repo']]);
});

test('no licence anywhere is marked; a closed product is exempt', () => {
  assert.deepEqual(check(item({ license: undefined })), [['npm/x-otel.yml', 'licence']]);
  // With a repository on record and no licence in it, a closed product is still not asked for one.
  const closed = item({ id: 'web:product', file: 'web/product.yml', instruments: 'web:product', self: true, tier: 'native', license: undefined, docs: 'https://v.example/otel', name: 'Product' });
  assert.deepEqual(check(closed, lookup({ 'web:product': { exists: true } })), []);
  assert.deepEqual(check({ ...closed, id: 'npm:product', file: 'npm/product.yml' }, lookup({ 'npm:product': { exists: true } })), [['npm/product.yml', 'licence']]);
});

test('instrumenting a package that does not exist is marked', () => {
  assert.deepEqual(check(item(), lookup({ 'npm:x-otel': { exists: true }, 'npm:x': { exists: false } })), [['npm/x-otel.yml', 'instruments']]);
});

test('a dead docs link is marked', () => {
  const links = new Map<string, LinkStatus>([['https://d.example/x', 'dead']]);
  assert.deepEqual(check(item({ docs: 'https://d.example/x' }), GOOD, FACTS, links), [['npm/x-otel.yml', 'links']]);
});

test('no definite answer is never a finding', () => {
  const unknown = lookup({ 'npm:x-otel': 'unknown', 'npm:x': 'unknown' });
  assert.deepEqual(check(item({ docs: 'https://d.example/x' }), unknown, facts({ 'acme/x-otel': 'unknown' }), new Map<string, LinkStatus>([['https://d.example/x', 'unknown']])), []);
  assert.deepEqual(check(item(), lookup({}), facts({})), []);
});

test('Explorer records are not checked', () => {
  assert.deepEqual(runChecks([item({ file: undefined })], none, lookup({ 'npm:x-otel': { exists: false } }), FACTS, noLinks), []);
});

test('unknownChecks says, per record, which checks got no answer this run', () => {
  const a = item();
  const b = item({ id: 'npm:b', file: 'npm/b.yml', repo: 'https://github.com/acme/b' });
  const c = item({ id: 'npm:c', file: 'npm/c.yml', repo: 'https://github.com/acme/c', docs: 'https://d.example/c' });
  const d = item({ id: 'npm:d', file: 'npm/d.yml', repo: 'https://github.com/acme/d' });
  const l = lookup({ 'npm:x-otel': { exists: true }, 'npm:b': 'unknown', 'npm:c': { exists: true }, 'npm:d': { exists: true }, 'npm:x': { exists: true } });
  const f = facts({ 'acme/x-otel': ok(), 'acme/b': ok(), 'acme/c': ok(), 'acme/d': 'unknown' });
  assert.deepEqual(unknownChecks([a, b, c, d], l, f, noLinks), {
    'npm/b.yml': ['package', 'abandoned', 'licence'],
    'npm/c.yml': ['links'],
    'npm/d.yml': ['abandoned', 'repo', 'licence'],
  });
});

test('linksToCheck lists the docs links of hand-written records, once each', () => {
  assert.deepEqual(linksToCheck([item({ docs: 'https://d.example/a' }), item({ id: 'npm:y', file: 'npm/y.yml', docs: 'https://d.example/a' }), item({ file: undefined, docs: 'https://d.example/explorer' })]), ['https://d.example/a']);
});

test('403, 429, 500 and a network error are unknown, 404 and 410 are dead, 200 is ok', async () => {
  const statuses: Record<string, number> = { 'https://a/200': 200, 'https://a/403': 403, 'https://a/404': 404, 'https://a/410': 410, 'https://a/429': 429, 'https://a/500': 500 };
  const fake = async (url: string | URL | Request) => {
    if (String(url) === 'https://a/throws') throw new Error('ECONNRESET');
    return new Response('', { status: statuses[String(url)] });
  };
  const r = await checkLinks([...Object.keys(statuses), 'https://a/throws'], fake as typeof fetch);
  assert.deepEqual(Object.fromEntries(r), { 'https://a/200': 'ok', 'https://a/403': 'unknown', 'https://a/404': 'dead', 'https://a/410': 'dead', 'https://a/429': 'unknown', 'https://a/500': 'unknown', 'https://a/throws': 'unknown' });
});

test('a repository path that no longer exists is marked', () => {
  const repo = 'https://github.com/acme/mono/tree/HEAD/packages/x-otel';
  const byId = item({ id: 'go:github.com/acme/mono/packages/x-otel', file: 'go/github.com/acme/mono/packages/x-otel.yml', repo });
  const l = lookup({ 'go:github.com/acme/mono/packages/x-otel': { exists: true, repo }, 'npm:x': { exists: true } });
  const dead = new Map<string, LinkStatus>([[repo, 'dead']]);
  assert.deepEqual(check(byId, l, facts({ 'acme/mono': ok() }), dead), [[byId.file, 'links']]);
  assert.deepEqual(linksToCheck([byId, item({ id: 'npm:y', file: 'npm/y.yml', repo })]), [repo]);
  assert.deepEqual(unknownChecks([byId], l, facts({ 'acme/mono': ok() }), noLinks), { [byId.file]: ['links'] });
});

test('a stale repository path in registry metadata does not hide a package that exists', () => {
  // The path check is for links that follow from our own ids (GitHub, Go), not for what a registry says.
  const repo = 'https://github.com/acme/mono/tree/HEAD/packages/x-otel';
  const dead = new Map<string, LinkStatus>([[repo, 'dead']]);
  assert.deepEqual(check(item({ repo }), GOOD, facts({ 'acme/mono': ok() }), dead), []);
  const byId = item({ id: 'github:acme/mono/packages/x-otel', file: 'github/acme/mono/packages/x-otel.yml', repo });
  assert.deepEqual(check(byId, lookup({ 'npm:x': { exists: true } }), facts({ 'acme/mono': ok() }), dead), [['github/acme/mono/packages/x-otel.yml', 'links']]);
});
