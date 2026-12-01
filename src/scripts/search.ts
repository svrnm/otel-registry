// Client-side search and filters for the registry page. The pure functions are exported
// for tests; everything touching the DOM runs only in a browser.
import MiniSearch from 'minisearch';
import { heading, kindOf, languageFor, languageName, ownerOf, TIER_NAMES, typeLabel } from '../registry/display.ts';
import { nameOf, typeOf } from '../registry/ids.ts';
import type { Id } from '../registry/ids.ts';

export interface Filters {
  s?: string;
  language?: string;
  tier?: string;
  kind?: string;
}

const KEYS = ['language', 'tier', 'kind'] as const;

const OLD_FLAGS: Record<string, string> = { native: 'native', first_party: 'first-party' };

/** Reads the query string. `component` from the old registry is ignored; old `flag` values map onto tiers. */
export function readParams(search: string): Filters {
  const p = new URLSearchParams(search);
  const get = (k: string) => {
    const v = p.get(k)?.trim();
    return v && v !== 'all' ? v : undefined;
  };
  const tier = get('tier') ?? OLD_FLAGS[get('flag') ?? ''];
  const out: Filters = { s: get('s'), language: get('language'), tier, kind: get('kind') };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

// A filter can be typed into the search box as "<name>:<value>". Per filter: the names it
// goes by, and for each value the ways to write it. The first of each is what the page writes.
const QUALIFIERS: Record<'language' | 'tier' | 'kind', { names: string[]; values: Record<string, string[]> }> = {
  language: {
    names: ['language', 'lang'],
    values: {
      java: ['java'],
      python: ['python', 'py'],
      js: ['javascript', 'js', 'node', 'nodejs', 'typescript'],
      ruby: ['ruby', 'rb'],
      go: ['go', 'golang'],
      dotnet: ['dotnet', '.net', 'csharp'],
      php: ['php'],
      erlang: ['erlang', 'elixir'],
      rust: ['rust'],
      perl: ['perl'],
      dart: ['dart', 'flutter'],
      // Documented languages without a package registry of their own; their entries are GitHub paths.
      cpp: ['cpp', 'c++', 'c'],
      swift: ['swift'],
      kotlin: ['kotlin', 'android'],
    },
  },
  tier: {
    names: ['support', 'tier'],
    values: { native: ['native'], 'first-party': ['first-party', 'firstparty'], otel: ['opentelemetry', 'otel'], 'third-party': ['third-party', 'thirdparty'] },
  },
  kind: { names: ['kind'], values: { library: ['library', 'libraries', 'libs'], application: ['application', 'applications', 'apps'], language: ['language', 'languages'] } },
};

/** The value a typed word stands for: one of its spellings, or the start of one if only one value fits. */
function valueOf(values: Record<string, string[]>, typed: string): string | undefined {
  const exact = Object.keys(values).find((v) => values[v].includes(typed));
  if (exact) return exact;
  const starting = Object.keys(values).filter((v) => values[v].some((spelling) => spelling.startsWith(typed)));
  return typed && starting.length === 1 ? starting[0] : undefined;
}

/** The values a filter holds. Several are written with commas, and an entry has to match any one. */
const picked = (v?: string): string[] => (v ? v.split(',').filter(Boolean) : []);

/** Values the page has that the table above does not list, such as a language only the data knows. */
export type Also = Partial<Record<(typeof KEYS)[number], string[]>>;

/** A typed word that is a qualifier: which filter, and for each value typed, what it stands for if anything. */
function qualifierOf(token: string, also: Also) {
  const [, name, typed] = /^([a-z]+):(.*)$/i.exec(token) ?? [];
  const key = name && KEYS.find((k) => QUALIFIERS[k].names.includes(name.toLowerCase()));
  if (!key) return undefined;
  const values = { ...Object.fromEntries((also[key] ?? []).map((v) => [v, [v]])), ...QUALIFIERS[key].values };
  return { key, name: `${name}:`, parts: typed.split(',').map((text) => ({ text, value: valueOf(values, text.toLowerCase()) })) };
}

/**
 * Reads what is in the search box: the words to search for, and the filters typed as
 * qualifiers. A value that is unfinished or names nothing is left out of both, so the list
 * does not empty while one is being typed. Any other word with a colon is just a word:
 * "io.grpc:grpc-core" is a Maven id.
 */
export function parseQuery(text: string, also: Also = {}): Filters {
  const found: Record<(typeof KEYS)[number], string[]> = { language: [], tier: [], kind: [] };
  const rest: string[] = [];
  for (const token of text.split(/\s+/).filter(Boolean)) {
    const q = qualifierOf(token, also);
    // A licence is a word to search for: "licence:mit" asks for the same as "mit".
    if (!q) rest.push(token.replace(/^licen[cs]e:(?=.)/i, ''));
    else for (const { value } of q.parts) if (value && !found[q.key].includes(value)) found[q.key].push(value);
  }
  return { ...(rest.length ? { s: rest.join(' ') } : {}), ...Object.fromEntries(KEYS.filter((k) => found[k].length).map((k) => [k, found[k].join(',')])) };
}

/**
 * The box's text cut into pieces, each marked if it is part of a qualifier that filters:
 * the name, and each value that is understood. Joined, the pieces are the text again.
 */
export function pieces(text: string, also: Also = {}): { text: string; filters: boolean }[] {
  const cut = text.split(/(\s+)/).filter(Boolean).flatMap((token) => {
    const q = qualifierOf(token, also);
    if (!q?.parts.some((p) => p.value)) return [{ text: token, filters: false }];
    return [{ text: q.name, filters: true }, ...q.parts.map((p, i) => ({ text: (i ? ',' : '') + p.text, filters: !!p.value }))];
  });
  // Neighbours of the same kind become one piece, so that "language:java" is coloured as one.
  return cut.reduce<{ text: string; filters: boolean }[]>((out, p) => {
    const last = out.at(-1);
    if (last && last.filters === p.filters && p.filters) last.text += p.text;
    else out.push({ ...p });
    return out;
  }, []);
}

/** The same thing the other way round: what the search box says for these filters. */
export function formatQuery(f: Filters): string {
  const qualifier = (key: (typeof KEYS)[number]) =>
    f[key] && `${QUALIFIERS[key].names[0]}:${picked(f[key]).map((v) => QUALIFIERS[key].values[v]?.[0] ?? v).join(',')}`;
  return [f.s, ...KEYS.map(qualifier)].filter(Boolean).join(' ');
}

/** A link is read the way typing is: values are matched by any spelling, and one that names nothing filters nothing. */
export const fromUrl = (search: string, also: Also = {}): Filters => parseQuery(formatQuery(readParams(search)), also);

const ELSEWHERE = ['collector', 'exporter', 'exporters', 'receiver', 'receivers', 'processor', 'processors', 'extension', 'extensions', 'connector', 'connectors', 'propagator', 'propagators', 'sampler', 'samplers', 'sdk', 'sdks'];
/** Whether a link from the old registry, or what was typed, asks for something that is not instrumentation. */
export function outOfScope(search: string, query: string): boolean {
  const p = new URLSearchParams(search);
  const component = p.get('component');
  return (!!component && !['all', 'instrumentation'].includes(component)) || p.get('language') === 'collector' || query.toLowerCase().split(/\s+/).some((w) => ELSEWHERE.includes(w));
}

/** What a click on a filter option does to that filter: adds the value, takes it away again, or clears it. */
export function toggle(current: string | undefined, value: string): string | undefined {
  if (value === 'all') return undefined;
  const now = picked(current);
  return (now.includes(value) ? now.filter((v) => v !== value) : [...now, value]).join(',') || undefined;
}

interface SearchEntry {
  instruments: Id;
  name?: string;
  language?: string;
  cncf?: string;
  /** What the package says about itself in its registry. Searched, not shown. */
  about?: string;
  options: { package?: Id; tier?: string; repo?: string; license?: string }[];
}

const SEARCH = {
  fields: ['name', 'packages', 'owners', 'parts', 'facts', 'about'],
  searchOptions: { boost: { name: 6, packages: 3, parts: 0.5 } },
};

const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** The endings of each word, so that a search for "redis" also finds "ioredis". */
const endings = (text: string) => [...new Set(words(text).flatMap((w) => Array.from({ length: Math.max(0, w.length - 3) }, (_, i) => w.slice(i + 1))))].join(' ');

/**
 * One search document per entry, identified by its position, which is also the entry's
 * data-index. Besides names, it holds the facts people filter by in words: language,
 * ecosystem, kind of support, licence, CNCF status.
 */
function searchDocs(entries: SearchEntry[]) {
  return entries.map((e, i) => {
    const name = heading(e);
    const packages = e.options.map((o) => (o.package ? nameOf(o.package) : '')).join(' ');
    const language = languageFor(e);
    const facts = [
      typeOf(e.instruments),
      typeLabel(e.instruments),
      language,
      language && languageName(language),
      kindOf(e),
      e.cncf && `CNCF ${e.cncf}`,
      ...e.options.flatMap((o) => [o.tier && TIER_NAMES[o.tier], o.license, o.package && typeLabel(o.package)]),
    ];
    return { id: i, name, packages, owners: e.options.map((o) => ownerOf(o.repo) ?? '').join(' '), facts: facts.filter(Boolean).join(' '), parts: endings(`${name} ${packages}`), about: e.about ?? '' };
  });
}

/** Builds the index once and answers a query with entry positions, best first. */
export function createSearch(entries: SearchEntry[]): (query: string) => number[] {
  const docs = searchDocs(entries);
  const index = new MiniSearch(SEARCH);
  index.addAll(docs);
  // An entry called exactly what was typed comes first: "redis" before "go-redis" and "ioredis".
  const called = docs.map((d) => [d.name.toLowerCase(), d.name.toLowerCase().split(/[/:]/).pop()!]);
  return (query) => {
    // C++ and .NET are spelt with characters that otherwise only separate words.
    const terms = words(query.replace(/c\+\+/gi, 'cpp').replace(/c#|(?<![\w.])\.net\b/gi, 'dotnet'));
    if (!terms.length) return [];
    const exact = (i: number) => (called[i].includes(query.trim().toLowerCase()) || terms.some((t) => called[i].includes(t)) ? 1 : 0);
    // Every word has to match somewhere. In a name, or in what a package says about itself, it
    // may be the start of a word; in a name also the end of one. A fact such as a language or a
    // licence has to be the word itself: "java" is not JavaScript.
    const word = (t: string, typo: boolean) => ({
      combineWith: 'OR' as const,
      queries: [
        { queries: [t], fields: ['name', 'packages', 'owners'], prefix: true, fuzzy: typo && t.length > 4 ? 0.2 : false },
        { queries: [t], fields: ['parts', 'about'], prefix: true },
        { queries: [t], fields: ['facts'] },
      ],
    });
    const run = (typo: boolean) => index.search({ combineWith: 'AND', queries: terms.map((t) => word(t, typo)) }).map((r) => r.id as number);
    // A typo is forgiven only when nothing matches as typed: "nextjs" must not bring up NestJS.
    const hits = run(false);
    return (hits.length ? hits : run(true)).sort((a, b) => exact(b) - exact(a));
  };
}

interface Meta {
  language?: string;
  kind: string;
  tiers: string[];
}

export function matches(entry: Meta, f: Filters): boolean {
  const any = (wanted: string | undefined, has: (v: string) => boolean) => !wanted || picked(wanted).some(has);
  return any(f.language, (v) => v === entry.language) && any(f.kind, (v) => v === entry.kind) && any(f.tier, (v) => entry.tiers.includes(v));
}

/** How many entries one option of a filter would show, given the search and the other filters. */
export function countWith(entries: (Meta & { found: boolean })[], f: Filters, key: 'language' | 'tier' | 'kind', value: string): number {
  const with_ = { ...f, [key]: value === 'all' ? undefined : value };
  return entries.filter((e) => e.found && matches(e, with_)).length;
}

function init() {
  const list = document.getElementById('registry-list')!;
  const entries = [...list.querySelectorAll<HTMLElement>('.registry-entry')];
  const input = document.getElementById('input-s') as HTMLInputElement;
  const count = document.getElementById('result-count')!;
  const table = document.getElementById('results-table')!;
  const empty = document.getElementById('no-results')!;
  const reset = document.getElementById('reset')!;
  const options = KEYS.map((key) => [key, [...document.querySelectorAll<HTMLElement>(`#${key}Filter [data-value]`)]] as const);
  // Whatever the rail offers can be typed, including a language that only the data knows.
  const also: Also = Object.fromEntries(options.map(([key, buttons]) => [key, buttons.map((b) => b.dataset.value!).filter((v) => v !== 'all')]));
  // The search box is the one place that says what is being shown: the words, and every
  // filter as a qualifier. The rail writes into it, and typing into it presses the rail.
  const filters: Filters = fromUrl(location.search, also);
  // A link from the old registry may ask for what is not listed here; say so until the reader moves on.
  let cameForSomethingElse = outOfScope(location.search, '');
  const elsewhere = document.getElementById('elsewhere')!;
  const title = document.title;
  // An input cannot colour part of its text, so a copy of it sits underneath and the input's
  // own text is made see-through. The class is set here: without this script, typing stays visible.
  const mirror = document.getElementById('search-mirror')!;
  const paint = () => {
    mirror.replaceChildren(...pieces(input.value, also).map((p) => (p.filters ? Object.assign(document.createElement('span'), { className: 'q', textContent: p.text }) : p.text)));
    mirror.parentElement!.scrollLeft = input.scrollLeft;
  };
  const write = (text: string) => {
    input.value = text;
    paint();
  };
  document.getElementById('searchForm')!.classList.add('search--live');
  input.addEventListener('scroll', () => (mirror.parentElement!.scrollLeft = input.scrollLeft));

  let search: ((query: string) => number[]) | undefined;

  // The index is built from the same file the page was, the first time something is typed.
  async function ranked(query: string): Promise<string[]> {
    search ??= createSearch(await (await fetch(list.dataset.source!)).json());
    return search(query).map(String);
  }

  async function apply() {
    const order = filters.s ? await ranked(filters.s) : null;
    const rank = order ? new Map(order.map((id, i) => [id, i])) : null;
    const metas = entries.map((entry) => ({
      language: entry.dataset.language || undefined,
      kind: entry.dataset.kind!,
      tiers: entry.dataset.tiers!.split(' '),
      found: !rank || rank.has(entry.dataset.index!),
    }));
    let shown = 0;
    entries.forEach((entry, i) => {
      const visible = metas[i].found && matches(metas[i], filters);
      entry.hidden = !visible;
      if (visible) shown++;
    });
    // Best match first while searching, alphabetical otherwise.
    const sorted = rank ? [...entries].sort((a, b) => (rank.get(a.dataset.index!) ?? Infinity) - (rank.get(b.dataset.index!) ?? Infinity)) : entries;
    list.append(...sorted);

    const active = Object.values(filters).some(Boolean);
    count.textContent = active ? `${shown} of ${entries.length} entries` : `${entries.length} entries`;
    reset.hidden = !active;
    table.hidden = shown === 0;
    empty.hidden = shown > 0;
    elsewhere.hidden = !(shown === 0 || cameForSomethingElse || outOfScope('', filters.s ?? ''));
    document.title = filters.s ? `${filters.s} - ${title}` : title;
    // A language that is folded away must not filter unseen: unfold as soon as one of them is picked.
    const folded = document.querySelector<HTMLDetailsElement>('#languageFilter details');
    if (folded && picked(filters.language).some((v) => folded.querySelector(`[data-value="${CSS.escape(v)}"]`))) folded.open = true;
    // Each option says how many entries it would show for what has been typed and picked.
    for (const [key, buttons] of options) {
      for (const button of buttons) {
        const n = countWith(metas, filters, key, button.dataset.value!);
        const value = button.dataset.value!;
        button.setAttribute('aria-pressed', String(value === 'all' ? !filters[key] : picked(filters[key]).includes(value)));
        button.toggleAttribute('data-empty', n === 0);
        button.querySelector('.n')!.textContent = String(n);
      }
    }

    const params = new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]);
    history.replaceState(null, '', (params.size ? `?${params}` : location.pathname) + location.hash);
  }

  for (const key of KEYS) {
    document.getElementById(`${key}Filter`)!.addEventListener('click', async (ev) => {
      const item = (ev.target as HTMLElement).closest<HTMLElement>('[data-value]');
      if (!item) return;
      cameForSomethingElse = false;
      filters[key] = toggle(filters[key], item.dataset.value!);
      write(formatQuery(filters));
      await apply();
      // The rail stays in view while the list scrolls, so bring a filtered list back to its top.
      if (table.getBoundingClientRect().top < 0) table.scrollIntoView();
    });
  }

  let timer: number | undefined;
  write(formatQuery(filters));
  const typed = () => {
    cameForSomethingElse = false;
    const now = parseQuery(input.value, also);
    for (const k of ['s', ...KEYS] as const) filters[k] = now[k];
    apply();
  };
  input.addEventListener('input', () => {
    paint();
    clearTimeout(timer);
    timer = window.setTimeout(typed, 120);
  });
  // "/" jumps to the search box from anywhere on the page.
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== '/' || ev.metaKey || ev.ctrlKey || ev.altKey || (ev.target as HTMLElement).matches('input, textarea, select')) return;
    ev.preventDefault();
    input.focus();
    input.select();
  });
  for (const example of document.querySelectorAll<HTMLElement>('[data-example]')) {
    example.addEventListener('click', () => {
      write(example.dataset.example!);
      typed();
      input.focus();
    });
  }
  document.getElementById('searchForm')!.addEventListener('submit', (ev) => {
    ev.preventDefault();
    typed();
  });
  const clear = () => {
    write('');
    for (const k of ['s', ...KEYS] as const) filters[k] = undefined;
    apply();
  };
  reset.addEventListener('click', clear);
  document.getElementById('reset-empty')!.addEventListener('click', clear);

  // "Add or fix a record" and "What these mean" point into a box that is folded away: unfold it.
  const about = document.getElementById('about') as HTMLDetailsElement;
  const reveal = () => {
    const target = location.hash.length > 1 ? document.getElementById(location.hash.slice(1)) : null;
    if (!target || !about.contains(target)) return;
    about.open = true;
    // The whole box, so that its heading stays in sight; then the part asked for, if that is further down.
    about.scrollIntoView();
    target.scrollIntoView({ block: 'nearest' });
  };
  window.addEventListener('hashchange', reveal);
  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')) link.addEventListener('click', () => setTimeout(reveal));
  reveal();

  apply();
}

if (typeof document !== 'undefined') init();
