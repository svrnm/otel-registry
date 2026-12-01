// The scan's last step, run for real against a throwaway repository: real git, a real push to
// a bare "origin", and a stand-in for the gh command that records what it is asked to do.
// This is everything except GitHub itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderIssue } from '../src/registry/lifecycle.ts';
import type { Marks } from '../src/registry/lifecycle.ts';

const NPM = '# npm packages.\na: { instruments: npm:x }\nb:\n  instruments: npm:y\n';
const SCRIPT = new URL('../src/registry/lifecycle.ts', import.meta.url).pathname;
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

function scan(opts: { marks: Marks; findings: object[]; unknown?: object; openPr?: boolean }) {
  const root = mkdtempSync(join(tmpdir(), 'scan-'));
  const repo = join(root, 'repo');
  const bin = join(root, 'bin');
  const log = join(root, 'gh.log');
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { encoding: 'utf8' }).trim();
  mkdirSync(join(repo, 'data'), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(repo, 'data/npm.yml'), NPM);
  writeFileSync(join(repo, '.gitignore'), 'report.json\n');
  execFileSync('git', ['init', '--quiet', '--bare', join(root, 'origin.git')]);
  execFileSync('git', ['init', '--quiet', '-b', 'main', repo]);
  git('add', '-A');
  git('commit', '--quiet', '-m', 'data');
  git('remote', 'add', 'origin', join(root, 'origin.git'));
  git('push', '--quiet', 'origin', 'main');
  writeFileSync(join(repo, 'report.json'), JSON.stringify({ tokenUsed: true, findings: opts.findings, unknown: opts.unknown ?? {} }));
  // gh, as far as this step uses it: it lists one bot-written issue and at most one pull request,
  // and keeps a copy of every body it is handed.
  writeFileSync(join(root, 'issues.json'), JSON.stringify([{ number: 7, title: 'Marked records', body: renderIssue(opts.marks, daysAgo(7)), author: { login: 'app/github-actions', is_bot: true } }]));
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$@" >> "${log}"
case "$1 $2" in
  "issue list") cat "${join(root, 'issues.json')}" ;;
  "pr list") echo '${opts.openPr ? '[{"number":12,"isCrossRepository":false}]' : '[]'}' ;;
esac
for a in "$@"; do case "$a" in .marks-issue.md|.removal-pr.md) cp "$a" "${root}/$a" ;; esac; done
`);
  chmodSync(join(bin, 'gh'), 0o755);
  const out = execFileSync('node', [SCRIPT], { cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, REPORT: 'report.json' } });
  const asked = readFileSync(log, 'utf8').trim().split('\n');
  const remote = (...args: string[]) => execFileSync('git', ['--git-dir', join(root, 'origin.git'), ...args], { encoding: 'utf8' }).trim();
  return { root, repo, out, asked, remote, git, done: () => rmSync(root, { recursive: true }) };
}

test('a record marked for 30 days is proposed for removal in a pull request, and nothing is deleted on main', () => {
  const marks: Marks = { 'npm:a': { since: daysAgo(40), check: 'package', reason: 'npm:a no longer exists in its registry' } };
  const s = scan({ marks, findings: [{ id: 'npm:a', check: 'package', reason: 'npm:a no longer exists in its registry' }] });
  try {
    assert.match(s.out, /1 record\(s\) marked\.\n1 record\(s\) proposed for removal\./);
    // The tracking issue is rewritten and keeps the date the record was first marked.
    assert.ok(s.asked.includes('issue edit 7 --body-file .marks-issue.md'));
    assert.match(readFileSync(join(s.root, '.marks-issue.md'), 'utf8'), new RegExp(`"since":"${marks['npm:a'].since}"`));
    // The pull request is opened against the branch the scan ran on, and says why.
    assert.ok(s.asked.some((a) => a.startsWith('pr create --head removals --base main --title Remove records marked for 30 days')));
    assert.match(readFileSync(join(s.root, '.removal-pr.md'), 'utf8'), /`npm:a`: npm:a no longer exists in its registry/);
    // The branch that was pushed takes exactly that record's line out of its file.
    assert.deepEqual(s.remote('diff', '--name-status', 'main', 'removals').split('\n'), ['M\tdata/npm.yml']);
    assert.equal(s.remote('show', 'removals:data/npm.yml'), NPM.replace('a: { instruments: npm:x }\n', '').trim());
    // Back where it started, with the data untouched and no scratch files left behind.
    assert.equal(s.git('rev-parse', '--abbrev-ref', 'HEAD'), 'main');
    assert.equal(readFileSync(join(s.repo, 'data/npm.yml'), 'utf8'), NPM);
    assert.equal(s.git('status', '--porcelain'), '');
  } finally {
    s.done();
  }
});

test('a record that was fixed drops out: its mark is cleared and the open pull request is closed', () => {
  const marks: Marks = { 'npm:a': { since: daysAgo(40), check: 'links', reason: 'docs link does not resolve' } };
  const s = scan({ marks, findings: [], openPr: true });
  try {
    assert.match(s.out, /0 record\(s\) marked\.\nNothing is due for removal\./);
    assert.match(readFileSync(join(s.root, '.marks-issue.md'), 'utf8'), /No records are marked/);
    assert.ok(s.asked.some((a) => a.startsWith('pr close 12 ')));
    assert.equal(s.asked.some((a) => a.startsWith('pr create')), false);
  } finally {
    s.done();
  }
});

test('a record marked last week is listed in the issue and left alone', () => {
  const s = scan({ marks: {}, findings: [{ id: 'npm:b', check: 'abandoned', reason: 'repository a/b is archived' }] });
  try {
    assert.match(s.out, /1 record\(s\) marked\.\nNothing is due for removal\./);
    assert.equal(s.asked.some((a) => a.startsWith('pr ') && !a.startsWith('pr list')), false);
  } finally {
    s.done();
  }
});
