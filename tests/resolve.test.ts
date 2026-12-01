import { test } from 'node:test';
import assert from 'node:assert/strict';
import { instrumentedIds, resolve } from '../src/registry/resolve.ts';
import type { FileRecord } from '../src/registry/records.ts';
import type { ExplorerRecord } from '../src/registry/explorer.ts';
import type { Lookup, PackageInfo } from '../src/registry/registries.ts';
import type { Facts } from '../src/registry/facts.ts';
import type { Id } from '../src/registry/ids.ts';

const rec = (id: Id, over: Partial<FileRecord> = {}): FileRecord => ({ file: `${id.replace(':', '/')}.yml`, id, ...over });
const lookup = (o: Record<string, PackageInfo | 'unknown'>): Lookup => new Map(Object.entries(o) as [Id, PackageInfo][]);
const pkg = (repo?: string, over: Partial<PackageInfo> = {}): PackageInfo => ({ exists: true, ...(repo ? { repo: `https://github.com/${repo}` } : {}), ...over });
const noFacts: Facts = new Map();
const one = (f: FileRecord, l: Lookup, facts: Facts = noFacts) => resolve([f], [], l, facts)[0];

test('instruments comes from the file, else from what the registry declares, else it is the package itself', () => {
  const l = lookup({ 'npm:a': pkg('x/a'), 'pypi:b': pkg('x/b', { declares: ['pypi:openai'] }), 'nuget:C': pkg('x/c') });
  assert.deepEqual([one(rec('npm:a', { instruments: 'npm:express' }), l).instruments, one(rec('npm:a', { instruments: 'npm:express' }), l).how], ['npm:express', 'written']);
  assert.deepEqual([one(rec('pypi:b'), l).instruments, one(rec('pypi:b'), l).how], ['pypi:openai', 'declared']);
  assert.deepEqual([one(rec('nuget:C'), l).instruments, one(rec('nuget:C'), l).how, one(rec('nuget:C'), l).self], ['nuget:C', 'itself', true]);
});

test('tier: OpenTelemetry by owner or namespace, native when it instruments itself, first-party when owners match', () => {
  const l = lookup({
    'npm:@fastify/otel': pkg('fastify/otel'), 'npm:fastify': pkg('fastify/fastify'),
    'npm:nestjs-otel': pkg('pragmaticivan/nestjs-otel'), 'npm:@nestjs/core': pkg('nestjs/nest'),
    'gem:opentelemetry-instrumentation-sidekiq': pkg('open-telemetry/opentelemetry-ruby-contrib/tree/x/instrumentation/sidekiq'), 'gem:sidekiq': pkg('sidekiq/sidekiq'),
    'packagist:open-telemetry/opentelemetry-auto-laravel': pkg('opentelemetry-php/contrib-auto-laravel'),
    'nuget:OpenTelemetry.Instrumentation.MySqlData': pkg(), 'nuget:MassTransit': pkg(),
  });
  const tier = (f: FileRecord) => one(f, l).tier;
  assert.equal(tier(rec('npm:@fastify/otel', { instruments: 'npm:fastify' })), 'first-party');
  assert.equal(tier(rec('npm:nestjs-otel', { instruments: 'npm:@nestjs/core' })), 'third-party');
  assert.equal(tier(rec('gem:opentelemetry-instrumentation-sidekiq', { instruments: 'gem:sidekiq' })), 'otel');
  assert.equal(tier(rec('packagist:open-telemetry/opentelemetry-auto-laravel', { instruments: 'packagist:laravel/framework' })), 'otel');
  assert.equal(tier(rec('nuget:OpenTelemetry.Instrumentation.MySqlData', { instruments: 'nuget:MySql.Data' })), 'otel'); // no repo known: the reserved prefix decides
  assert.equal(tier(rec('nuget:MassTransit')), 'native');
  assert.equal(tier(rec('github:open-telemetry/opentelemetry-android/instrumentation/anr')), 'otel'); // instruments nothing nameable, still not "native"
  assert.equal(tier(rec('npm:nestjs-otel', { instruments: 'npm:@nestjs/core', tier: 'first-party' })), 'first-party'); // written wins
});

test('repo and licence: from the registry, else from the id, else from GitHub; a written licence wins', () => {
  const l = lookup({ 'npm:a': pkg('x/a', { license: 'MIT' }), 'go:github.com/XSAM/otelsql': pkg('XSAM/otelsql') });
  const facts: Facts = new Map([['xsam/otelsql', { exists: true, archived: false, owner: 'XSAM', license: 'Apache-2.0' }]]);
  assert.deepEqual([one(rec('npm:a'), l).repo, one(rec('npm:a'), l).license], ['https://github.com/x/a', 'MIT']);
  assert.equal(one(rec('go:github.com/XSAM/otelsql', { instruments: 'go:database/sql' }), l, facts).license, 'Apache-2.0');
  assert.equal(one(rec('npm:a', { license: 'BSD-3-Clause' }), l).license, 'BSD-3-Clause');
  assert.equal(one(rec('github:kubernetes/kubernetes', { docs: 'https://k8s.io/x' }), lookup({})).repo, 'https://github.com/kubernetes/kubernetes');
});

test('Explorer records are OpenTelemetry-tier and keep the repo the Explorer gives', () => {
  const ex: ExplorerRecord[] = [{ id: 'npm:@opentelemetry/instrumentation-express', instruments: 'npm:express', repo: 'https://github.com/open-telemetry/opentelemetry-js-contrib/tree/main/packages/instrumentation-express' }, { id: 'javaagent:jdbc', repo: 'https://github.com/open-telemetry/opentelemetry-java-instrumentation/tree/main/instrumentation/jdbc' }];
  const r = resolve([], ex, lookup({}), noFacts);
  assert.deepEqual(r.map((x) => [x.id, x.instruments, x.tier, x.how, x.file]), [
    ['javaagent:jdbc', 'javaagent:jdbc', 'otel', 'itself', undefined],
    ['npm:@opentelemetry/instrumentation-express', 'npm:express', 'otel', 'explorer', undefined],
  ]);
});

test('instrumentedIds lists what still has to be looked up after the first pass', () => {
  const files = [rec('npm:a', { instruments: 'npm:express' }), rec('pypi:b'), rec('nuget:C')];
  const ex: ExplorerRecord[] = [{ id: 'pypi:otel-django', instruments: 'pypi:django', repo: 'https://github.com/open-telemetry/x' }];
  const l = lookup({ 'npm:a': pkg('x/a'), 'pypi:b': pkg('x/b', { declares: ['pypi:openai'] }), 'nuget:C': pkg() });
  assert.deepEqual(instrumentedIds(files, ex, l), ['npm:express', 'pypi:django', 'pypi:openai']);
});

test('a written repo wins over what the registry says, and decides the tier', () => {
  const l = lookup({ 'hex:opentelemetry_broadway': pkg('opentelemetry/typo') });
  const r = one(rec('hex:opentelemetry_broadway', { instruments: 'hex:broadway', repo: 'https://github.com/open-telemetry/opentelemetry-erlang-contrib/tree/main/instrumentation/opentelemetry_broadway' }), l);
  assert.deepEqual([r.repo, r.tier], ['https://github.com/open-telemetry/opentelemetry-erlang-contrib/tree/main/instrumentation/opentelemetry_broadway', 'otel']);
});
