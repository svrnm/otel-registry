# OTel Registry prototype: design

Status: draft for approval, 2026-11-27.

## Intent

The registry at `opentelemetry.io/ecosystem/registry/` lives in the website
repo as 1,151 YAML files plus templates, a version-bump bot, link checking and
review load. Issue open-telemetry/opentelemetry.io#11377 froze it and names the
Ecosystem Explorer as its eventual successor, but the Explorer only holds data
generated from `open-telemetry` repos and is not ready to take third-party
listings.

This prototype rebuilds the registry as a small standalone project that:

- leaves the website repo entirely, with no submodule or sync back into it;
- is cheap to keep running, because almost nothing is maintained by hand;
- keeps the part only a registry can provide: listings that are not owned by
  the OpenTelemetry project;
- can later converge with the Ecosystem Explorer, or be dropped, without
  losing the curated data.

It is first published under a personal GitHub account so the docs team can
review it. If it works, it moves to `registry.opentelemetry.io`.

## Goals

1. A standalone repo and a static site with what today's registry page offers:
   a search box, filters and a list.
2. Scope is instrumentation only: one entry per instrumented application or
   library.
3. Each entry lists the ways to instrument it, ordered by tier: native, then
   first-party, then OTel-owned, then third-party.
4. A contributor adds one line to the file of the package's ecosystem: the
   package's name and which package it instruments. Everything else is read or inferred when the site
   is built.
5. OTel-owned instrumentation comes from the Ecosystem Explorer's data at build
   time wherever the Explorer has it.
6. Records are checked for correctness on every pull request and on a
   schedule. Records that are wrong, abandoned or dead are marked and hidden,
   and dropped after 30 days if nobody follows up.
7. All current registry entries in scope are converted.

## Non-goals

- Collector components, core packages (API, SDK, semconv), SDK plugins
  (exporters, resource detectors, propagators and similar) and utilities. These
  535 entries are dropped.
- Stored package versions and the version-bump bot.
- Tags, categories, and any filter beyond language, tier and kind.
- A page per entry.
- Localization.
- Any change to opentelemetry.io (removing the registry there, redirects,
  replacing the shortcodes that read registry data). That is separate, later
  work.
- Creating a repo in the `open-telemetry` org, governance, and the
  `registry.opentelemetry.io` domain.
- Official language implementations (API and SDK packages). Unofficial ones are
  listed: see "Languages" under the data model.

## Anti-goals

- No routine bot commits that a maintainer has to merge. The standing removal
  pull request is the only automated change to the data.
- Nothing durable may depend on the page framework. The page is expected to be
  thrown away if the project converges with the Explorer.
- A network or API failure must never hide or drop an entry.
- The prototype must not pass for an official OpenTelemetry property. It
  carries a visible "Prototype" banner.

## Constraints

- Node, npm and TypeScript. Astro with static output for the page. Netlify for
  hosting. GitHub Actions for checks and schedules.
- Inference uses GitHub's GraphQL API, which needs a read-only token. Without
  a token the build must still succeed: registries and links are still asked,
  what only GitHub knows is missing, and the scan marks nothing.
- The Explorer's repo layout is not a published contract. Each ecosystem is
  read through its own small adapter, and a layout change must fail the build
  loudly instead of silently producing fewer entries.
- The repo is public, on a personal account, named `otel-registry`.

## Approaches considered

| Approach | Outcome |
|---|---|
| Move only the data out and mount it back into the website as a submodule | Rejected: the website keeps a sync step and the build coupling |
| Standalone site on Hugo and Docsy, copying today's templates | Rejected: two toolchains, since the data step needs Node anyway |
| React, Vite and Tailwind, matching the Explorer's stack | Rejected: the page cannot be a visual copy and nothing would be reused on convergence |
| One plain Node script that also renders the HTML | Viable, but needs hand-written glue for styles and script bundling |
| **Standalone TypeScript data script that emits one JSON file, plus an Astro page that only renders that JSON** | **Chosen** |

The chosen split puts everything worth keeping (data, tier model, inference
and checks) in the script and its JSON output. The Explorer could consume the
same JSON later, and the page can be deleted.

## Data model

Revised twice after the first prototype. Entries were first identified by file
name, which let one library appear under several names. They were then
identified by a hand-picked link to what they instrument, which nothing could
verify. The model below replaces both.

