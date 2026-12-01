import { test } from 'node:test';
import assert from 'node:assert/strict';
import { idFromPath, languageOf, nameOf, pageOf, parseId, repoFromId, typeOf } from '../src/registry/ids.ts';

test('an id is a type and a name; unknown types and malformed ids are rejected', () => {
  assert.deepEqual(parseId('npm:@nestjs/core'), { type: 'npm', name: '@nestjs/core' });
  assert.deepEqual(parseId('maven:co.elastic.clients:elasticsearch-java'), { type: 'maven', name: 'co.elastic.clients:elasticsearch-java' });
  assert.equal(parseId('bower:jquery'), undefined);
  assert.equal(parseId('npm:'), undefined);
  assert.equal(parseId('express'), undefined);
  assert.equal(typeOf('gem:rails'), 'gem');
  assert.equal(nameOf('gem:rails'), 'rails');
});

test('the path of a file is its id', () => {
  assert.equal(idFromPath('npm/nestjs-otel.yml'), 'npm:nestjs-otel');
  assert.equal(idFromPath('npm/@fastify/otel.yml'), 'npm:@fastify/otel');
  assert.equal(idFromPath('go/github.com/XSAM/otelsql.yml'), 'go:github.com/XSAM/otelsql');
  assert.equal(idFromPath('maven/co.elastic.clients/elasticsearch-java.yml'), 'maven:co.elastic.clients:elasticsearch-java');
  assert.equal(idFromPath('github/kubernetes/kubernetes.yml'), 'github:kubernetes/kubernetes');
  assert.equal(idFromPath('web/claude-code.yml'), 'web:claude-code');
  assert.equal(idFromPath('bower/jquery.yml'), undefined);
  assert.equal(idFromPath('npm.yml'), undefined);
});

test('the language follows from the type; GitHub and the web have none', () => {
  assert.deepEqual(['npm:x', 'pypi:x', 'gem:x', 'nuget:x', 'maven:g:a', 'go:x', 'crates:x', 'hex:x', 'packagist:v/x', 'javaagent:x'].map((id) => languageOf(id as any)),
    ['js', 'python', 'ruby', 'dotnet', 'java', 'go', 'rust', 'erlang', 'php', 'java']);
  assert.equal(languageOf('github:kubernetes/kubernetes'), undefined);
  assert.equal(languageOf('web:claude-code'), undefined);
});

test('every type but web has a page for its ids', () => {
  assert.equal(pageOf('npm:@nestjs/core'), 'https://www.npmjs.com/package/@nestjs/core');
  assert.equal(pageOf('pypi:openai'), 'https://pypi.org/project/openai/');
  assert.equal(pageOf('gem:sidekiq'), 'https://rubygems.org/gems/sidekiq');
  assert.equal(pageOf('nuget:MassTransit'), 'https://www.nuget.org/packages/MassTransit');
  assert.equal(pageOf('maven:co.elastic.clients:elasticsearch-java'), 'https://central.sonatype.com/artifact/co.elastic.clients/elasticsearch-java');
  assert.equal(pageOf('go:database/sql'), 'https://pkg.go.dev/database/sql');
  assert.equal(pageOf('crates:axum'), 'https://crates.io/crates/axum');
  assert.equal(pageOf('hex:phoenix'), 'https://hex.pm/packages/phoenix');
  assert.equal(pageOf('packagist:laravel/framework'), 'https://packagist.org/packages/laravel/framework');
  assert.equal(pageOf('github:kubernetes/kubernetes'), 'https://github.com/kubernetes/kubernetes');
  assert.equal(pageOf('github:open-telemetry/opentelemetry-android/instrumentation/anr'), 'https://github.com/open-telemetry/opentelemetry-android/tree/HEAD/instrumentation/anr');
  assert.equal(pageOf('web:claude-code'), undefined);
});

test('CPAN and pub.dev are types too: a distribution is Perl, a pub package is Dart', async () => {
  const { idFromPath } = await import('../src/registry/ids.ts');
  assert.deepEqual(parseId('cpan:Plack-Middleware-OpenTelemetry'), { type: 'cpan', name: 'Plack-Middleware-OpenTelemetry' });
  assert.equal(idFromPath('cpan/Plack-Middleware-OpenTelemetry.yml'), 'cpan:Plack-Middleware-OpenTelemetry');
  assert.equal(idFromPath('pub/dartastic_opentelemetry.yml'), 'pub:dartastic_opentelemetry');
  assert.deepEqual([languageOf('cpan:Plack'), languageOf('pub:opentelemetry_wk')], ['perl', 'dart']);
  assert.equal(pageOf('cpan:Plack'), 'https://metacpan.org/dist/Plack');
  assert.equal(pageOf('pub:opentelemetry_wk'), 'https://pub.dev/packages/opentelemetry_wk');
});

test('a repository follows from the id for GitHub and for Go modules', () => {
  assert.equal(repoFromId('github:nginx/nginx-otel'), 'https://github.com/nginx/nginx-otel');
  assert.equal(repoFromId('github:open-telemetry/opentelemetry-android/instrumentation/anr'), 'https://github.com/open-telemetry/opentelemetry-android/tree/HEAD/instrumentation/anr');
  assert.equal(repoFromId('go:github.com/XSAM/otelsql'), 'https://github.com/XSAM/otelsql');
  assert.equal(repoFromId('go:github.com/signalfx/splunk-otel-go/instrumentation/database/sql/splunksql'), 'https://github.com/signalfx/splunk-otel-go/tree/HEAD/instrumentation/database/sql/splunksql');
  assert.equal(repoFromId('go:go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp'), 'https://github.com/open-telemetry/opentelemetry-go-contrib/tree/HEAD/instrumentation/net/http/otelhttp');
  assert.equal(repoFromId('go:database/sql'), 'https://github.com/golang/go');
  assert.equal(repoFromId('go:google.golang.org/grpc'), 'https://github.com/grpc/grpc-go');
  assert.equal(repoFromId('go:example.org/unknown/module'), undefined);
  assert.equal(repoFromId('npm:express'), undefined);
});

test('a language is an id too, for what implements OpenTelemetry in it', async () => {
  const { languageCode } = await import('../src/registry/ids.ts');
  assert.deepEqual(parseId('language:perl'), { type: 'language', name: 'perl' });
  assert.equal(languageOf('language:perl'), 'perl');
  assert.equal(pageOf('language:perl'), undefined);
  assert.equal(repoFromId('language:perl'), undefined);
  // What GitHub calls a repository's main language, as the registry's own code for it.
  assert.deepEqual(['C++', 'C', 'C#', 'TypeScript', 'Elixir', 'Kotlin', 'MATLAB', 'Jupyter Notebook'].map(languageCode), ['cpp', 'cpp', 'dotnet', 'js', 'erlang', 'kotlin', 'matlab', 'jupyter-notebook']);
});

test('a Maven id needs a group and an artifact', () => {
  assert.equal(parseId('maven:foo'), undefined);
  assert.equal(parseId('maven:io.grpc:'), undefined);
  assert.equal(idFromPath('maven/foo.yml'), undefined);
  assert.equal(idFromPath('maven/io.grpc/grpc-core.yml'), 'maven:io.grpc:grpc-core');
});
