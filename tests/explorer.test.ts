import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyExplorerMap, readExplorer, readExplorerMap } from '../src/registry/explorer.ts';

const FIX = new URL('./fixtures/explorer/ecosystem-registry', import.meta.url).pathname;
const DATA = new URL('./fixtures/data', import.meta.url).pathname;
const of = (type: string) => readExplorer(FIX).filter((r) => r.id.startsWith(`${type}:`));

test('python: the id is the PyPI package, and instruments is what the Explorer declares', () => {
  const r = of('pypi');
  assert.deepEqual(r.map((x) => [x.id, x.instruments]), [
    ['pypi:opentelemetry-instrumentation-django', 'pypi:django'],
    ['pypi:opentelemetry-instrumentation-wsgi', undefined],
  ]);
  assert.equal(r[0].repo, 'https://github.com/open-telemetry/opentelemetry-python-contrib/tree/main/instrumentation/opentelemetry-instrumentation-django');
});

test('javascript: the id is the npm package, read from the latest version', () => {
  const r = of('npm');
  assert.deepEqual(r.map((x) => [x.id, x.instruments]), [
    ['npm:@opentelemetry/browser-instrumentation', undefined],
    ['npm:@opentelemetry/instrumentation-express', 'npm:express'],
    ['npm:@opentelemetry/instrumentation-winston', 'npm:winston'],
  ]);
});

test('java: agent modules for one Maven artifact are one record', () => {
  const r = of('javaagent');
  assert.deepEqual(r.map((x) => [x.id, x.instruments]), [
    ['javaagent:jdbc', undefined],
    ['javaagent:jedis', 'maven:redis.clients:jedis'],
    ['javaagent:spring-webmvc', 'maven:org.springframework:spring-webmvc'],
  ]);
  assert.match(r[2].repo, /opentelemetry-java-instrumentation\/tree\/main\/instrumentation\/spring\/spring-webmvc$/);
  assert.equal(readExplorer(FIX).some((x) => x.id.includes('old-only')), false);
});

test('dotnet: only OpenTelemetry.Instrumentation.* of the highest version; nothing says what they instrument', () => {
  assert.deepEqual(of('nuget').map((x) => [x.id, x.instruments]), [
    ['nuget:OpenTelemetry.Instrumentation.AspNetCore', undefined],
    ['nuget:OpenTelemetry.Instrumentation.Http', undefined],
  ]);
});

test('an ecosystem with zero items, or a missing one, throws naming the ecosystem', () => {
  for (const [ecosystem, remove] of [['python', ['python/opentelemetry-instrumentation-wsgi', 'python/opentelemetry-instrumentation-django']], ['dotnet', ['dotnet']]] as const) {
    const dir = mkdtempSync(join(tmpdir(), 'explorer-'));
    try {
      cpSync(FIX, dir, { recursive: true });
      for (const r of remove) rmSync(join(dir, r), { recursive: true });
      assert.throws(() => readExplorer(dir), new RegExp(ecosystem));
    } finally {
      rmSync(dir, { recursive: true });
    }
  }
});

test('the explorer map fills in what an item instruments, and only where the Explorer is silent or the map disagrees', () => {
  const map = readExplorerMap(DATA);
  assert.deepEqual([...map], [['nuget:OpenTelemetry.Instrumentation.Http', 'nuget:System.Net.Http']]);
  const r = applyExplorerMap(readExplorer(FIX), map);
  assert.equal(r.find((x) => x.id === 'nuget:OpenTelemetry.Instrumentation.Http')!.instruments, 'nuget:System.Net.Http');
  assert.equal(r.find((x) => x.id === 'npm:@opentelemetry/instrumentation-express')!.instruments, 'npm:express');
  assert.equal(readExplorerMap(FIX).size, 0);
});

