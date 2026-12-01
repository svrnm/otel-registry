import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { loadRecords, parseRecords, removeRecords, TIERS } from '../src/registry/records.ts';

const fixtures = new URL('./fixtures/', import.meta.url).pathname;
const one = (file: string, text: string) => parseRecords(file, text)[0];

test('tiers are in priority order', () => {
  assert.deepEqual([...TIERS], ['native', 'first-party', 'otel', 'third-party']);
});

test('the file is the ecosystem, the key is the package, and the value says what it instruments', () => {
  assert.deepEqual(parseRecords('npm.yml', 'nestjs-otel: { instruments: npm:@nestjs/core }\n"@fastify/otel":\n  instruments: npm:fastify\n'), [
    { id: 'npm:nestjs-otel', instruments: 'npm:@nestjs/core' },
    { id: 'npm:@fastify/otel', instruments: 'npm:fastify' },
  ]);
  assert.equal(one('go.yml', 'github.com/XSAM/otelsql: { instruments: go:database/sql }\n').id, 'go:github.com/XSAM/otelsql');
  assert.equal(one('maven.yml', 'io.grpc:grpc-core:\n').id, 'maven:io.grpc:grpc-core');
  assert.equal(one('github.yml', 'kubernetes/kubernetes:\n').id, 'github:kubernetes/kubernetes');
});

test('a key with nothing after it, or only a comment under it, is a valid record', () => {
  assert.deepEqual(parseRecords('pypi.yml', 'x:\ny:\n  # PyPI says what this instruments.\n'), [{ id: 'pypi:x' }, { id: 'pypi:y' }]);
  assert.deepEqual(parseRecords('pypi.yml', '# Nothing yet.\n'), []);
});

test('docs, tier and license are optional', () => {
  const r = one('nuget.yml', 'MassTransit:\n  docs: https://masstransit.io/documentation/configuration/observability\n  tier: native\n  license: Apache-2.0\n');
  assert.deepEqual([r.docs, r.tier, r.license], ['https://masstransit.io/documentation/configuration/observability', 'native', 'Apache-2.0']);
});

test('a closed product needs a name and a docs link; nothing else may have a name', () => {
  assert.equal(one('web.yml', 'claude-code: { name: Claude Code, docs: https://code.claude.com/docs }\n').name, 'Claude Code');
  assert.throws(() => parseRecords('web.yml', 'claude-code: { docs: https://code.claude.com/docs }\n'), /web\.yml: claude-code: .*name/);
  assert.throws(() => parseRecords('web.yml', 'claude-code: { name: Claude Code }\n'), /docs/);
  assert.throws(() => parseRecords('npm.yml', 'x: { name: X }\n'), /name/);
});

test('rejects a file that is no ecosystem, a malformed instruments, itself as instruments, unknown fields, bad tier', () => {
  assert.throws(() => parseRecords('bower.yml', 'jquery:\n'), /bower\.yml.*npm\.yml/);
  assert.throws(() => parseRecords('npm.yml', 'x: { instruments: express }\n'), /npm\.yml: x: .*instruments/);
  assert.throws(() => parseRecords('npm.yml', 'x: { instruments: npm:x }\n'), /itself/);
  assert.throws(() => parseRecords('npm.yml', 'x: { title: X }\n'), /npm\.yml: x: /);
  assert.throws(() => parseRecords('npm.yml', 'x: { tier: gold }\n'), /tier/);
  assert.throws(() => parseRecords('npm.yml', 'x: { docs: not-a-link }\n'), /docs/);
  // The value is the record's fields, not what it instruments.
  assert.throws(() => parseRecords('npm.yml', 'x: npm:express\n'), /npm\.yml: x: /);
  assert.throws(() => parseRecords('npm.yml', '- x\n'), /npm\.yml/);
});

test('every bad record in a file is reported, not only the first', () => {
  assert.throws(() => parseRecords('npm.yml', 'a: { tier: gold }\nok:\nb: { title: B }\n'), (e: Error) => /npm\.yml: a: /.test(e.message) && /npm\.yml: b: /.test(e.message));
});

test('a package written twice in one file is refused', () => {
  assert.throws(() => parseRecords('npm.yml', 'x: { instruments: npm:a }\nx: { instruments: npm:b }\n'), /npm\.yml.*duplicate/is);
});

test('loadRecords reads every file, sorted by id, and skips explorer.yml', () => {
  assert.deepEqual(loadRecords(fixtures + 'data').map((r) => r.id), [
    'github:kubernetes/kubernetes', 'npm:@fastify/otel', 'npm:nestjs-otel', 'nuget:OpenTelemetry.Instrumentation.StackExchangeRedis',
    'pypi:openinference-instrumentation-openai', 'web:claude-code',
  ]);
});

test('loadRecords reports all bad records at once', () => {
  assert.throws(() => loadRecords(fixtures + 'bad-data'), (e: Error) => ['npm.yml: bad-id: ', 'npm.yml: unknown-field: ', 'bower.yml'].every((f) => e.message.includes(f)));
});

test('a folder or a stray file among the data is refused, not silently skipped', () => {
  const dir = mkdtempSync(`${tmpdir()}/records-`);
  mkdirSync(`${dir}/npm`);
  writeFileSync(`${dir}/npm/x.yml`, 'instruments: npm:a\n');
  writeFileSync(`${dir}/pypi.yaml`, 'x:\n');
  writeFileSync(`${dir}/.DS_Store`, '');
  assert.throws(() => loadRecords(dir), (e: Error) => /^npm: /m.test(e.message) && /^pypi\.yaml: /m.test(e.message) && !e.message.includes('.DS_Store'));
});

test('repo is an optional override for when the registry has it wrong', () => {
  assert.equal(one('hex.yml', 'x: { repo: https://github.com/open-telemetry/opentelemetry-erlang-contrib/tree/main/instrumentation/x }\n').repo, 'https://github.com/open-telemetry/opentelemetry-erlang-contrib/tree/main/instrumentation/x');
  assert.throws(() => parseRecords('hex.yml', 'x: { repo: github.com/a/b }\n'), /repo/);
});

test('a language can be what a record instruments, but is never a record itself', () => {
  assert.equal(one('cpan.yml', 'OpenTelemetry: { instruments: language:perl }\n').instruments, 'language:perl');
  assert.throws(() => parseRecords('language.yml', 'perl:\n'), /language\.yml: perl: .*implementation/);
});

const NPM = `# npm packages.

"@fastify/otel": { instruments: npm:fastify }
# A note that belongs to no record.
gone:
  instruments: npm:express
  # Why this one is special.
  docs: https://gone.example/otel

nestjs-otel: { instruments: npm:@nestjs/core }
`;

test('removing a record takes its lines and leaves every other line as it was', () => {
  assert.equal(removeRecords(NPM, ['gone']), NPM.replace(/gone:\n(  .*\n)+/, ''));
  assert.equal(removeRecords(NPM, ['@fastify/otel', 'nestjs-otel']), NPM.replace(/"@fastify.*\n/, '').replace(/nestjs-otel.*\n/, ''));
  // A record that is no longer there is nothing to remove.
  assert.equal(removeRecords(NPM, ['never-there']), NPM);
});

test('removing refuses to write a file it cannot edit line by line', () => {
  // A blank line inside a record: where the record ends cannot be told from its lines alone.
  assert.throws(() => removeRecords('a:\n  instruments: npm:x\n\n  docs: https://a.example\nb:\n', ['a']), /by hand/);
  // Removing the last record leaves a file of comments, which is fine.
  assert.equal(removeRecords('# npm packages.\na:\n', ['a']), '# npm packages.\n');
});