**Everything is identified the way its own ecosystem identifies it:**
`<type>:<name>`, for example `npm:@nestjs/core`, `gem:rails`,
`maven:redis.clients:jedis`. Things in no package ecosystem use where they do
live: `github:<owner>/<repo>`, or `web:<slug>` for a closed product.

**One record per instrumentation, and the file and the name are the id:**
`data/<type>.yml` holds one key per package. A package cannot be listed twice.

**A record says what it instruments**, as another id:

```yaml
# data/npm.yml
nestjs-otel: { instruments: npm:@nestjs/core }
```

Until 2026-12-01 every record was a file of its own, `data/<type>/<name>.yml`.
Names with a slash in them became folders: 210 folders for 365 records, 175 of
them holding a single item, and 331 of the files held one line or none. One
file per ecosystem keeps every name as its ecosystem writes it and needs no
folders. The price is that two pull requests adding neighbouring lines can
conflict, which alphabetical order keeps rare.

- It is left out where the registry declares it (PyPI does); the record is then
  the name alone.
- A record with no `instruments`, and none declared, is native support: the
  package emits telemetry itself.
- **An entry is everything with the same `instruments` id.** Nobody has to find
  or edit another contributor's record.

### Fields

| Field | When |
|---|---|
| `instruments` | What this instruments. Absent for native support and where the registry declares it |
| `docs` | Optional; expected for native support and applications |
| `name` | Only for `web` records |
| `tier`, `license`, `repo` | Overrides, when what is inferred is wrong |

Unknown fields fail validation. There are no titles or descriptions.

### Tiers, inferred

- **native**: the record instruments itself.
- **first-party**: the instrumentation and what it instruments share a GitHub
  owner.
- **otel**: the repository is in an OpenTelemetry org, or the package is in a
  namespace only the project can publish under (`@opentelemetry/` on npm,
  `OpenTelemetry.` on NuGet, `open-telemetry/` on Packagist).
- **third-party**: everything else.

On the first run this reproduced the earlier hand-written tier for 333 of 354
records. For a Maven artifact the repository is read from the `<scm>` of its
newest POM. A POM that inherits it from a parent says nothing, and parents are
not followed; those few records carry a written `repo`, and a written `tier`
where the instrumented artifact is one of them.

### Asked at build time, never stored

| Fact | Source |
|---|---|
| The package exists; its repository, licence, deprecation | The registry of its type |
| What a Python package instruments | PyPI |
| Archived or missing repository; licence where the registry has none | GitHub |
| The language, where the id is in no package registry | GitHub: the main language of the repository of what is instrumented. Not asked for applications |
| CNCF project and its level | The CNCF landscape, by the repository of what is instrumented |

Existence is a metadata request to the registry, never an install.

### Languages

An npm package is JavaScript, so most entries get their language from their id.
An entry that is a path on GitHub does not: C++ and Swift libraries, Android
modules, and anything in Perl or Lua. For those, the build reads the
repository's main language from GitHub and maps it to the registry's codes
(C and C++ are both `cpp`). An application has no language here: it is
something you run, not something you write code against.

An implementation of OpenTelemetry for a language the project does not cover
is a record whose `instruments` is that language: `language:perl`. The entry is
then the language, and the implementations are the ways to get telemetry from
it. opentelemetry.io's "Other languages" page sends readers to the registry
for exactly these. Official implementations stay out, as core packages do.
The page lists documented languages first. The others are folded away
beneath them, and unfold when one of them is picked, typed or linked to.

### Explorer items

The Explorer's records become the same shape: Python and JavaScript items are
`pypi:` and `npm:` ids, .NET items `nuget:` ids, and Java agent modules
`javaagent:` ids, with modules for one Maven artifact merged. What they
instrument comes from the Explorer where it says, and from `data/explorer.yml`
where it does not.

### Output

`registry.json` is a list of `{ instruments, name?, cncf?, options }`, where an
option is `{ package?, tier, repo?, docs?, license? }`. A native option has no
`package`: it is the entry itself. Headings, languages and links to registry
pages follow from the ids and are derived on the page.

### Known limits

- A library published as several packages (`langchain` and `langchain-core`)
  becomes several entries.
- Platform signals such as Android ANR have nothing to name; each is its own
  entry.
- C++ and Swift have no dominant registry, so most of those ids are `github:`.

## Build

A standalone script, with no dependency on Astro, does this in order:

