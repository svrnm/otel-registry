import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heading, kindOf, ownerOf, rowOf, typeLabel } from '../src/registry/display.ts';
import { matches, readParams } from '../src/scripts/search.ts';

const lib = { instruments: 'npm:@nestjs/core' as const, options: [{ package: 'npm:nestjs-otel' as const, tier: 'third-party' as const }] };
const app = { instruments: 'github:kubernetes/kubernetes' as const, options: [{ tier: 'native' as const, docs: 'https://k8s.io/x' }] };
const closed = { instruments: 'web:claude-code' as const, name: 'Claude Code', options: [{ tier: 'native' as const, docs: 'https://code.claude.com/docs' }] };

test('an entry is headed by its name if it has one, else by its id without the type', () => {
  assert.deepEqual([heading(lib), heading(app), heading(closed)], ['@nestjs/core', 'kubernetes/kubernetes', 'Claude Code']);
  assert.equal(heading({ instruments: 'maven:redis.clients:jedis', options: [] }), 'redis.clients:jedis');
});

test('something on GitHub or the web with native support is an application; everything else is a library', () => {
  assert.deepEqual([kindOf(lib), kindOf(app), kindOf(closed)], ['library', 'application', 'application']);
  assert.equal(kindOf({ instruments: 'github:nginx/nginx', options: [{ package: 'github:nginx/nginx-otel', tier: 'first-party' }] }), 'library');
});

test('a row links each place once: the label to the package, the source only where that is somewhere else', () => {
  const repo = 'https://github.com/pragmaticivan/nestjs-otel';
  // A package in a registry: the label goes to the registry, the source to the repository.
  assert.deepEqual(rowOf(lib, { package: 'npm:nestjs-otel', repo }), { label: 'nestjs-otel', type: undefined, href: 'https://www.npmjs.com/package/nestjs-otel', docs: undefined, source: repo });
  // A package that only lives on GitHub: its page is its repository.
  const dir = 'https://github.com/open-telemetry/opentelemetry-android/tree/HEAD/instrumentation/okhttp3';
  assert.equal(rowOf(lib, { package: 'github:open-telemetry/opentelemetry-android/instrumentation/okhttp3', repo: dir }).source, undefined);
  // A Java agent module has no page of its own: the label goes to its repository.
  const agent = rowOf(lib, { package: 'javaagent:jedis', repo: 'https://github.com/open-telemetry/x/tree/main/jedis' });
  assert.deepEqual([agent.href, agent.source], ['https://github.com/open-telemetry/x/tree/main/jedis', undefined]);
  // Its ecosystem is named only where it is not the card's: an npm card does not say "npm" on every row.
  assert.deepEqual([agent.label, agent.type], ['jedis', 'Java agent']);
  // Native support has no package to name, and in a GitHub project the heading already links the repository.
  assert.deepEqual(rowOf(app, app.options[0]), { label: undefined, type: undefined, href: undefined, docs: 'https://k8s.io/x', source: undefined });
  // Native support in a package: the heading links the registry, so the repository is worth its own link.
  const native = rowOf({ instruments: 'nuget:MassTransit', options: [] }, { repo: 'https://github.com/MassTransit/MassTransit' });
  assert.deepEqual([native.href, native.source], [undefined, 'https://github.com/MassTransit/MassTransit']);
});

test('typeLabel and ownerOf', () => {
  assert.deepEqual([typeLabel('npm:x'), typeLabel('pypi:x'), typeLabel('github:a/b'), typeLabel('web:x')], ['npm', 'PyPI', 'GitHub', undefined]);
  assert.equal(ownerOf('https://github.com/Traefik/traefik/tree/x'), 'Traefik');
  assert.equal(ownerOf(undefined), undefined);
});

test('readParams ignores component, treats "all" as no filter and maps the old flag values onto tiers', () => {
  assert.deepEqual(readParams('?language=js&component=instrumentation'), { language: 'js' });
  assert.equal(readParams('?s=redis').s, 'redis');
  assert.deepEqual(readParams('?language=all&tier=&kind=all&s='), {});
  assert.deepEqual(readParams('?tier=native&kind=application'), { tier: 'native', kind: 'application' });
  assert.deepEqual(readParams('?flag=first_party'), { tier: 'first-party' });
});

test('matches filters by language, tier and kind; the tier filter matches any option', () => {
  const e = { language: 'js', kind: 'library', tiers: ['native', 'otel'] };
  assert.equal(matches(e, {}), true);
  assert.equal(matches(e, { language: 'go' }), false);
  assert.equal(matches(e, { language: 'js', kind: 'library', tier: 'otel' }), true);
  assert.equal(matches(e, { tier: 'third-party' }), false);
  assert.equal(matches({ kind: 'application', tiers: ['native'] }, { language: 'go' }), false);
});

test('OpenTelemetry instrumentation that names nothing it instruments is not an application', () => {
  const anr = { instruments: 'github:open-telemetry/opentelemetry-android/instrumentation/anr' as const, options: [{ tier: 'otel' as const }] };
  assert.equal(kindOf(anr), 'library');
});

test('search finds an entry by its id, its options and its owners, and answers with its position on the page', async () => {
  const { default: MiniSearch } = await import('minisearch');
  const { SEARCH, searchDocs } = await import('../src/scripts/search.ts');
  const entries = [
    app,
    { instruments: 'npm:@nestjs/core' as const, options: [{ package: 'npm:nestjs-otel' as const, tier: 'third-party' as const, repo: 'https://github.com/pragmaticivan/nestjs-otel' }] },
    closed,
  ];
  const index = new MiniSearch(SEARCH);
  index.addAll(searchDocs(entries));
  const find = (q: string) => index.search(q).map((r) => r.id);
  assert.deepEqual(find('nestjs'), [1]);
  assert.deepEqual(find('pragmaticivan'), [1]);
  assert.deepEqual(find('kubernetes'), [0]);
  assert.deepEqual(find('claude'), [2]);
});
