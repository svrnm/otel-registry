import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const fx = (p: string) => join(root, 'tests/fixtures', p);

function build(data: string, extra: string[] = []) {
  const out = mkdtempSync(join(tmpdir(), 'registry-'));
  const { GITHUB_TOKEN: _drop, ...env } = process.env;
  const r = spawnSync(
    process.execPath,
    [join(root, 'src/registry/build.ts'), '--data', data, '--explorer', fx('explorer/ecosystem-registry'), '--out', join(out, 'registry.json'), '--report', join(out, 'report.json'), ...extra],
    { env: { ...env, REGISTRY_OFFLINE: '1' }, encoding: 'utf8' },
  );
  const read = (f: string) => JSON.parse(readFileSync(join(out, f), 'utf8'));
  return { status: r.status, output: r.stdout + r.stderr, read };
}

/** A copy of the fixture data plus one record that repeats an Explorer item. */
function withDuplicate() {
  const dir = mkdtempSync(join(tmpdir(), 'data-'));
  cpSync(fx('data'), dir, { recursive: true });
  mkdirSync(join(dir, 'npm/@opentelemetry'), { recursive: true });
  writeFileSync(join(dir, 'npm/@opentelemetry/instrumentation-express.yml'), 'instruments: npm:express\n');
  return dir;
}

test('offline and without a token the build still produces the registry and reports no findings', () => {
  const b = build(fx('data'));
  assert.equal(b.status, 0, b.output);
  const registry = b.read('registry.json');
  const by = (id: string) => registry.find((e: any) => e.instruments === id);
  // Hand-written records and Explorer items that instrument one package share an entry.
  assert.deepEqual(by('npm:@nestjs/core').options, [{ package: 'npm:nestjs-otel', tier: 'third-party' }]);
  assert.deepEqual(by('npm:express').options, [{ package: 'npm:@opentelemetry/instrumentation-express', tier: 'otel', repo: 'https://github.com/open-telemetry/opentelemetry-js-contrib/tree/main/packages/instrumentation-express' }]);
  assert.deepEqual(by('github:kubernetes/kubernetes').options, [{ tier: 'native', docs: 'https://kubernetes.io/docs/concepts/cluster-administration/system-traces/' }]);
  assert.equal(by('web:claude-code').name, 'Claude Code');
  // data/explorer.yml says what the .NET Http instrumentation instruments.
  assert.equal(by('nuget:System.Net.Http').options[0].package, 'nuget:OpenTelemetry.Instrumentation.Http');
  const report = b.read('report.json');
  assert.equal(report.tokenUsed, false);
  assert.deepEqual(report.findings, []);
  assert.equal(report.unmapped.includes('nuget:OpenTelemetry.Instrumentation.AspNetCore'), true);
  assert.equal(report.unmapped.includes('nuget:OpenTelemetry.Instrumentation.Http'), false);
  assert.deepEqual(report.readings.find((r: any) => r.file === 'npm/nestjs-otel.yml'), { file: 'npm/nestjs-otel.yml', instruments: 'npm:@nestjs/core', how: 'written', tier: 'third-party' });
});

test('a record that repeats an Explorer item is reported; it fails the check only when its file changed', () => {
  const data = withDuplicate();
  const untouched = build(data, ['--changed', 'npm/nestjs-otel.yml']);
  assert.equal(untouched.status, 0, untouched.output);
  assert.deepEqual(untouched.read('report.json').findings.map((f: any) => [f.file, f.check]), [['npm/@opentelemetry/instrumentation-express.yml', 'duplicate']]);
  assert.match(untouched.output, /read\s+npm\/nestjs-otel\.yml\s+instruments npm:@nestjs\/core \(written\), tier third-party/);
  const changed = build(data, ['--changed', 'data/npm/@opentelemetry/instrumentation-express.yml']);
  assert.equal(changed.status, 2, changed.output);
  assert.match(changed.output, /instrumentation-express\.yml/);
});

test('a finding the tracking issue already lists does not fail the check; a new one still does', () => {
  const data = withDuplicate();
  const file = 'npm/@opentelemetry/instrumentation-express.yml';
  const mark = { since: '2026-11-01', check: 'duplicate', reason: 'the Ecosystem Explorer already lists this package' };
  const dir = mkdtempSync(join(tmpdir(), 'baseline-'));
  writeFileSync(join(dir, 'known.md'), `<!-- marks\n${JSON.stringify({ [file]: mark })}\n-->`);
  writeFileSync(join(dir, 'other.md'), `<!-- marks\n${JSON.stringify({ 'npm/other.yml': mark })}\n-->`);
  assert.equal(build(data, ['--baseline', join(dir, 'known.md'), '--changed', file]).status, 0);
  assert.equal(build(data, ['--baseline', join(dir, 'other.md'), '--changed', file]).status, 2);
  assert.equal(build(data, ['--baseline', join(dir, 'missing.md'), '--changed', file]).status, 2);
});

test('build exits 1 on an invalid file and names it', () => {
  const b = build(fx('bad-data'));
  assert.equal(b.status, 1, b.output);
  assert.match(b.output, /npm\/bad-id\.yml/);
});