1. Load and validate every record.
2. Fetch the Ecosystem Explorer repo and read the latest release of each
   ecosystem it holds that is in scope: Java agent, JavaScript, Python and
   .NET. Each item becomes a record with an id of its own.
3. Ask the package registries about every package named, GitHub about every
   repository, and read the CNCF landscape.
4. Work out what each record instruments, and its tier.
5. Run the checks below.
6. Group the records that passed into one entry per instrumented id, order
   them by tier, then write `registry.json` (what the page renders) and
   `report.json` (check results).

The Explorer repo is read, not its website, because the website's index files
omit the source path, the library link and the instrumented package, and have
no .NET data.

Java needs grouping. The Explorer lists the Java agent per module, and one
library is often split by version range (`spring-webmvc-3.1`,
`spring-webmvc-5.3`, `spring-webmvc-6.0`). Modules that instrument the same
Maven artifact are merged into one record.

If the Explorer repo, GitHub or the CNCF landscape cannot be reached, the build
fails and the previous deploy stays live. It never publishes a site with
entries missing because a source was down. A package registry that does not
answer, after three tries, also stops the build: what it says decides what a
record instruments and its tier, and nothing is published from a guess. So
does a registry, or GitHub, that reports many packages or repositories missing
at once: that is the service changing, not the packages.

## Checks and lifecycle

Checks are about correctness, not activity. A quiet repo is fine; a dead link
or a fact that is no longer true is not.

| Check | Fails when |
|---|---|
| Schema | The file does not match the schema |
| `duplicate` | The Ecosystem Explorer already lists this package |
| `package` | The registry no longer has the package |
| `abandoned` | The registry marks it deprecated or withdrawn, or its repository is archived |
| `repo` | Its repository no longer exists |
| `licence` | No licence in the registry, none detected in the repository, none declared |
| `instruments` | It says it instruments a package that does not exist |
| `links` | The `docs` link, or the repository path a GitHub or Go id points at, does not resolve |

- **Per record:** a check fails for one record. That record is marked, hidden
  and later removed by taking its lines out of its file; other records on the
  same entry stay. An entry disappears from the site only when no record
  in it is left.
- **On a pull request:** all checks run, and a new finding in a record that is
  new, or written differently than on the base branch, blocks the merge with
  the reason. Findings the tracking issue already lists
  do not.
- **Weekly:** all checks run on every hand-written record. A failing record is
  marked: it is hidden from the site and listed in one tracking issue with the
  reason and the date it first failed. If the problem is fixed, or goes away,
  the mark clears on the next run.
- **Removal:** one standing pull request always contains exactly the records
  that have been marked for 30 days or more. It is rebuilt on every weekly
  run, so a fixed record drops out of it and a newly eligible one is added. If
  nothing is eligible, there is no pull request.
- **Rescan:** a maintainer can start the same run on demand from the removal
  pull request, and does so right before merging. Merging it is the
  maintainer's roughly monthly step; nothing is removed without that merge.
- A repo that moved is not a failure. The build prints it, and lists it in
  `report.json`, so the record can be updated.
- Explorer items are not checked here.
- When the Explorer starts covering a package that also has a hand-written
  record, the `duplicate` check marks the hand-written one. The Explorer's
  keeps showing, and the removal pull request clears the hand-written one.
  This is how the interim OTel files go away.
- An API or network error is never a failure. Only a definite answer marks a
  record.

The tracking issue is the only place the "first failed" date is kept, so the
checks add no commits to the repo.

## Site

One page: a search box, a filter rail and one table.

The first prototype copied today's registry cards. Cards suit entries that have
a title, a description and tags; these have two names and three facts, so a
card was mostly frame. The page now follows the list page of the Ecosystem
Explorer's design system (`ecosystem-explorer/DESIGN_V1.md`): filters with
counts beside the results, and the results as one table.

- **Table:** a row group per entry. The first column is the library or
  application and its ecosystem. The second is what to install, with licence
  and links on a quiet line beneath, or "Built in" for native support. The
  third is the kind of support. An entry with several ways to instrument it
  has one line per way, best first.
- **Filters:** language, support, and library or application, each option with
  its count. On a narrow screen they become three rows that scroll sideways.
- **Type and colour:** names are sans-serif; what you type to install is
  monospace. Colour is spent in one place, the dot for the kind of support, in
  OpenTelemetry's orange and blue. Light and dark follow the system setting.
