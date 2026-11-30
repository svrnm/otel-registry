// Client-side search and filters for the registry page. The two pure functions are
// exported for tests; everything touching the DOM runs only in a browser.
import MiniSearch from 'minisearch';
import { heading, ownerOf } from '../registry/display.ts';
import { languageOf, nameOf } from '../registry/ids.ts';
import type { Id } from '../registry/ids.ts';

export interface Filters {
  s?: string;
  language?: string;
  tier?: string;
  kind?: string;
}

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

export const SEARCH = {
  fields: ["heading", "key", "language", "labels", "owners"],
  searchOptions: { prefix: true, fuzzy: 0.2, boost: { heading: 4, key: 2, labels: 2 }, combineWith: "AND" as const },
};

/**
 * One search document per entry. The registry has no ids of its own, so a document is
 * identified by its position, which is also the card's data-index. The entry's own
 * "type:name" id is searchable under `key`: MiniSearch reserves `id`.
 */
export function searchDocs(entries: { instruments: Id; name?: string; options: { package?: Id; repo?: string }[] }[]) {
  return entries.map((e, i) => ({
    id: i,
    heading: heading(e),
    key: e.instruments,
    language: languageOf(e.instruments) ?? "",
    labels: e.options.map((o) => (o.package ? nameOf(o.package) : "")).join(" "),
    owners: e.options.map((o) => ownerOf(o.repo) ?? "").join(" "),
  }));
}

export function matches(entry: { language?: string; kind: string; tiers: string[] }, f: Filters): boolean {
  return (!f.language || entry.language === f.language) && (!f.kind || entry.kind === f.kind) && (!f.tier || entry.tiers.includes(f.tier));
}

const KEYS = ['language', 'tier', 'kind'] as const;

function init() {
  const list = document.getElementById('registry-list')!;
  const entries = [...list.querySelectorAll<HTMLElement>('.registry-entry')];
  const input = document.getElementById('input-s') as HTMLInputElement;
  const count = document.getElementById('result-count')!;
  const table = document.getElementById('results-table')!;
  const empty = document.getElementById('no-results')!;
  const reset = document.getElementById('reset')!;
  const filters = readParams(location.search);
  let index: MiniSearch | undefined;

  async function ranked(query: string): Promise<string[]> {
    if (!index) {
      const data: any[] = await (await fetch(list.dataset.source!)).json();
      index = new MiniSearch(SEARCH);
      index.addAll(searchDocs(data));
    }
    return index.search(query).map((r) => String(r.id));
  }

  async function apply() {
    const order = filters.s ? await ranked(filters.s) : null;
    const rank = order ? new Map(order.map((id, i) => [id, i])) : null;
    let shown = 0;
    for (const entry of entries) {
      const visible =
        matches({ language: entry.dataset.language || undefined, kind: entry.dataset.kind!, tiers: entry.dataset.tiers!.split(' ') }, filters) &&
        (!rank || rank.has(entry.dataset.index!));
      entry.hidden = !visible;
      if (visible) shown++;
    }
    // Best match first while searching, alphabetical otherwise.
    const sorted = rank ? [...entries].sort((a, b) => (rank.get(a.dataset.index!) ?? Infinity) - (rank.get(b.dataset.index!) ?? Infinity)) : entries;
    list.append(...sorted);

    const active = Object.values(filters).some(Boolean);
    count.textContent = active ? `${shown} of ${entries.length} entries` : `${entries.length} entries`;
    reset.hidden = !active;
    table.hidden = shown === 0;
    empty.hidden = shown > 0;
    for (const key of KEYS) {
      for (const button of document.querySelectorAll<HTMLElement>(`#${key}Filter [data-value]`)) {
        button.setAttribute('aria-pressed', String(button.dataset.value === (filters[key] ?? 'all')));
      }
    }

    const params = new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]);
    history.replaceState(null, '', params.size ? `?${params}` : location.pathname);
  }

  for (const key of KEYS) {
    document.getElementById(`${key}Filter`)!.addEventListener('click', async (ev) => {
      const item = (ev.target as HTMLElement).closest<HTMLElement>('[data-value]');
      if (!item) return;
      filters[key] = item.dataset.value === 'all' ? undefined : item.dataset.value;
      await apply();
      // The rail stays in view while the list scrolls, so bring a filtered list back to its top.
      if (table.getBoundingClientRect().top < 0) table.scrollIntoView();
    });
  }

  let timer: number | undefined;
  input.value = filters.s ?? '';
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      filters.s = input.value.trim() || undefined;
      apply();
    }, 150);
  });
  document.getElementById('searchForm')!.addEventListener('submit', (ev) => {
    ev.preventDefault();
    filters.s = input.value.trim() || undefined;
    apply();
  });
  const clear = () => {
    input.value = '';
    for (const k of ['s', ...KEYS] as const) filters[k] = undefined;
    apply();
  };
  reset.addEventListener('click', clear);
  document.getElementById('reset-empty')!.addEventListener('click', clear);

  apply();
}

if (typeof document !== 'undefined') init();
