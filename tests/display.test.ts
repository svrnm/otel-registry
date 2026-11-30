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

test('a row says what to install and links each place once', () => {
  const repo = 'https://github.com/pragmaticivan/nestjs-otel';
  // A package in a registry: the label goes to the registry, the source to the repository.
  assert.deepEqual(rowOf(lib, { package: 'npm:nestjs-otel', tier: 'third-party', repo }), {
    label: 'nestjs-otel', isPackage: true, type: undefined, href: 'https://www.npmjs.com/package/nestjs-otel', docs: undefined, source: repo,
  });
  // A package that only lives on GitHub: its page is its repository.
  const dir = 'https://github.com/open-telemetry/opentelemetry-android/tree/HEAD/instrumentation/okhttp3';
  assert.equal(rowOf(lib, { package: 'github:open-telemetry/opentelemetry-android/instrumentation/okhttp3', tier: 'otel', repo: dir }).source, undefined);
  // A Java agent module has no page of its own: the label goes to its repository.
  const agent = rowOf(lib, { package: 'javaagent:jedis', tier: 'otel', repo: 'https://github.com/open-telemetry/x/tree/main/jedis' });
  assert.deepEqual([agent.href, agent.source], ['https://github.com/open-telemetry/x/tree/main/jedis', undefined]);
  // Its ecosystem is named only where it is not the entry's: an npm entry does not say "npm" on every row.
  assert.deepEqual([agent.label, agent.type], ['jedis', 'Java agent']);
});

