import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
  appendFileSync(join(dir, 'npm.yml'), '"@opentelemetry/instrumentation-express": { instruments: npm:express }\n');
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
  assert.deepEqual(report.readings.find((r: any) => r.id === 'npm:nestjs-otel'), { id: 'npm:nestjs-otel', instruments: 'npm:@nestjs/core', how: 'written', tier: 'third-party' });
});

const DUPLICATE = 'npm:@opentelemetry/instrumentation-express';

test('a record that repeats an Explorer item is reported; it fails the check only when the pull request changed that record', () => {
  const data = withDuplicate();
  // The base branch already has it: reported, and nobody is blocked.
  const untouched = build(data, ['--base', data]);
  assert.equal(untouched.status, 0, untouched.output);
  assert.deepEqual(untouched.read('report.json').findings.map((f: any) => [f.id, f.check]), [[DUPLICATE, 'duplicate']]);
  assert.doesNotMatch(untouched.output, /^read /m);
  // The pull request adds it: only that record counts as changed, not the rest of its file.
  const changed = build(data, ['--base', fx('data')]);
  assert.equal(changed.status, 2, changed.output);
  assert.match(changed.output, /read\s+npm:@opentelemetry\/instrumentation-express\s+instruments npm:express \(written\), tier otel/);
  assert.doesNotMatch(changed.output, /read\s+npm:nestjs-otel/);
  assert.match(changed.output, /1 new finding\(s\) in changed records: npm:@opentelemetry\/instrumentation-express/);
});

test('a record whose line was edited counts as changed, and is shown as it is now read', () => {
  const data = mkdtempSync(join(tmpdir(), 'data-'));
  cpSync(fx('data'), data, { recursive: true });
  writeFileSync(join(data, 'npm.yml'), readFileSync(join(data, 'npm.yml'), 'utf8').replace('npm:@nestjs/core', 'npm:@nestjs/common'));
  const b = build(data, ['--base', fx('data')]);
  assert.equal(b.status, 0, b.output);
  assert.deepEqual(b.output.match(/^read .*$/gm), ['read    npm:nestjs-otel  instruments npm:@nestjs/common (written), tier third-party']);
});

test('when the base branch cannot be read, every record counts as changed', () => {
  const b = build(withDuplicate(), ['--base', join(tmpdir(), 'no-such-data-dir')]);
  assert.equal(b.status, 2, b.output);
  assert.match(b.output, /read\s+npm:nestjs-otel/);
});

test('a finding the tracking issue already lists does not fail the check; a new one still does', () => {
  const data = withDuplicate();
  const mark = { since: '2026-11-01', check: 'duplicate', reason: 'the Ecosystem Explorer already lists this package' };
  const dir = mkdtempSync(join(tmpdir(), 'baseline-'));
  writeFileSync(join(dir, 'known.md'), `<!-- marks\n${JSON.stringify({ [DUPLICATE]: mark })}\n-->`);
  writeFileSync(join(dir, 'other.md'), `<!-- marks\n${JSON.stringify({ 'npm:other': mark })}\n-->`);
  const base = ['--base', fx('data')];
  assert.equal(build(data, ['--baseline', join(dir, 'known.md'), ...base]).status, 0);
  assert.equal(build(data, ['--baseline', join(dir, 'other.md'), ...base]).status, 2);
  assert.equal(build(data, ['--baseline', join(dir, 'missing.md'), ...base]).status, 2);
});

test('build exits 1 on an invalid record and names it', () => {
  const b = build(fx('bad-data'));
  assert.equal(b.status, 1, b.output);
  assert.match(b.output, /npm\.yml: bad-id: /);
});
