# OTel Registry (prototype)

> [!WARNING]
> This is a prototype. It is not an official OpenTelemetry project, and its data
> may be incomplete. The official registry is at
> <https://opentelemetry.io/ecosystem/registry/>.

A leaner take on the OpenTelemetry registry. It lists **applications and
libraries you can get OpenTelemetry telemetry from**, one entry per instrumented
thing. Where there are several ways to instrument something, they are ordered:

1. **native**: the app or library emits OpenTelemetry telemetry itself.
2. **first-party**: a plugin or instrumentation library maintained by the
   project that owns the app or library.
3. **otel**: instrumentation in the `open-telemetry` GitHub org.
4. **third-party**: everything else.

The background and the decisions are in [docs/design.md](docs/design.md).

## Add or fix a record

Everything is identified the way its own ecosystem identifies it: `<type>:<name>`,
for example `npm:@nestjs/core`, `gem:rails` or `maven:redis.clients:jedis`.

There is one file per ecosystem, `data/<type>.yml`, and a record is one entry in
it: the package's name, then what it instruments. **The file and the name are
the id**, so a package cannot be listed twice.

```yaml
# data/npm.yml
nestjs-otel: { instruments: npm:@nestjs/core }
```

Everything that instruments the same package ends up in one entry.

**Leave `instruments` out when the registry already says it.** Python
instrumentation packages declare what they instrument on PyPI, so their record
is the name and nothing else:

```yaml
# data/pypi.yml
openinference-instrumentation-openai:
```

**Native support** is a record with no `instruments`: the package emits
telemetry itself.

```yaml
# data/nuget.yml
MassTransit: { docs: https://masstransit.io/documentation/configuration/observability }
```

**An application** lives on GitHub, not in a package registry, so that is its
type. A closed product has no ecosystem and is the one thing that needs a name:

```yaml
# data/github.yml
kubernetes/kubernetes:
  docs: https://kubernetes.io/docs/concepts/cluster-administration/system-traces/
```

```yaml
# data/web.yml
claude-code:
  name: Claude Code
  docs: https://code.claude.com/docs/en/monitoring-usage
```

Fields on one line in `{ }` and fields indented under the name mean the same.
Keep each file in alphabetical order, so that two pull requests rarely touch the
same lines.

### Types

| Type | Lives in | A name in `data/<type>.yml` |
|---|---|---|
| `npm` | npm | `"@fastify/otel"` (a scoped name needs the quotes) |
| `pypi` | PyPI | `openinference-instrumentation-openai` |
| `gem` | RubyGems | `opentelemetry-instrumentation-sidekiq` |
| `nuget` | NuGet | `MassTransit` |
| `maven` | Maven Central, as `<group>:<artifact>` | `io.grpc:grpc-opentelemetry` |
| `go` | Go modules | `github.com/XSAM/otelsql` |
| `crates` | crates.io | `axum-tracing-opentelemetry` |
| `hex` | Hex | `opentelemetry_phoenix` |
| `packagist` | Packagist | `open-telemetry/opentelemetry-auto-laravel` |
| `cpan` | CPAN, by distribution name | `Plack-Middleware-OpenTelemetry` |
| `pub` | pub.dev | `dartastic_opentelemetry` |
| `github` | GitHub, only for things in none of the registries above: an application, a plugin, a C++ or Swift library | `kubernetes/kubernetes` |
| `web` | Nowhere: a closed product | `claude-code` |
| `language` | A programming language. Only ever what a record instruments | none: see below |

### Languages without an official implementation

An implementation of OpenTelemetry for a language the project does not cover,
such as Perl or OCaml, is a record like any other. What it instruments is the
language:

```yaml
# data/cpan.yml
OpenTelemetry: { instruments: language:perl }
```

