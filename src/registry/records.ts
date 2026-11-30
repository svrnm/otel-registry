// Hand-written records: one file per instrumentation, or per thing with native support.
// The path is the id ("data/npm/nestjs-otel.yml" is npm:nestjs-otel), so a package cannot be
// listed twice. A file says what the package instruments, unless its registry already does;
// a file that instruments nothing else describes native support.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { load } from 'js-yaml';
import { z } from 'zod';
import { idFromPath, parseId, typeOf } from './ids.ts';
import type { Id } from './ids.ts';

export type Tier = 'native' | 'first-party' | 'otel' | 'third-party';
export const TIERS: readonly Tier[] = ['native', 'first-party', 'otel', 'third-party'];

export interface FileRecord {
  file: string;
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

/** `file` is relative to the data dir, with forward slashes. Throws an Error that starts with the file name. */
export function parseRecord(file: string, text: string): FileRecord {
  const fail = (problems: string[]): never => {
    throw new Error(`${file}: ${problems.join('; ')}`);
  };
  const id = idFromPath(file);
  if (!id) fail(['the path must be <type>/<name>.yml, where the type is the ecosystem the package lives in']);

  let raw: unknown;
  try {
    // An empty file, or one holding only a comment, is a record with nothing to add.
    const blank = text.split('\n').every((line) => /^\s*(#.*)?$/.test(line));
    raw = blank ? {} : (load(text) ?? {});
  } catch (e) {
    fail([`invalid YAML: ${(e as Error).message.split('\n')[0]}`]);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) fail(parsed.error.issues.map((i) => `${i.path.join('.') || 'file'}: ${i.message}`));

  const r = parsed.data!;
  const problems: string[] = [];
  if (typeOf(id!) === 'language') problems.push('a language is what an implementation instruments: name the file after the implementation and write "instruments: ' + id + '"');
  if (r.instruments === id) problems.push('instruments: leave it out when the package instruments itself');
  if (typeOf(id!) === 'web') {
    if (!r.name) problems.push('name: required for a closed product');
    if (!r.docs) problems.push('docs: required for a closed product');
  } else if (r.name) {
    problems.push('name: only closed products are named; everything else is called by its id');
  }
  if (problems.length) fail(problems);
  return { file, id: id!, ...r } as FileRecord;
}

/** Reads every record under dataDir. Collects all errors, then throws one Error listing them. */
export function loadRecords(dataDir: string): FileRecord[] {
  const files = (readdirSync(dataDir, { recursive: true }) as string[])
    .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
    .map((f) => relative(dataDir, join(dataDir, f)).split(sep).join('/'))
    .filter((f) => f !== EXPLORER_MAP);
  const records: FileRecord[] = [];
  const errors: string[] = [];
  for (const file of files) {
    try {
      records.push(parseRecord(file, readFileSync(join(dataDir, file), 'utf8')));
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  // x.yml beside x.yaml, or a Maven id spelt with a colon and with a folder: one id, two files.
  const byId = Map.groupBy(records, (r) => r.id);
  for (const [id, same] of byId) if (same.length > 1) errors.push(`${id} is written twice: ${same.map((r) => r.file).sort().join(' and ')}`);
  if (errors.length) throw new Error(`${errors.length} invalid file(s):\n${errors.sort().join('\n')}`);
  return records.sort((a, b) => a.id.localeCompare(b.id));
}
