import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRegistry } from '../src/registry/merge.ts';
import type { Instrumentation } from '../src/registry/resolve.ts';
import type { Lookup, PackageInfo } from '../src/registry/registries.ts';
import type { CncfLevel } from '../src/registry/facts.ts';
import type { Finding } from '../src/registry/checks.ts';
import type { Id } from '../src/registry/ids.ts';

const item = (id: Id, over: Partial<Instrumentation> = {}): Instrumentation => ({ id, file: `${id.replace(':', '/')}.yml`, instruments: 'npm:@nestjs/core', self: false, how: 'written', tier: 'third-party', ...over });
const lookup = (o: Record<string, PackageInfo>): Lookup => new Map(Object.entries(o) as [Id, PackageInfo][]);
const noLookup = lookup({});
const noCncf = new Map<string, CncfLevel>();
const marked = (file: string): Finding => ({ file, check: 'abandoned', reason: 'archived' });

test('everything that instruments one package is one entry, best tier first', () => {
  const r = buildRegistry([
    item('npm:nestjs-otel', { repo: 'https://github.com/pragmaticivan/nestjs-otel', license: 'Apache-2.0' }),
    item('npm:@opentelemetry/instrumentation-nestjs-core', { file: undefined, tier: 'otel', how: 'explorer', license: 'Apache-2.0' }),
    item('npm:another-nest-otel', { license: 'MIT' }),
  ], noLookup, noCncf, []);
  assert.deepEqual(r, [{
    instruments: 'npm:@nestjs/core',
    options: [
      { package: 'npm:@opentelemetry/instrumentation-nestjs-core', tier: 'otel', license: 'Apache-2.0' },
      { package: 'npm:another-nest-otel', tier: 'third-party', license: 'MIT' },
      { package: 'npm:nestjs-otel', tier: 'third-party', repo: 'https://github.com/pragmaticivan/nestjs-otel', license: 'Apache-2.0' },
    ],
  }]);
});

test('native support is an option without a package: it is the entry itself', () => {
  const k8s = item('github:kubernetes/kubernetes', { instruments: 'github:kubernetes/kubernetes', self: true, how: 'itself', tier: 'native', docs: 'https://kubernetes.io/docs/x', license: 'Apache-2.0', repo: 'https://github.com/kubernetes/kubernetes' });
  const [e] = buildRegistry([k8s], noLookup, new Map([['kubernetes/kubernetes', 'graduated' as CncfLevel]]), []);
  assert.deepEqual(e, { instruments: 'github:kubernetes/kubernetes', cncf: 'graduated', options: [{ tier: 'native', docs: 'https://kubernetes.io/docs/x', license: 'Apache-2.0' }] });
});

test('an entry that is its own package keeps its repository, because its id does not give it', () => {
  const repo = 'https://github.com/open-telemetry/opentelemetry-js-contrib/tree/main/packages/instrumentation-dns';
  const dns = item('npm:@opentelemetry/instrumentation-dns', { instruments: 'npm:@opentelemetry/instrumentation-dns', self: true, how: 'itself', tier: 'otel', repo });
  assert.deepEqual(buildRegistry([dns], noLookup, noCncf, [])[0].options, [{ tier: 'otel', repo }]);
});

test('a closed product keeps its name', () => {
  const p = item('web:claude-code', { instruments: 'web:claude-code', self: true, how: 'itself', tier: 'native', name: 'Claude Code', docs: 'https://code.claude.com/docs' });
  assert.deepEqual(buildRegistry([p], noLookup, noCncf, [])[0], { instruments: 'web:claude-code', name: 'Claude Code', options: [{ tier: 'native', docs: 'https://code.claude.com/docs' }] });
});

test('a marked record is hidden; an entry with nothing left is absent', () => {
  const a = item('npm:a'), b = item('npm:b');
  assert.deepEqual(buildRegistry([a, b], noLookup, noCncf, [marked(a.file!)])[0].options.map((o) => o.package), ['npm:b']);
  assert.deepEqual(buildRegistry([a, b], noLookup, noCncf, [marked(a.file!), marked(b.file!)]), []);
});

test('cncf level comes from the repository of what is instrumented, falls back to its org, and is not shown for OpenTelemetry', () => {
  const cncf = new Map<string, CncfLevel>([['dapr/dapr', 'graduated'], ['grpc', 'incubating'], ['open-telemetry', 'graduated']]);
  const l = lookup({ 'npm:@grpc/grpc-js': { exists: true, repo: 'https://github.com/grpc/grpc-node' }, 'npm:@opentelemetry/api': { exists: true, repo: 'https://github.com/open-telemetry/opentelemetry-js' } });
  const r = buildRegistry([
    item('npm:a', { instruments: 'npm:@grpc/grpc-js' }),
    item('npm:b', { instruments: 'github:dapr/dapr' }),
    item('npm:c', { instruments: 'npm:@opentelemetry/api' }),
    item('npm:d', { instruments: 'npm:express' }),
  ], l, cncf, []);
  assert.deepEqual(Object.fromEntries(r.map((e) => [e.instruments, e.cncf])), { 'npm:@grpc/grpc-js': 'incubating', 'npm:@opentelemetry/api': undefined, 'github:dapr/dapr': 'graduated', 'npm:express': undefined });
});

test('entries sort by the name of what is instrumented, ignoring case, type and scope', () => {
  const r = buildRegistry([item('npm:a', { instruments: 'pypi:zope' }), item('npm:b', { instruments: 'npm:@nestjs/core' }), item('npm:c', { instruments: 'gem:Rails' }), item('npm:d', { instruments: 'web:x', name: 'Apple' })], noLookup, noCncf, []);
  assert.deepEqual(r.map((e) => e.instruments), ['web:x', 'npm:@nestjs/core', 'gem:Rails', 'pypi:zope']);
});