test('a row with no package says why there is nothing to name', () => {
  // Native support in a GitHub project: nothing to install, and the heading already links the repository.
  assert.deepEqual(rowOf(app, app.options[0]), { label: 'Built in', isPackage: false, type: undefined, href: undefined, docs: 'https://k8s.io/x', source: undefined });
  // Native support in a package: the heading links the registry, so the repository is worth its own link.
  const native = rowOf({ instruments: 'nuget:MassTransit', options: [] }, { tier: 'native', repo: 'https://github.com/MassTransit/MassTransit' });
  assert.deepEqual([native.label, native.source], ['Built in', 'https://github.com/MassTransit/MassTransit']);
  // Instrumentation that names nothing it instruments is the entry itself.
  const self = (instruments: `${string}:${string}`) => rowOf({ instruments, options: [] }, { tier: 'otel' }).label;
  assert.deepEqual([self('npm:@opentelemetry/instrumentation-dns'), self('javaagent:executors'), self('github:open-telemetry/x/anr')], ['This package', 'Part of the Java agent', 'This project']);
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

const found = async (query: string) => {
  const { createSearch } = await import('../src/scripts/search.ts');
  const entries = [
    app,
    { instruments: 'npm:@nestjs/core' as const, options: [{ package: 'npm:nestjs-otel' as const, tier: 'third-party' as const, repo: 'https://github.com/pragmaticivan/nestjs-otel', license: 'MIT' }] },
    closed,
    { instruments: 'go:github.com/redis/go-redis' as const, cncf: 'graduated', options: [{ package: 'go:github.com/redis/go-redis/extra/redisotel' as const, tier: 'first-party' as const, license: 'BSD-2-Clause' }] },
    { instruments: 'npm:ioredis' as const, options: [{ package: 'npm:@opentelemetry/instrumentation-ioredis' as const, tier: 'otel' as const, license: 'Apache-2.0' }] },
    { instruments: 'pypi:redis' as const, options: [{ package: 'pypi:opentelemetry-instrumentation-redis' as const, tier: 'otel' as const, license: 'Apache-2.0' }] },
    { instruments: 'maven:redis.clients:jedis' as const, options: [{ package: 'javaagent:jedis' as const, tier: 'otel' as const, license: 'Apache-2.0' }] },
  ];
  return createSearch(entries)(query).map((i) => entries[i].instruments);
};

test('search finds an entry by its name, its packages and its owners', async () => {
  assert.deepEqual(await found('nestjs'), ['npm:@nestjs/core']);
  assert.deepEqual(await found('pragmaticivan'), ['npm:@nestjs/core']);
  assert.deepEqual(await found('claude'), ['web:claude-code']);
});

test('search matches inside a name, and puts the entry called exactly that first', async () => {
  const redis = await found('redis');
  assert.equal(redis[0], 'pypi:redis');
  assert.ok(redis.includes('npm:ioredis'), 'a name that only contains the word is found too');
  assert.deepEqual(await found('nest'), ['npm:@nestjs/core']);
});

test('search understands language, ecosystem, kind of support, licence and CNCF status', async () => {
  assert.deepEqual(await found('python redis'), ['pypi:redis']);
  assert.deepEqual(await found('javascript redis'), ['npm:ioredis']);
  assert.deepEqual(await found('redis first party'), ['go:github.com/redis/go-redis']);
  assert.deepEqual(await found('java agent'), ['maven:redis.clients:jedis']);
  assert.deepEqual(await found('mit'), ['npm:@nestjs/core']);
  assert.deepEqual((await found('native application')).sort(), ['github:kubernetes/kubernetes', 'web:claude-code']);
  assert.deepEqual(await found('cncf'), ['go:github.com/redis/go-redis']);
});

test('search forgives a typo in a longer word, and does not guess at a short one', async () => {
  assert.deepEqual(await found('kuberntes'), ['github:kubernetes/kubernetes']);
  assert.deepEqual(await found('mot'), []);
});

test('a filter option counts what it would show, given the search and the other filters', async () => {
  const { countWith } = await import('../src/scripts/search.ts');
  const metas = [
    { language: 'js', kind: 'library', tiers: ['otel', 'third-party'], found: true },
    { language: 'js', kind: 'library', tiers: ['native'], found: false },
    { language: 'python', kind: 'library', tiers: ['otel'], found: true },
    { kind: 'application', tiers: ['native'], found: true },
  ];
  // Its own filter is left out: the Language options still show what else there is while "js" is picked.
  assert.deepEqual(['all', 'js', 'python'].map((v) => countWith(metas, { language: 'js' }, 'language', v)), [3, 1, 1]);
  assert.deepEqual(['all', 'otel', 'native'].map((v) => countWith(metas, { language: 'js' }, 'tier', v)), [1, 1, 0]);
});

test('filters can be typed into the search box as qualifiers, and read back out of it', async () => {
  const { parseQuery, formatQuery } = await import('../src/scripts/search.ts');
  assert.deepEqual(parseQuery('redis language:python support:native'), { s: 'redis', language: 'python', tier: 'native' });
  // Shorter names and other spellings of the same thing.
  assert.deepEqual(parseQuery('lang:js tier:otel kind:apps'), { language: 'js', tier: 'otel', kind: 'application' });
  assert.deepEqual(parseQuery('Language:JavaScript support:OpenTelemetry'), { language: 'js', tier: 'otel' });
  // The start of a value is enough once it can only mean one thing; "jav" could be Java or JavaScript.
  assert.deepEqual(parseQuery('kafka language:pyt'), { s: 'kafka', language: 'python' });
  assert.deepEqual(parseQuery('kafka language:jav'), { s: 'kafka' });
  // A qualifier that is not finished yet, or names nothing, filters nothing and is not searched for.
  assert.deepEqual(parseQuery('kafka language:'), { s: 'kafka' });
  assert.deepEqual(parseQuery('kafka language:cobol'), { s: 'kafka' });
  // A colon alone does not make a qualifier: Maven ids and the registry's own ids have one.
  assert.deepEqual(parseQuery('io.grpc:grpc-core'), { s: 'io.grpc:grpc-core' });
  assert.deepEqual(parseQuery('npm:express'), { s: 'npm:express' });

  const all = { s: 'redis client', language: 'js', tier: 'otel', kind: 'library' };
  assert.equal(formatQuery(all), 'redis client language:javascript support:opentelemetry kind:library');
  assert.deepEqual(parseQuery(formatQuery(all)), all);
  assert.equal(formatQuery({}), '');
});

test('every language in the registry can be typed as a qualifier', async () => {
  const { parseQuery } = await import('../src/scripts/search.ts');
  const { TYPES } = await import('../src/registry/ids.ts');
  for (const language of new Set(Object.values(TYPES).map((t) => t.language).filter(Boolean))) {
    assert.deepEqual(parseQuery(`language:${language}`), { language }, language);
  }
});

test('the search box colours a qualifier only when it filters, and keeps every character in place', async () => {
  const { pieces } = await import('../src/scripts/search.ts');
  const text = 'redis  language:python language:pyhton kind:app io.grpc:grpc-core ';
  const got = pieces(text);
  // The coloured copy sits exactly under what is typed, so nothing may be added or dropped.
  assert.equal(got.map((p) => p.text).join(''), text);
  assert.deepEqual(got.filter((p) => p.filters).map((p) => p.text), ['language:python', 'kind:app']);
});

test('a filter can hold several values, and an entry has to match any one of them', async () => {
  const { parseQuery, formatQuery, pieces, toggle } = await import('../src/scripts/search.ts');
  const js = { language: 'js', kind: 'library', tiers: ['native', 'otel'] };
  assert.equal(matches(js, { language: 'java,js' }), true);
  assert.equal(matches(js, { language: 'java,python' }), false);
  assert.equal(matches(js, { tier: 'third-party,otel' }), true);
  // Filters still narrow each other: any of these languages, and any of these kinds of support.
  assert.equal(matches(js, { language: 'java,js', tier: 'third-party' }), false);

  // Typed with commas, or by repeating the qualifier; said once however it was typed.
  assert.deepEqual(parseQuery('kafka language:java,python'), { s: 'kafka', language: 'java,python' });
  assert.deepEqual(parseQuery('language:java lang:py language:java'), { language: 'java,python' });
  assert.equal(formatQuery({ language: 'js,python', tier: 'native,otel' }), 'language:javascript,python support:native,opentelemetry');
  assert.deepEqual(parseQuery(formatQuery({ s: 'x', language: 'js,python' })), { s: 'x', language: 'js,python' });

  // A value that is wrong or unfinished is left out; the ones that are right still filter, and only they are coloured.
  assert.deepEqual(parseQuery('language:java,pyhton'), { language: 'java' });
  assert.deepEqual(parseQuery('language:java,'), { language: 'java' });
  const text = 'x language:java,pyhton,go kind:nope';
  assert.equal(pieces(text).map((p) => p.text).join(''), text);
  assert.deepEqual(pieces(text).filter((p) => p.filters).map((p) => p.text), ['language:java', ',go']);

  // What a click in the rail does: add a value, take it away again, or clear the filter.
  assert.equal(toggle(undefined, 'java'), 'java');
  assert.equal(toggle('java', 'python'), 'java,python');
  assert.equal(toggle('java,python', 'java'), 'python');
  assert.equal(toggle('python', 'python'), undefined);
  assert.equal(toggle('java,python', 'all'), undefined);
});

test('a language with an unofficial implementation is its own kind of entry', async () => {
  const { languageFor, languageName } = await import('../src/registry/display.ts');
  const perl = { instruments: 'language:perl' as const, options: [{ package: 'github:jjatria/perl-opentelemetry' as const, tier: 'third-party' as const }] };
  assert.equal(kindOf(perl), 'language');
  assert.equal(heading(perl), 'Perl');
  assert.equal(typeLabel(perl.instruments), 'Language');
  assert.deepEqual(['ocaml', 'matlab', 'cpp', 'lua'].map(languageName), ['OCaml', 'MATLAB', 'C++', 'Lua']);
  // The language of an entry: what the build read for it, else what its package registry implies.
  assert.deepEqual([languageFor(perl), languageFor(lib), languageFor({ instruments: 'github:a/b', language: 'swift' }), languageFor(app)], ['perl', 'js', 'swift', undefined]);
});

test('a language that is only in the data can still be typed and picked as a filter', async () => {
  const { parseQuery, pieces } = await import('../src/scripts/search.ts');
  assert.deepEqual(parseQuery('language:perl'), {});
  const also = { language: ['perl', 'lua'] };
  assert.deepEqual(parseQuery('language:perl,lu kind:languages', also), { language: 'perl,lua', kind: 'language' });
  assert.deepEqual(pieces('language:perl', also).map((p) => p.filters), [true]);
  // The documented languages that have no package registry of their own are always known.
  assert.deepEqual(parseQuery('language:c++,swift,android'), { language: 'cpp,swift,kotlin' });
});
