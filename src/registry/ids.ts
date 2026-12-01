// Everything in the registry is identified the way its own ecosystem identifies it:
// "<type>:<name>", for example npm:@nestjs/core or gem:rails. Things that live in no
// package ecosystem use where they do live: github:<owner>/<repo>, or web:<slug> for a
// closed product. No imports, so the browser bundle can use this too.

export type Id = `${string}:${string}`;

interface TypeInfo {
  language?: string;
  page?: (name: string) => string;
}

const githubPage = (name: string) => {
  const [owner, repo, ...path] = name.split('/');
  return `https://github.com/${owner}/${repo}${path.length ? `/tree/HEAD/${path.join('/')}` : ''}`;
};

export const TYPES: Record<string, TypeInfo> = {
  npm: { language: 'js', page: (n) => `https://www.npmjs.com/package/${n}` },
  pypi: { language: 'python', page: (n) => `https://pypi.org/project/${n}/` },
  gem: { language: 'ruby', page: (n) => `https://rubygems.org/gems/${n}` },
  nuget: { language: 'dotnet', page: (n) => `https://www.nuget.org/packages/${n}` },
  maven: { language: 'java', page: (n) => `https://central.sonatype.com/artifact/${n.replace(':', '/')}` },
  go: { language: 'go', page: (n) => `https://pkg.go.dev/${n}` },
  crates: { language: 'rust', page: (n) => `https://crates.io/crates/${n}` },
  hex: { language: 'erlang', page: (n) => `https://hex.pm/packages/${n}` },
  packagist: { language: 'php', page: (n) => `https://packagist.org/packages/${n}` },
  // A CPAN distribution, as in Plack-Middleware-OpenTelemetry: not the module name with "::".
  cpan: { language: 'perl', page: (n) => `https://metacpan.org/dist/${n}` },
  pub: { language: 'dart', page: (n) => `https://pub.dev/packages/${n}` },
  // A module of the OpenTelemetry Java agent: not installable by itself, so not a Maven id.
  javaagent: { language: 'java' },
  github: { page: githubPage },
  web: {},
  // A programming language: what an implementation of OpenTelemetry that is not part of the
  // project is for. Only ever what a record instruments, never a record.
  language: {},
};

export function parseId(s: string): { type: string; name: string } | undefined {
  const i = s.indexOf(':');
  if (i < 1 || i === s.length - 1) return undefined;
  const type = s.slice(0, i);
  const name = s.slice(i + 1);
  // A Maven artifact is only found under its group.
  if (type === 'maven' && !/^[^:]+:[^:]+$/.test(name)) return undefined;
  return TYPES[type] ? { type, name } : undefined;
}

export const typeOf = (id: Id): string => id.slice(0, id.indexOf(':'));
export const nameOf = (id: Id): string => id.slice(id.indexOf(':') + 1);
export const languageOf = (id: Id): string | undefined => (typeOf(id) === 'language' ? nameOf(id) : TYPES[typeOf(id)]?.language);

// GitHub's names for languages that the registry already has a code for.
const GITHUB_LANGUAGES: Record<string, string> = { 'C++': 'cpp', C: 'cpp', 'C#': 'dotnet', 'F#': 'dotnet', JavaScript: 'js', TypeScript: 'js', Elixir: 'erlang' };
/** The registry's code for what GitHub calls a repository's main language. */
export const languageCode = (name: string): string => GITHUB_LANGUAGES[name] ?? name.toLowerCase().replace(/[^a-z0-9+#]+/g, '-');
export const pageOf = (id: Id): string | undefined => TYPES[typeOf(id)]?.page?.(nameOf(id));

/** `file` is relative to the data dir: "<type>/<name>.yml". Maven's group:artifact is group/artifact on disk. */
export function idFromPath(file: string): Id | undefined {
  const m = /^([a-z]+)\/(.+)\.ya?ml$/.exec(file);
  if (!m || !TYPES[m[1]]) return undefined;
  const name = m[1] === 'maven' ? m[2].replace('/', ':') : m[2];
  return parseId(`${m[1]}:${name}`) ? `${m[1]}:${name}` : undefined;
}

// Go module paths that are not their repository's address.
const GO_HOSTS: [RegExp, string][] = [
  [/^go\.opentelemetry\.io\/contrib(\/|$)/, 'open-telemetry/opentelemetry-go-contrib'],
  [/^go\.opentelemetry\.io\/otel(\/|$)/, 'open-telemetry/opentelemetry-go'],
  [/^google\.golang\.org\/grpc(\/|$)/, 'grpc/grpc-go'],
  [/^go\.mongodb\.org\/mongo-driver(\/|$)/, 'mongodb/mongo-go-driver'],
  [/^k8s\.io\/client-go(\/|$)/, 'kubernetes/client-go'],
  [/^gorm\.io\/gorm(\/|$)/, 'go-gorm/gorm'],
  [/^gorm\.io\/plugin\/opentelemetry(\/|$)/, 'go-gorm/opentelemetry'],
  [/^go\.uber\.org\/zap(\/|$)/, 'uber-go/zap'],
];

/** The repository an id implies without asking anyone: GitHub ids, and Go modules. */
export function repoFromId(id: Id): string | undefined {
  const type = typeOf(id);
  const name = nameOf(id);
  if (type === 'github') return githubPage(name);
  if (type !== 'go') return undefined;
  const gh = /^github\.com\/([^/]+\/[^/]+)(?:\/(.+))?$/.exec(name);
  if (gh) return githubPage(gh[2] ? `${gh[1]}/${gh[2]}` : gh[1]);
  for (const [prefix, repo] of GO_HOSTS) {
    if (prefix.test(name)) {
      const rest = name.replace(prefix, '');
      return githubPage(rest ? `${repo}/${rest}` : repo);
    }
  }
  // No dot in the first segment: the standard library.
  return name.split('/')[0].includes('.') ? undefined : 'https://github.com/golang/go';
}