- **Search:** spans the page and filters as you type. A word may be the start
  or the end of a name ("redis" finds "ioredis"), or one typo away if it is
  long enough. It can also be a fact: a language, an ecosystem, a licence, a
  kind of support or "cncf", so "python kafka" and "native cncf" work. The
  entry called exactly what was typed comes first. The filter counts follow
  the search.
- **One place says what is shown.** The search box holds the words and every
  filter, written as a qualifier: `language:python`, `support:native`,
  `kind:application`. Picking a filter in the rail writes it into the box, and
  typing or deleting one in the box presses or releases the rail. A qualifier
  that filters is coloured in the box; one that is misspelt or unfinished
  stays plain, which is how a mistake shows. A filter can hold several values,
  written `language:java,python` and ticked together in the rail; an entry has
  to match any one of them, and the filters still narrow each other. The address
  keeps `?s=`, `?language=`, `?tier=` and `?kind=` as separate parameters, so
  old links work.
- **No framework:** plain CSS and the system fonts. Search is client-side with
  MiniSearch.
- `?s=` and `?language=` work as they do today. `?component=` is ignored so old
  links still land on the page.
- A visible "Prototype" notice. What the kinds of support mean, how to add a
  record, and the link to `registry.json` for scripts and AI assistants are in
  one box under the search, folded to a single line. At the foot of a list
  this long nobody would reach them. Links that point into the box unfold it.

## Conversion

This is the first conversion, done before the data model above. It is kept as
a record of what was dropped.

A one-off script converts the current registry (`data/registry` in
opentelemetry.io at a pinned commit) into the new layout. It is throwaway.

| Group | Entries today | What happens |
|---|---:|---|
| Out-of-scope types | 535 | Dropped |
| Typed as instrumentation but not an instrumented app or library | 14 | Dropped (11 unofficial language SDKs, 3 zero-code agents) |
| OTel-owned, covered by the Explorer | 239 | Not written; generated at build |
| OTel-owned, not in the Explorer yet | about 181 | Written as `tier: otel` files, removed by the Duplicate check as the Explorer catches up |
| Native, first-party and third-party | about 182 | Written as hand-kept files |

Mapping: `isNative` and application integrations become `native`,
`isFirstParty` becomes `first-party`, a repo under `open-telemetry` becomes
`otel`, the rest `third-party`. Title, tags, authors, version, created date,
website, licence and CNCF level are not carried over, because they are
inferred or dropped.

Today's `description` becomes `note` only where `repo` points into a
subdirectory of a shared repo (about 220 options, for example the OTel contrib
repos and `traceloop/openllmetry`). Elsewhere it is dropped and the repo's own
description is used. This has to be settled before the manual pass, because
re-running the script afterwards is expensive.

Manual pass after the script:

- Name each target and merge the 31 targets that have more than one entry.
- Add the repo URL to open-source entries that lack one (18 today).
- Declare the licence where GitHub cannot detect it (10 today).
- Decide case by case on same-tier duplicates.

## Deploy and operations

- A Netlify site on the personal account builds from the repo, with the GitHub
  token as a build variable.
- GitHub Actions run the pull-request checks and the weekly check, which
  updates the tracking issue and rebuilds the standing removal pull request.
  The same run can be started by hand as a rescan. Each run also triggers a
  Netlify rebuild so inferred facts and hidden entries stay current.

## Left to the builder

- Code layout, schema library, and test approach.
- Exact shape of `registry.json` and `report.json`.
- How the Explorer repo is fetched, and how each adapter derives ids.
- Link-check timeouts, retries and concurrency.
- Markup details.

## Open questions

These do not block the prototype.

1. Settled: unofficial language implementations are entries of their own kind,
   see "Languages" under the data model.
2. Licence of the repo and its data. Proposed: Apache-2.0 for code and
   CC-BY-4.0 for data, as in opentelemetry.io.
3. What opentelemetry.io does with `/ecosystem/registry/` and the docs pages
   that read registry data once this replaces it.
4. How and when this converges with the Ecosystem Explorer.

## Decisions made without explicit confirmation

- Checks apply per record: one bad record does not hide an entry that still
  has a good one.
- There is no `website` field. Every link belongs to a record.
- Checks run weekly, plus on demand as a rescan.
- The tracking issue holds the "first failed" date.
- Explorer data is read from its repo, not its website.
- Java agent modules are merged per Maven artifact.
- The build fails, keeping the last deploy, when a data source is unreachable.
