import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { endpoint, lookupAll, parsePackage, toGithub } from '../src/registry/registries.ts';

const fx = (n: string) => JSON.parse(readFileSync(new URL(`./fixtures/registries/${n}.json`, import.meta.url), 'utf8'));

test('toGithub turns the ways registries spell a repository into one https link', () => {
  assert.equal(toGithub('git+https://github.com/pragmaticivan/nestjs-otel.git'), 'https://github.com/pragmaticivan/nestjs-otel');
  assert.equal(toGithub('git://github.com/a/b.git'), 'https://github.com/a/b');
  assert.equal(toGithub('git@github.com:a/b.git'), 'https://github.com/a/b');
  assert.equal(toGithub('github:a/b'), 'https://github.com/a/b');
  assert.equal(toGithub('https://github.com/a/b/tree/main/x'), 'https://github.com/a/b/tree/main/x');
  assert.equal(toGithub('https://massient.com/'), undefined);
  assert.equal(toGithub(undefined), undefined);
});

test('npm: repository and licence', () => {
  assert.deepEqual(parsePackage('npm', fx('npm')), { exists: true, repo: 'https://github.com/pragmaticivan/nestjs-otel', license: 'Apache-2.0' });
  assert.equal(parsePackage('npm', { ...fx('npm'), deprecated: 'use something else' }).deprecated, true);
  assert.equal(parsePackage('npm', { repository: { url: 'git+https://github.com/a/mono.git', directory: 'packages/x' } }).repo, 'https://github.com/a/mono/tree/HEAD/packages/x');
});

test('pypi: repository, licence, and what the package says it instruments', () => {
  assert.deepEqual(parsePackage('pypi', fx('pypi')), {
    exists: true,
    repo: 'https://github.com/Arize-ai/openinference/tree/main/python/instrumentation/openinference-instrumentation-openai',
    license: 'Apache-2.0',
    declares: ['pypi:openai'],
  });
  const many = { info: { requires_dist: ['Foo_Bar.baz>=1; extra == "instruments"', 'pytest; extra == "test"', "qux ; extra == 'instruments'"] } };
  assert.deepEqual(parsePackage('pypi', many).declares, ['pypi:foo-bar-baz', 'pypi:qux']);
});

test('gem, hex, crates and packagist', () => {
  assert.deepEqual(parsePackage('gem', fx('gem')), {
    exists: true, license: 'Apache-2.0',
    repo: 'https://github.com/open-telemetry/opentelemetry-ruby-contrib/tree/opentelemetry-instrumentation-sidekiq/v0.29.0/instrumentation/sidekiq',
  });
  assert.deepEqual(parsePackage('hex', fx('hex')), {
    exists: true, license: 'Apache-2.0',
    repo: 'https://github.com/open-telemetry/opentelemetry-erlang-contrib/tree/main/instrumentation/opentelemetry_phoenix',
  });
  assert.deepEqual(parsePackage('crates', fx('crates')), { exists: true, repo: 'https://github.com/davidB/tracing-opentelemetry-instrumentation-sdk', license: 'CC0-1.0' });
  assert.deepEqual(parsePackage('packagist', fx('packagist')), { exists: true, repo: 'https://github.com/opentelemetry-php/contrib-auto-laravel', license: 'Apache-2.0' });
  assert.equal(parsePackage('packagist', { packages: { 'a/b': [{ abandoned: true }] } }).deprecated, true);
});

test('cpan: repository, the licence in SPDX terms, and a distribution deleted from CPAN counts as deprecated', () => {
  assert.equal(endpoint('cpan:Plack-Middleware-OpenTelemetry'), 'https://fastapi.metacpan.org/v1/release/Plack-Middleware-OpenTelemetry');
  assert.deepEqual(parsePackage('cpan', fx('cpan')), {
    exists: true, repo: 'https://github.com/jjatria/perl-opentelemetry', license: 'Artistic-1.0-Perl OR GPL-1.0-or-later', about: 'A Perl implementation of the OpenTelemetry standard',
  });
  // Only a "web" link missing: the git address will do. A licence CPAN names in a way with no SPDX id is left to GitHub.
  assert.deepEqual(parsePackage('cpan', { status: 'latest', license: ['open_source'], resources: { repository: { url: 'git://github.com/abh/Plack-Middleware-OpenTelemetry.git' } } }), { exists: true, repo: 'https://github.com/abh/Plack-Middleware-OpenTelemetry' });
  assert.equal(parsePackage('cpan', { status: 'latest', license: ['mit'] }).license, 'MIT');
  assert.equal(parsePackage('cpan', { status: 'backpan' }).deprecated, true);
});

