// Hand-written records: one file per ecosystem ("data/npm.yml"), one key per package in it.
// The file and the key are the id ("nestjs-otel" in npm.yml is npm:nestjs-otel), so a package
// cannot be listed twice. A record says what the package instruments, unless its registry
// already does; a record that instruments nothing else describes native support.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'js-yaml';
import { z } from 'zod';
import { parseId, typeOf } from './ids.ts';
import type { Id } from './ids.ts';

export type Tier = 'native' | 'first-party' | 'otel' | 'third-party';
export const TIERS: readonly Tier[] = ['native', 'first-party', 'otel', 'third-party'];

export interface FileRecord {
  id: Id;
  instruments?: Id;
  /** Only when the registry is wrong about where the code lives. */
  repo?: string;
  docs?: string;
  name?: string;
  tier?: Tier;
  license?: string;
}

const schema = z.strictObject({
  instruments: z.string().refine((s) => !!parseId(s), 'must be <type>:<name>, for example npm:express').optional(),
  repo: z.string().regex(/^https?:\/\/\S+$/, 'must be an http(s) link').optional(),
  docs: z.string().regex(/^https?:\/\/\S+$/, 'must be an http(s) link').optional(),
  name: z.string().min(1).optional(),
  tier: z.enum(TIERS as [Tier, ...Tier[]]).optional(),
  license: z.string().min(1).optional(),
});

/** Not a record: fills in what Ecosystem Explorer items instrument. Read by explorer.ts. */
export const EXPLORER_MAP = 'explorer.yml';

// js-yaml refuses a text with nothing in it; a file of comments is a file with no records.
const parse = (text: string): unknown => (text.split('\n').every((line) => /^\s*(#.*)?$/.test(line)) ? {} : (load(text) ?? {}));

/** `file` is the name in the data dir, as in "npm.yml". Throws one Error with a line per bad record, each starting with the file name. */
export function parseRecords(file: string, text: string): FileRecord[] {
  const type = file.replace(/\.yml$/, '');
  if (type === file || !parseId(`${type}:x:x`)) throw new Error(`${file}: not a record file. Records are lines in the file of their ecosystem, for example npm.yml`);

  let raw: unknown;
  try {
    // A package written twice is refused here: YAML does not allow the same key twice.
    raw = parse(text);
  } catch (e) {
    throw new Error(`${file}: invalid YAML: ${(e as Error).message.split('\n')[0]}`);
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${file}: must be a list of "<package>: { ... }" lines`);

  const records: FileRecord[] = [];
  const errors: string[] = [];
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    const id = `${type}:${name}` as Id;
    // Nothing after the key, or only a comment under it, is a record with nothing to add.
    const parsed = schema.safeParse(value ?? {});
    const r = parsed.data ?? {};
    const problems = parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join('.') || 'record'}: ${i.message}`);
    if (!parseId(id)) problems.push(`not a ${type} name`);
    else if (type === 'language') problems.push(`a language is what an implementation instruments: list the implementation, with "instruments: ${id}"`);
    if (r.instruments === id) problems.push('instruments: leave it out when the package instruments itself');
    if (type === 'web') {
      if (!r.name) problems.push('name: required for a closed product');
      if (!r.docs) problems.push('docs: required for a closed product');
    } else if (r.name) {
      problems.push('name: only closed products are named; everything else is called by its id');
    }
    if (problems.length) errors.push(`${file}: ${name}: ${problems.join('; ')}`);
    else records.push({ id, ...r } as FileRecord);
  }
  if (errors.length) throw new Error(errors.join('\n'));
  return records;
}

/** Reads every record under dataDir. Collects all errors, then throws one Error listing them. */
export function loadRecords(dataDir: string): FileRecord[] {
  const records: FileRecord[] = [];
  const errors: string[] = [];
  for (const entry of readdirSync(dataDir, { withFileTypes: true })) {
    if (entry.name === EXPLORER_MAP || entry.name.startsWith('.')) continue;
    try {
      // A folder is refused like any stray file: skipping it would drop its records without a word.
      records.push(...parseRecords(entry.name, entry.isFile() ? readFileSync(join(dataDir, entry.name), 'utf8') : ''));
    } catch (e) {
      errors.push(...(e as Error).message.split('\n'));
    }
  }
  if (errors.length) throw new Error(`${errors.length} problem(s) in the data:\n${errors.sort().join('\n')}`);
  return records.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * The file's text without the named records: for each, its key line and the indented lines
 * under it. Every other line, comments included, stays as it was.
 */
export function removeRecords(text: string, names: string[]): string {
  const keys = (t: string) => Object.keys(parse(t) as object);
  const lines = text.split('\n');
  const kept: string[] = [];
  for (let i = 0; i < lines.length; ) {
    let end = i + 1;
    const isKey = /^[^\s#]/.test(lines[i]);
    if (isKey) while (end < lines.length && /^\s+\S/.test(lines[end])) end++;
    const block = lines.slice(i, end);
    let name: string | undefined;
    try {
      name = isKey ? keys(block.join('\n'))[0] : undefined;
    } catch {
      // Not a record on lines of its own; the comparison below decides whether that matters.
    }
    if (name === undefined || !names.includes(name)) kept.push(...block);
    i = end;
  }
  const result = kept.join('\n');
  // Proof that only the named records went, whatever shape the file was in.
  const want = keys(text).filter((k) => !names.includes(k));
  let got: string[] | undefined;
  try {
    got = keys(result);
  } catch {
    got = undefined;
  }
  if (!got || got.join('\n') !== want.join('\n')) throw new Error(`cannot remove ${names.join(', ')} line by line: the file is not written one record per key with its fields indented under it. Remove them by hand.`);
  return result;
}
