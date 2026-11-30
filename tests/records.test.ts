import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadRecords, parseRecord, TIERS } from '../src/registry/records.ts';

const fixtures = new URL('./fixtures/', import.meta.url).pathname;

test('tiers are in priority order', () => {
  assert.deepEqual([...TIERS], ['native', 'first-party', 'otel', 'third-party']);
});

test('the path is the id; the file says what it instruments', () => {
  assert.deepEqual(parseRecord('npm/nestjs-otel.yml', 'instruments: npm:@nestjs/core\n'), { file: 'npm/nestjs-otel.yml', id: 'npm:nestjs-otel', instruments: 'npm:@nestjs/core' });
  assert.equal(parseRecord('go/github.com/XSAM/otelsql.yml', 'instruments: go:database/sql\n').id, 'go:github.com/XSAM/otelsql');
});

test('an empty file, or one with only a comment, is a valid record', () => {
  assert.deepEqual(parseRecord('pypi/x.yml', ''), { file: 'pypi/x.yml', id: 'pypi:x' });
  assert.deepEqual(parseRecord('pypi/x.yml', '# PyPI says what this instruments.\n'), { file: 'pypi/x.yml', id: 'pypi:x' });
});

test('docs, tier and license are optional', () => {
  const r = parseRecord('nuget/MassTransit.yml', 'docs: https://masstransit.io/documentation/configuration/observability\ntier: native\nlicense: Apache-2.0\n');
  assert.deepEqual([r.docs, r.tier, r.license], ['https://masstransit.io/documentation/configuration/observability', 'native', 'Apache-2.0']);
});

test('a closed product needs a name and a docs link; nothing else may have a name', () => {
  assert.equal(parseRecord('web/claude-code.yml', 'name: Claude Code\ndocs: https://code.claude.com/docs\n').name, 'Claude Code');
  assert.throws(() => parseRecord('web/claude-code.yml', 'docs: https://code.claude.com/docs\n'), /web\/claude-code\.yml.*name/s);
  assert.throws(() => parseRecord('web/claude-code.yml', 'name: Claude Code\n'), /docs/);
  assert.throws(() => parseRecord('npm/x.yml', 'name: X\n'), /name/);
});

test('rejects a path that is not an id, a malformed instruments, itself as instruments, unknown fields, bad tier', () => {
  assert.throws(() => parseRecord('bower/jquery.yml', ''), /bower\/jquery\.yml/);
  assert.throws(() => parseRecord('npm/x.yml', 'instruments: express\n'), /instruments/);
  assert.throws(() => parseRecord('npm/x.yml', 'instruments: npm:x\n'), /itself/);
  assert.throws(() => parseRecord('npm/x.yml', 'title: X\n'), /npm\/x\.yml/);
  assert.throws(() => parseRecord('npm/x.yml', 'tier: gold\n'), /tier/);
  assert.throws(() => parseRecord('npm/x.yml', 'docs: not-a-link\n'), /docs/);
});

test('loadRecords reads every file, sorted by id, and skips explorer.yml', () => {
  assert.deepEqual(loadRecords(fixtures + 'data').map((r) => r.id), [
    'github:kubernetes/kubernetes', 'npm:@fastify/otel', 'npm:nestjs-otel', 'nuget:OpenTelemetry.Instrumentation.StackExchangeRedis',
    'pypi:openinference-instrumentation-openai', 'web:claude-code',
  ]);
});

test('loadRecords reports all bad files at once', () => {
  assert.throws(() => loadRecords(fixtures + 'bad-data'), (e: Error) => ['npm/bad-id.yml', 'npm/unknown-field.yml', 'bower/jquery.yml'].every((f) => e.message.includes(f)));
});

test('repo is an optional override for when the registry has it wrong', () => {
  assert.equal(parseRecord('hex/x.yml', 'repo: https://github.com/open-telemetry/opentelemetry-erlang-contrib/tree/main/instrumentation/x\n').repo, 'https://github.com/open-telemetry/opentelemetry-erlang-contrib/tree/main/instrumentation/x');
  assert.throws(() => parseRecord('hex/x.yml', 'repo: github.com/a/b\n'), /repo/);
});

test('a language can be what a record instruments, but is never a record itself', () => {
  assert.equal(parseRecord('github/jjatria/perl-opentelemetry.yml', 'instruments: language:perl\n').instruments, 'language:perl');
  assert.throws(() => parseRecord('language/perl.yml', ''), /language\/perl\.yml.*implementation/s);
});

test('two files that spell the same id are an error', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(`${tmpdir()}/records-`);
  mkdirSync(`${dir}/npm`);
  writeFileSync(`${dir}/npm/x.yml`, 'instruments: npm:a\n');
  writeFileSync(`${dir}/npm/x.yaml`, 'instruments: npm:b\n');
  assert.throws(() => loadRecords(dir), /npm:x.*npm\/x\.yaml.*npm\/x\.yml|npm:x.*npm\/x\.yml.*npm\/x\.yaml/s);
});