test('pub: the repository, or the homepage where that is one, and a discontinued package counts as deprecated', () => {
  assert.equal(endpoint('pub:dartastic_opentelemetry'), 'https://pub.dev/api/packages/dartastic_opentelemetry');
  assert.deepEqual(parsePackage('pub', fx('pub')), { exists: true, repo: 'https://github.com/Workiva/opentelemetry-dart', about: 'A framework for collecting OpenTelemetry traces from applications.' });
  const pubspec = { repository: 'https://github.com/MindfulSoftwareLLC/dartastic_opentelemetry.git', homepage: 'https://dartastic.io', topics: ['tracing'] };
  assert.deepEqual(parsePackage('pub', { latest: { pubspec } }), { exists: true, repo: 'https://github.com/MindfulSoftwareLLC/dartastic_opentelemetry', about: 'tracing' });
  assert.equal(parsePackage('pub', { isDiscontinued: true, latest: { pubspec: {} } }).deprecated, true);
});

test('nuget: a project page that is not a repository gives no repo; deprecation and unlisting count as deprecated', () => {
  assert.deepEqual(parsePackage('nuget', fx('nuget')), { exists: true });
  const entry = (e: object) => ({ items: [{ items: [{ catalogEntry: e }] }] });
  assert.deepEqual(parsePackage('nuget', entry({ projectUrl: 'https://github.com/a/b', licenseExpression: 'MIT' })), { exists: true, repo: 'https://github.com/a/b', license: 'MIT' });
  assert.equal(parsePackage('nuget', entry({ deprecation: { reasons: ['Legacy'] } })).deprecated, true);
  assert.equal(parsePackage('nuget', entry({ listed: false })).deprecated, true);
});

test('endpoint: one per type that has a registry API', () => {
  assert.equal(endpoint('npm:@fastify/otel'), 'https://registry.npmjs.org/@fastify%2Fotel/latest');
  assert.equal(endpoint('pypi:openai'), 'https://pypi.org/pypi/openai/json');
  assert.equal(endpoint('nuget:MassTransit'), 'https://api.nuget.org/v3/registration5-gz-semver2/masstransit/index.json');
  assert.equal(endpoint('go:database/sql'), undefined);
});

test('lookupAll: found, gone, and no definite answer', async () => {
  const calls: string[] = [];
  const fake = async (url: string | URL | Request) => {
    calls.push(String(url));
    if (String(url).includes('nestjs-otel')) return new Response(JSON.stringify(fx('npm')));
    if (String(url).includes('gone-package')) return new Response('{}', { status: 404 });
    if (String(url).includes('flaky')) return new Response('oops', { status: 503 });
    throw new Error('ECONNRESET');
  };
  const r = await lookupAll(['npm:nestjs-otel', 'npm:gone-package', 'npm:flaky', 'npm:throws', 'npm:nestjs-otel'], fake as typeof fetch, 0);
  assert.equal((r.get('npm:nestjs-otel') as any).license, 'Apache-2.0');
  assert.deepEqual(r.get('npm:gone-package'), { exists: false });
  assert.equal(r.get('npm:flaky'), 'unknown');
  assert.equal(r.get('npm:throws'), 'unknown');
  assert.equal(calls.filter((c) => c.includes('nestjs-otel')).length, 1);
});

