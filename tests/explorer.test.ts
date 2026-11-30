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
