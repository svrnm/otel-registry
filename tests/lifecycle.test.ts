import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dueForRemoval, parseIssue, renderIssue, updateMarks } from '../src/registry/lifecycle.ts';
import type { Marks } from '../src/registry/lifecycle.ts';
import type { Finding } from '../src/registry/checks.ts';
import type { Id } from '../src/registry/ids.ts';

const finding = (id: Id, over: Partial<Finding> = {}): Finding => ({ id, check: 'abandoned', reason: 'repository a/b is archived', ...over });

test('new finding is marked today', () => {
  assert.deepEqual(updateMarks({}, [finding('npm:x')], '2026-11-27'), {
    'npm:x': { since: '2026-11-27', check: 'abandoned', reason: 'repository a/b is archived' },
  });
});

test('existing mark keeps its date and takes the current reason', () => {
  const prev: Marks = { 'npm:x': { since: '2026-11-01', check: 'links', reason: 'old' } };
  assert.deepEqual(updateMarks(prev, [finding('npm:x')], '2026-11-27')['npm:x'], {
    since: '2026-11-01', check: 'abandoned', reason: 'repository a/b is archived',
  });
});

test('cleared finding is unmarked', () => {
  const prev: Marks = { 'npm:x': { since: '2026-11-01', check: 'links', reason: 'old' } };
  assert.deepEqual(updateMarks(prev, [], '2026-11-27'), {});
});

test('due after 30 days, not after 29', () => {
  const m: Marks = { 'npm:a': { since: '2026-10-28', check: 'repo', reason: '' } };
  assert.deepEqual(dueForRemoval(m, '2026-11-27'), ['npm:a']);
  assert.deepEqual(dueForRemoval(m, '2026-11-26'), []);
});

test('dueForRemoval takes a custom threshold', () => {
  const m: Marks = { 'npm:a': { since: '2026-11-20', check: 'repo', reason: '' } };
  assert.deepEqual(dueForRemoval(m, '2026-11-27', 7), ['npm:a']);
});

test('renderIssue then parseIssue round-trips, even with --> in a reason', () => {
  const marks: Marks = {
    'npm:x': { since: '2026-11-01', check: 'links', reason: 'docs link does not resolve: https://x.example/a-->b' },
    'github:a/y': { since: '2026-11-20', check: 'abandoned', reason: 'repository a/b is archived' },
  };
  const body = renderIssue(marks, '2026-11-27');
  assert.deepEqual(parseIssue(body), marks);
  assert.match(body, /npm:x/);
  assert.match(body, /2026-12-01/); // removal date: 30 days after 2026-11-01
});

test('parseIssue of a body without marks is empty', () => {
  assert.deepEqual(parseIssue('Nothing here yet.'), {});
  assert.deepEqual(parseIssue(''), {});
});

test('renderIssue with no marks says so', () => {
  assert.match(renderIssue({}, '2026-11-27'), /No records are marked/);
});

test('a mark whose option could not be checked this run keeps its date', () => {
  const prev: Marks = {
    'npm:x': { since: '2026-11-01', check: 'links', reason: 'repo link does not resolve' },
    'npm:y': { since: '2026-11-02', check: 'links', reason: 'gone' },
  };
  const next = updateMarks(prev, [], '2026-11-27', { 'npm:x': [prev['npm:x'].check], 'npm:never-marked': ['links'] });
  assert.deepEqual(next, { 'npm:x': prev['npm:x'] });
});

test('parseIssue ignores anything that is not a well-formed mark', () => {
  const body = (json: string) => `<!-- marks\n${json}\n-->`;
  assert.deepEqual(parseIssue(body('null')), {});
  assert.deepEqual(parseIssue(body('[1,2]')), {});
  assert.deepEqual(
    parseIssue(body(JSON.stringify({
      'npm:a': { since: 'soon', check: 'repo', reason: 'x' },
      'npm:b': { since: '2026-11-01', check: 'repo', reason: 'x' },
      'npm:c': 'nope',
      'npm:d': { since: '2026-11-01', check: 'made-up', reason: 'x' },
      'npm/e.yml': { since: '2026-11-01', check: 'repo', reason: 'x' },
    }))),
    { 'npm:b': { since: '2026-11-01', check: 'repo', reason: 'x' } },
  );
});

test('pickIssue takes only the tracking issue written by the Actions bot', async () => {
  const { pickIssue } = await import('../src/registry/lifecycle.ts');
  const mine = { number: 3, title: 'Marked records', body: '', author: { login: 'app/github-actions', is_bot: true } };
  const spoof = { number: 9, title: 'Marked records', body: '', author: { login: 'mallory', is_bot: false } };
  const other = { number: 4, title: 'Marked records are wrong', body: '', author: { login: 'app/github-actions', is_bot: true } };
  assert.equal(pickIssue([spoof, other, mine])?.number, 3);
  assert.equal(pickIssue([spoof, other]), undefined);
});

test('pickPr ignores pull requests from forks', async () => {
  const { pickPr } = await import('../src/registry/lifecycle.ts');
  assert.equal(pickPr([{ number: 7, isCrossRepository: true }, { number: 8, isCrossRepository: false }])?.number, 8);
  assert.equal(pickPr([{ number: 7, isCrossRepository: true }]), undefined);
});

test('removal threshold comes from the environment and defaults to 30', async () => {
  const { thresholdDays } = await import('../src/registry/lifecycle.ts');
  assert.equal(thresholdDays(undefined), 30);
  assert.equal(thresholdDays(''), 30);
  assert.equal(thresholdDays('0'), 0);
  assert.equal(thresholdDays('7'), 7);
  assert.equal(thresholdDays('-1'), 30);
  assert.equal(thresholdDays('soon'), 30);
});

test('a mark clears once its own check has an answer, whatever else could not be checked', () => {
  // A closed product has no registry and often no repository: those checks never have an answer.
  const prev: Marks = { 'web:claude-code': { since: '2026-11-02', check: 'links', reason: 'docs link does not resolve' } };
  assert.deepEqual(updateMarks(prev, [], '2026-11-09', { 'web:claude-code': ['abandoned', 'repo', 'licence'] }), {});
  // While the link itself cannot be reached, the mark stays as it was.
  assert.deepEqual(updateMarks(prev, [], '2026-11-09', { 'web:claude-code': ['links'] }), prev);
});

test('parseIssue reads the marks from the end of the body, where they are written', () => {
  const marks: Marks = { 'npm:x': { since: '2026-11-01', check: 'links', reason: 'gone' } };
  const body = `| \`npm:<!-- marks\` | links | x |\n\n${renderIssue(marks, '2026-11-27').split('\n').slice(-3).join('\n')}`;
  assert.deepEqual(parseIssue(body), marks);
});