test('lookupAll: where there is no registry to ask, nothing can be wrong, and no request is made', async () => {
  const none = async () => { throw new Error('no request expected'); };
  const r = await lookupAll(['go:github.com/XSAM/otelsql', 'go:example.org/x', 'github:nginx/nginx-otel', 'web:claude-code', 'javaagent:jdbc'], none as typeof fetch);
  assert.deepEqual(r.get('go:github.com/XSAM/otelsql'), { exists: true, repo: 'https://github.com/XSAM/otelsql' });
  assert.deepEqual(r.get('go:example.org/x'), { exists: true });
  assert.deepEqual(r.get('github:nginx/nginx-otel'), { exists: true, repo: 'https://github.com/nginx/nginx-otel' });
  assert.deepEqual([r.get('web:claude-code'), r.get('javaagent:jdbc')], [{ exists: true }, { exists: true }]);
});

test('lookupAll: nuget follows the last page when it is not inline', async () => {
  const fake = async (url: string | URL | Request) =>
    new Response(JSON.stringify(String(url).endsWith('index.json') ? { items: [{ '@id': 'https://api.nuget.org/page2.json' }] } : { items: [{ catalogEntry: { projectUrl: 'https://github.com/a/b', licenseExpression: 'MIT' } }] }));
  const r = await lookupAll(['nuget:X'], fake as typeof fetch);
  assert.deepEqual(r.get('nuget:X'), { exists: true, repo: 'https://github.com/a/b', license: 'MIT' });
});

test('maven: the metadata file proves the artifact exists, and its newest POM says where the source is', async () => {
  assert.equal(endpoint('maven:co.elastic.clients:elasticsearch-java'), 'https://repo1.maven.org/maven2/co/elastic/clients/elasticsearch-java/maven-metadata.xml');
  const pages: Record<string, string> = {
    '/a/b/maven-metadata.xml': '<metadata><versioning><latest>2.0-rc1</latest><release>1.2</release></versioning></metadata>',
    '/a/b/1.2/b-1.2.pom': '<project><description>Traces\n  widgets</description><scm><connection>scm:git:git@github.com:acme/widgets.git</connection><url>https://example.com</url></scm></project>',
    // A module of a larger build names its folder; the repository is what is asked about.
    '/a/module/maven-metadata.xml': '<metadata><versioning><release>3</release></versioning></metadata>',
    '/a/module/3/module-3.pom': '<project><scm><url>https://github.com/acme/big.git/tracing/module</url></scm></project>',
    // Says nothing itself: it inherits from a parent, which is not followed.
    '/a/child/maven-metadata.xml': '<metadata><versioning><release>3</release></versioning></metadata>',
    '/a/child/3/child-3.pom': '<project><parent><artifactId>p</artifactId></parent></project>',
    '/a/bare/maven-metadata.xml': '<metadata/>',
    '/a/down/maven-metadata.xml': '<metadata><versioning><release>1</release></versioning></metadata>',
  };
  const fake = async (url: string | URL | Request) => {
    const u = String(url).replace('https://repo1.maven.org/maven2', '');
    if (u.includes('/a/down/1/')) return new Response('busy', { status: 503 });
    return u in pages ? new Response(pages[u]) : new Response('', { status: 404 });
  };
  const r = await lookupAll(['maven:a:b', 'maven:a:module', 'maven:a:child', 'maven:a:bare', 'maven:a:down', 'maven:no.such:thing'], fake as typeof fetch, 0);
  assert.deepEqual(r.get('maven:a:b'), { exists: true, repo: 'https://github.com/acme/widgets', about: 'Traces widgets' });
  assert.deepEqual(r.get('maven:a:module'), { exists: true, repo: 'https://github.com/acme/big' });
  assert.deepEqual(r.get('maven:a:child'), { exists: true });
  assert.deepEqual(r.get('maven:a:bare'), { exists: true });
  // The repository decides the tier, so a POM that did not answer is no answer at all.
  assert.equal(r.get('maven:a:down'), 'unknown');
  assert.deepEqual(r.get('maven:no.such:thing'), { exists: false });
});