test('a malformed explorer map is an error that names the file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'map-'));
  try {
    writeFileSync(join(dir, 'explorer.yml'), 'nuget:X: StackExchange.Redis\n');
    assert.throws(() => readExplorerMap(dir), /explorer\.yml/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('java: two artifacts whose modules share a base name still get distinct ids', () => {
  const dir = mkdtempSync(join(tmpdir(), 'explorer-'));
  try {
    cpSync(FIX, dir, { recursive: true });
    writeFileSync(join(dir, 'java/javaagent/v2.34.0/instrumentation.yaml'), [
      'libraries:',
      '  - { name: okhttp-2.2, source_path: instrumentation/okhttp/okhttp-2.2, javaagent_target_versions: ["com.squareup.okhttp:okhttp:[2.2,3)"] }',
      '  - { name: okhttp-3.0, source_path: instrumentation/okhttp/okhttp-3.0, javaagent_target_versions: ["com.squareup.okhttp3:okhttp:[3.0,)"] }',
    ].join('\n'));
    const r = readExplorer(dir).filter((x) => x.id.startsWith('javaagent:'));
    assert.deepEqual(r.map((x) => [x.id, x.instruments]), [['javaagent:okhttp-2.2', 'maven:com.squareup.okhttp:okhttp'], ['javaagent:okhttp-3.0', 'maven:com.squareup.okhttp3:okhttp']]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

const withJava = (lines: string[], run: (dir: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), 'explorer-'));
  try {
    cpSync(FIX, dir, { recursive: true });
    writeFileSync(join(dir, 'java/javaagent/v2.34.0/instrumentation.yaml'), ['libraries:', ...lines].join('\n'));
    run(dir);
  } finally {
    rmSync(dir, { recursive: true });
  }
};

test('java: a module is listed under every library it names; builds of one library for several Scala versions count once', () => {
  withJava([
    '  - { name: apache-httpclient-4.0, source_path: instrumentation/apache-httpclient/apache-httpclient-4.0, javaagent_target_versions: ["io.dropwizard:dropwizard-client:(,3.0.0)", "org.apache.httpcomponents:httpclient:[4.0,)"] }',
    '  - { name: akka-actor-2.3, source_path: instrumentation/akka/akka-actor-2.3, javaagent_target_versions: ["com.typesafe.akka:akka-actor_2.11:[2.3,)", "com.typesafe.akka:akka-actor_2.12:[2.3,)", "com.typesafe.akka:akka-actor_2.13:[2.3,)"] }',
  ], (dir) => {
    const r = readExplorer(dir).filter((x) => x.id.startsWith('javaagent:'));
    assert.deepEqual(r.map((x) => [x.id, x.instruments]).sort(), [
      ['javaagent:akka-actor', 'maven:com.typesafe.akka:akka-actor_2.11'],
      ['javaagent:apache-httpclient-4.0', 'maven:io.dropwizard:dropwizard-client'],
      ['javaagent:apache-httpclient-4.0', 'maven:org.apache.httpcomponents:httpclient'],
    ]);
  });
});

test('a renamed field in the Explorer data stops the build instead of quietly unlinking everything', () => {
  // Every Java module has lost the field that says what it instruments.
  withJava(['  - { name: jedis-4.0, source_path: instrumentation/jedis/jedis-4.0, targets: ["redis.clients:jedis:[4.0,)"] }'], (dir) => {
    assert.throws(() => readExplorer(dir), /java.*none of the 1 items says what it instruments/s);
  });
  // Most modules have lost a field the registry needs to list them at all.
  withJava([
    '  - { name: jedis-4.0, source_path: instrumentation/jedis/jedis-4.0, javaagent_target_versions: ["redis.clients:jedis:[4.0,)"] }',
    '  - { name: a-1.0, path: instrumentation/a }',
    '  - { name: b-1.0, path: instrumentation/b }',
  ], (dir) => {
    assert.throws(() => readExplorer(dir), /java.*2 of 3 items lack a field/s);
  });
});

test('one mapping for a module that names several libraries does not list it twice', () => {
  const twice = [
    { id: 'javaagent:x' as const, instruments: 'maven:a.b:c' as const, repo: 'https://github.com/o/r' },
    { id: 'javaagent:x' as const, instruments: 'maven:d.e:f' as const, repo: 'https://github.com/o/r' },
  ];
  assert.deepEqual(applyExplorerMap(twice, new Map([['javaagent:x', 'maven:g.h:i']] as const)), [{ ...twice[0], instruments: 'maven:g.h:i' }]);
});