Official implementations are not listed; they are in the
[documentation](https://opentelemetry.io/docs/languages/).

### Fields

| Field | When |
|---|---|
| `instruments` | The id of what this instruments. Leave out for native support, and where the registry declares it |
| `docs` | Optional. Expected for native support and applications |
| `name` | Only in `data/web.yml` |
| `tier`, `license`, `repo` | Overrides, only when what is inferred is wrong |

Nothing else is written. When the site is built, the package registry says
where the code lives, its licence and whether it has been withdrawn; GitHub
says whether the repository is archived, and what language it is written in
where the id is in no package registry; the CNCF landscape gives the CNCF
status. There are no titles or descriptions.

### Tiers are inferred

1. **native**: the package instruments itself.
2. **first-party**: the instrumentation and what it instruments have the same
   owner on GitHub.
3. **otel**: it lives in the `open-telemetry` org, or in a namespace only the
   project can publish under.
4. **third-party**: everything else.

The pull-request check prints how each changed record was read, for example
`instruments npm:@nestjs/core (written), tier third-party`, so a wrong reading
is visible before merging.

### Ecosystem Explorer items

Instrumentation maintained by OpenTelemetry is not written here. It comes from
the [Ecosystem Explorer](https://explorer.opentelemetry.io), which for Java,
Python and most of JavaScript also says what each item instruments. Where it
does not, [`data/explorer.yml`](data/explorer.yml) fills the gap:

```yaml
nuget:OpenTelemetry.Instrumentation.StackExchangeRedis: nuget:StackExchange.Redis
```

## Checks, and what "marked" means

Checks are about correctness, not activity. A record fails when:

| Check | Fails when |
|---|---|
| `duplicate` | The Ecosystem Explorer already lists this package |
| `package` | The registry no longer has the package |
| `abandoned` | The registry marks it deprecated or withdrawn, or its repository is archived |
| `repo` | Its repository no longer exists |
| `licence` | No licence in the registry, none detected in the repository, none declared |
| `instruments` | It says it instruments a package that does not exist |
| `links` | The `docs` link, or the repository path a GitHub or Go id points at, does not resolve |

Existence is checked by asking each registry for the package metadata, never by
installing anything.

- **Pull requests:** a new finding in a record the pull request adds or edits
  blocks the merge. Findings the tracking issue already lists do not.
- **Every build of the site** leaves out a record that fails a check at that
  moment.
- **Weekly scan:** a failing record is *marked*: listed in the issue "Marked
  records" with the reason and the date it first failed.
- **Follow up:** fix the record, or the cause. The mark clears on the next scan
  that can answer the check it failed.
- **Removal:** one standing pull request takes out the records that have been
  marked for 30 days. A maintainer rescans (run the *Scan* workflow by hand)
  and merges it.
- A network or API error never marks anything.

A check applies to one record. An entry stays visible as long as one record in
it is left.

## Run it locally

Needs Node 26.

```sh
npm install
npm test
GITHUB_TOKEN=$(gh auth token) npm run build   # builds data, then the site into dist/
npx astro preview
```

Without `GITHUB_TOKEN` the build still works. The package registries and the
links are asked and checked as usual; what only GitHub knows is missing:
whether a repository is archived or gone, licences GitHub detects, and the
language of entries that are in no package registry. The scan does nothing
without a token.

If a package registry does not answer after three tries, the build stops
instead of publishing a guess. Run it again.

## How it is put together

- `data/`: the hand-written records, and `explorer.yml`.
- `src/registry/`: plain TypeScript with no dependency on the page. It loads
  the records, reads the Ecosystem Explorer's data, asks the package registries
  and GitHub, runs the checks and writes `public/registry.json` and
  `report.json`.
- `src/pages/`, `src/components/`: one Astro page that renders
  `registry.json` as a search box, filters and one table, in plain CSS. It is
  meant to be replaceable.
- `.github/workflows/`: the pull-request check and the weekly scan.
The records were converted from the registry data in
[open-telemetry/opentelemetry.io](https://github.com/open-telemetry/opentelemetry.io/tree/main/data/registry).

## Licence

Not decided yet, which is why there is no `LICENSE` file. The proposal is
Apache-2.0 for the code and CC-BY-4.0 for the data, as in opentelemetry.io.

## Deploying

Not set up yet. Today a snapshot is built by hand and pushed to the `gh-pages`
branch, which GitHub Pages serves at <https://svrnm.github.io/otel-registry/>:

```sh
BASE_PATH=/otel-registry/ npx astro build --outDir <folder>   # after `npm run data`
```

Nothing rebuilds it, so facts read at build time go stale until someone does.

The site is static and is meant to build on Netlify with `npm run build`:

- Set `GITHUB_TOKEN` (read-only access to public repositories) in the Netlify
  site's environment variables.
- Add the Netlify build hook URL as the repository secret
  `NETLIFY_BUILD_HOOK`, so each scan refreshes the site.
- In the repository's Actions settings, allow GitHub Actions to create pull
  requests. The scan needs it for the removal pull request.