test('lookupAll asks again before giving up, and says which lookups got no answer', async () => {
  const { unanswered } = await import('../src/registry/registries.ts');
  const tries: Record<string, number> = {};
  const fake = async (url: string | URL | Request) => {
    const u = String(url);
    tries[u] = (tries[u] ?? 0) + 1;
    if (u.includes('twice-then-fine') && tries[u] < 3) return new Response('busy', { status: 503 });
    if (u.includes('always-down')) throw new Error('ETIMEDOUT');
    return new Response(JSON.stringify(fx('npm')));
  };
  const r = await lookupAll(['npm:twice-then-fine', 'npm:always-down', 'web:x'], fake as typeof fetch, 0);
  assert.equal((r.get('npm:twice-then-fine') as any).exists, true);
  assert.equal(r.get('npm:always-down'), 'unknown');
  assert.equal(Object.entries(tries).find(([u]) => u.includes('always-down'))![1], 3);
  assert.deepEqual(unanswered(r), ['npm:always-down']);
});

test('many packages of one registry reported missing at once is the registry changing, not the packages', async () => {
  const { tooManyMissing } = await import('../src/registry/registries.ts');
  const of = (missing: number, present: number, type = 'nuget') =>
    new Map([...Array.from({ length: missing }, (_, i) => [`${type}:gone${i}`, { exists: false }]), ...Array.from({ length: present }, (_, i) => [`${type}:here${i}`, { exists: true }])]) as any;
  assert.deepEqual(tooManyMissing(of(2, 25)), []);
  // Four gone out of five could be a small ecosystem cleaning up; five out of thirty is a pattern.
  assert.deepEqual(tooManyMissing(of(4, 1)), []);
  assert.match(tooManyMissing(of(8, 22))[0], /8 of 30 nuget/);
  assert.deepEqual(tooManyMissing(of(5, 95)), []);
});

test('only a link that points at a repository is taken as one', () => {
  assert.equal(toGithub('https://github.com/sponsors/alice'), undefined);
  assert.equal(toGithub('https://notgithub.com/a/b'), undefined);
  assert.equal(toGithub('https://www.github.com/a/b'), 'https://github.com/a/b');
  // PyPI lists any number of links; a funding page is not where the source lives.
  const funding = parsePackage('pypi', { info: { project_urls: { Homepage: 'https://example.com', Funding: 'https://github.com/sponsors/alice', Chat: 'https://github.com/orgs/acme/discussions' } } });
  assert.equal(funding.repo, undefined);
  const home = parsePackage('pypi', { info: { project_urls: { Documentation: 'https://github.com/acme/docs', Homepage: 'https://github.com/acme/lib' } } });
  assert.equal(home.repo, 'https://github.com/acme/lib');
});

test('nuget: an unlisted preview on top of a listed release does not make the package withdrawn', () => {
  const entry = (version: string, over: object = {}) => ({ catalogEntry: { version, listed: true, projectUrl: 'https://github.com/acme/x', licenseExpression: 'MIT', ...over } });
  const page = (...items: object[]) => ({ items: [{ items }] });
  assert.equal(parsePackage('nuget', page(entry('1.9.0'), entry('2.0.0-alpha.1', { listed: false }))).deprecated, undefined);
  assert.equal(parsePackage('nuget', page(entry('1.9.0', { deprecation: { reasons: ['Legacy'] } }), entry('2.0.0-alpha.1', { listed: false }))).deprecated, true);
  assert.equal(parsePackage('nuget', page(entry('1.0.0', { listed: false }), entry('1.1.0', { listed: false }))).deprecated, true);
});

test('what a package says about itself is kept, as words to search by', () => {
  assert.equal(parsePackage('npm', { description: 'PostgreSQL client - pure javascript & libpq', keywords: ['database', 'postgres', 'rdbms'] }).about, 'PostgreSQL client - pure javascript & libpq database postgres rdbms');
  assert.equal(parsePackage('pypi', { info: { summary: 'Python client for Redis', keywords: 'Redis, key-value store' } }).about, 'Python client for Redis Redis, key-value store');
  assert.equal(parsePackage('gem', { info: 'A Ruby client\nfor Redis' }).about, 'A Ruby client for Redis');
  assert.equal(parsePackage('crates', { crate: { description: 'Web framework', keywords: ['http', 'web'] } }).about, 'Web framework http web');
  // Long texts are cut: these are search words, not documentation.
  assert.equal(parsePackage('npm', { description: 'x'.repeat(500) }).about!.length, 240);
  assert.equal(parsePackage('npm', {}).about, undefined);
});
