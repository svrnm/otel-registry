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
  const r = await lookupAll(['npm:nestjs-otel', 'npm:gone-package', 'npm:flaky', 'npm:throws', 'npm:nestjs-otel'], fake as typeof fetch);
  assert.equal((r.get('npm:nestjs-otel') as any).license, 'Apache-2.0');
  assert.deepEqual(r.get('npm:gone-package'), { exists: false });
  assert.equal(r.get('npm:flaky'), 'unknown');
  assert.equal(r.get('npm:throws'), 'unknown');
  assert.equal(calls.filter((c) => c.includes('nestjs-otel')).length, 1);
});

test('lookupAll: Go and GitHub ids need no request; the web and agent modules have no answer', async () => {
  const none = async () => { throw new Error('no request expected'); };
  const r = await lookupAll(['go:github.com/XSAM/otelsql', 'go:example.org/x', 'github:nginx/nginx-otel', 'web:claude-code', 'javaagent:jdbc'], none as typeof fetch);
  assert.deepEqual(r.get('go:github.com/XSAM/otelsql'), { exists: true, repo: 'https://github.com/XSAM/otelsql' });
  assert.equal(r.get('go:example.org/x'), 'unknown');
  assert.deepEqual(r.get('github:nginx/nginx-otel'), { exists: true, repo: 'https://github.com/nginx/nginx-otel' });
  assert.deepEqual([r.get('web:claude-code'), r.get('javaagent:jdbc')], ['unknown', 'unknown']);
});

test('lookupAll: nuget follows the last page when it is not inline', async () => {
  const fake = async (url: string | URL | Request) =>
    new Response(JSON.stringify(String(url).endsWith('index.json') ? { items: [{ '@id': 'https://api.nuget.org/page2.json' }] } : { items: [{ catalogEntry: { projectUrl: 'https://github.com/a/b', licenseExpression: 'MIT' } }] }));
  const r = await lookupAll(['nuget:X'], fake as typeof fetch);
  assert.deepEqual(r.get('nuget:X'), { exists: true, repo: 'https://github.com/a/b', license: 'MIT' });
});

test('maven: existence is the artifact metadata file on Maven Central', async () => {
  assert.equal(endpoint('maven:co.elastic.clients:elasticsearch-java'), 'https://repo1.maven.org/maven2/co/elastic/clients/elasticsearch-java/maven-metadata.xml');
  const fake = async (url: string | URL | Request) => (String(url).includes('elasticsearch-java') ? new Response('<metadata/>') : new Response('', { status: 404 }));
  const r = await lookupAll(['maven:co.elastic.clients:elasticsearch-java', 'maven:no.such:thing'], fake as typeof fetch);
  assert.deepEqual(r.get('maven:co.elastic.clients:elasticsearch-java'), { exists: true });
  assert.deepEqual(r.get('maven:no.such:thing'), { exists: false });
});
