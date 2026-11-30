// One-off: turns the target-based files (data/libraries, data/applications) into one record per
// package under data/<type>/. Not kept. Usage: node scripts/migrate.ts <explorer ecosystem-registry> [--write]
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { dump, load } from 'js-yaml';
import { idFromPath, parseId, pathFromId } from '../src/registry/ids.ts';
import type { Id } from '../src/registry/ids.ts';
import { readExplorer } from '../src/registry/explorer.ts';
import { lookupAll } from '../src/registry/registries.ts';

const [EX, flag] = process.argv.slice(2);
const WRITE = flag === '--write';
const U = null; // nothing nameable is instrumented

// What each old file's target is, in its ecosystem's own terms. null: nothing to name.
const T: Record<string, Id | null> = {
  // js
  'js/angular': 'npm:@angular/core', 'js/azure-sdk': 'npm:@azure/core-tracing', 'js/bullmq': 'npm:bullmq', 'js/cerbos': 'npm:@cerbos/core', 'js/confluent-kafka': 'npm:@confluentinc/kafka-javascript',
  'js/elasticsearch': 'npm:@elastic/elasticsearch', 'js/fastify': 'npm:fastify', 'js/fetch': U, 'js/grpc': 'npm:@grpc/grpc-js', 'js/host-metrics': U, 'js/http': U, 'js/kafkajs': 'npm:kafkajs',
  'js/langchain': 'npm:langchain', 'js/mongoose': 'npm:mongoose', 'js/mssql': 'npm:mssql', 'js/neo4j': 'npm:neo4j-driver', 'js/nestjs-core': 'npm:@nestjs/core', 'js/node-cache': 'npm:node-cache',
  'js/openai': 'npm:openai', 'js/prisma': 'npm:@prisma/client', 'js/remix': 'npm:@remix-run/server-runtime', 'js/rhea': 'npm:rhea', 'js/sequelize': 'npm:sequelize', 'js/tsc': 'npm:typescript',
  'js/typeorm': 'npm:typeorm', 'js/xml-http-request': U,
  // php
  'php/awssdk': 'packagist:aws/aws-sdk-php', 'php/cakephp': 'packagist:cakephp/cakephp', 'php/codeigniter': 'packagist:codeigniter4/framework', 'php/curl': U, 'php/doctrine': 'packagist:doctrine/dbal',
  'php/extamqp': U, 'php/extrdkafka': U, 'php/guzzle': 'packagist:guzzlehttp/guzzle', 'php/httpasyncclient': 'packagist:php-http/httplug', 'php/httpconfig': U, 'php/io': U,
  'php/laravel': 'packagist:laravel/framework', 'php/magento2': 'github:magento/magento2', 'php/mongodb': 'packagist:mongodb/mongodb', 'php/mysqli': U, 'php/openaiphp': 'packagist:openai-php/client', 'php/pdo': U,
  'php/postgresql': U, 'php/psr3': 'packagist:psr/log', 'php/psr6': 'packagist:psr/cache', 'php/psr14': 'packagist:psr/event-dispatcher', 'php/psr15': 'packagist:psr/http-server-middleware',
  'php/psr16': 'packagist:psr/simple-cache', 'php/psr18': 'packagist:psr/http-client', 'php/reactphp': 'packagist:react/http', 'php/session': U, 'php/slim': 'packagist:slim/slim',
  'php/symfony': 'packagist:symfony/symfony', 'php/twig': 'packagist:twig/twig', 'php/wordpress': 'github:WordPress/WordPress', 'php/yii': 'packagist:yiisoft/yii2', 'php/class': U,
  // erlang
  ...Object.fromEntries(['ecto', 'oban', 'phoenix', 'redix', 'bandit', 'broadway', 'commanded', 'cowboy', 'dataloader', 'elli', 'finch', 'grpc', 'grpcbox', 'httpoison', 'nebulex', 'req', 'tesla', 'xandra'].map((x) => [`erlang/${x}`, `hex:${x}` as Id])),
  // rust
  ...Object.fromEntries(['actix-web', 'axum', 'tide', 'tower', 'tracing', 'trillium'].map((x) => [`rust/${x}`, `crates:${x}` as Id])),
  // dotnet
  'dotnet/elasticsearchclient': 'nuget:Elastic.Clients.Elasticsearch', 'dotnet/kafkaflow': 'nuget:KafkaFlow', 'dotnet/mysqldata': 'nuget:MySql.Data', 'dotnet/masstransit': 'nuget:MassTransit', 'dotnet/http': 'nuget:System.Net.Http',
  // java
  'java/apache-dubbo': 'maven:org.apache.dubbo:dubbo', 'java/azure-sdk': 'maven:com.azure:azure-core', 'java/extensionkotlin': U, 'java/grpc': 'maven:io.grpc:grpc-core', 'java/jaxrs-client': U,
  'java/jdbi': 'maven:org.jdbi:jdbi3-core', 'java/jenkins': 'github:jenkinsci/jenkins', 'java/jmxmetrics': U, 'java/micrometer-tracing': 'maven:io.micrometer:micrometer-tracing',
  'java/opencensusshim': 'maven:io.opencensus:opencensus-api', 'java/annotations': U, 'java/elasticsearch-api-client': 'maven:co.elastic.clients:elasticsearch-java',
  // python
  'python/anthropic': 'pypi:anthropic', 'python/azure-sdk': 'pypi:azure-core', 'python/bedrock': 'pypi:boto3', 'python/chromadb': 'pypi:chromadb', 'python/claude-agent-sdk': 'pypi:claude-agent-sdk',
  'python/cohere': 'pypi:cohere', 'python/dspy': 'pypi:dspy', 'python/google-genai': 'pypi:google-genai', 'python/grpc': 'pypi:grpcio', 'python/haystack': 'pypi:haystack-ai', 'python/langchain': 'pypi:langchain',
  'python/llamaindex': 'pypi:llama-index', 'python/milvus': 'pypi:pymilvus', 'python/mistralai': 'pypi:mistralai', 'python/ollama': 'pypi:ollama', 'python/openai-agents': 'pypi:openai-agents', 'python/openai': 'pypi:openai',
  'python/opentracing-shim': 'pypi:opentracing', 'python/pinecone': 'pypi:pinecone', 'python/qdrant': 'pypi:qdrant-client', 'python/replicate': 'pypi:replicate', 'python/transformers': 'pypi:transformers',
  'python/vertexai': 'pypi:google-cloud-aiplatform', 'python/watsonx': 'pypi:ibm-watsonx-ai', 'python/weaviate': 'pypi:weaviate-client', 'python/traceverde': U,
  // ruby: where the gem is not simply the instrumentation's suffix
  'ruby/action-pack': 'gem:actionpack', 'ruby/action-view': 'gem:actionview', 'ruby/actionmailer': 'gem:actionmailer', 'ruby/active-job': 'gem:activejob', 'ruby/active-record': 'gem:activerecord',
  'ruby/active-storage': 'gem:activestorage', 'ruby/active-support': 'gem:activesupport', 'ruby/active-model-serializers': 'gem:active_model_serializers', 'ruby/aws-sdk': 'gem:aws-sdk-core',
  'ruby/awslambda': U, 'ruby/delayed-job': 'gem:delayed_job', 'ruby/factory-bot': 'gem:factory_bot', 'ruby/http-client': 'gem:httpclient', 'ruby/restclient': 'gem:rest-client', 'ruby/ruby-llm': 'gem:ruby_llm',
  'ruby/rspec': 'gem:rspec-core', 'ruby/ruby-kafka': 'gem:ruby-kafka', 'ruby/net-ldap': 'gem:net-ldap', 'ruby/net-http': 'gem:net-http', 'ruby/concurrent-ruby': 'gem:concurrent-ruby',
  // go: where the import path is not the repository address
  'go/gorm': 'go:gorm.io/gorm', 'go/grpc': 'go:google.golang.org/grpc', 'go/mongodb': 'go:go.mongodb.org/mongo-driver', 'go/zap': 'go:go.uber.org/zap', 'go/client-go': 'go:k8s.io/client-go', 'go/host': U, 'go/mcp': U,
  'go/runtime': 'go:runtime', 'go/log': 'go:log', 'go/slog': 'go:log/slog', 'go/net-http': 'go:net/http', 'go/database-sql': 'go:database/sql',
  // android, cpp, lua, perl, swift
  'android/okhttp3': 'maven:com.squareup.okhttp3:okhttp', 'android/okhttp3websocket': 'maven:com.squareup.okhttp3:okhttp',
  'cpp/boostlog': 'github:boostorg/log', 'cpp/glog': 'github:google/glog', 'cpp/grpc': 'github:grpc/grpc', 'cpp/httpd': 'github:apache/httpd', 'cpp/log4cxx': 'github:apache/logging-log4cxx', 'cpp/nginx': 'github:nginx/nginx',
  'cpp/spdlog': 'github:gabime/spdlog', 'cpp/otel-webserver-module': U, 'lua/apache-apisix': 'github:apache/apisix', 'perl/mojolicious': 'github:mojolicious/mojo', 'perl/plack': 'github:plack/Plack',
  // applications with a separate first-party integration
  'app/roadrunner': 'github:roadrunner-server/roadrunner',
};
// Native support in a library that listed no package: the package it lives in.
const NATIVE: Record<string, Id> = {
  'js/nextjs': 'npm:next', 'js/sveltekit': 'npm:@sveltejs/kit', 'dotnet/http': 'nuget:System.Net.Http', 'java/elasticsearch-api-client': 'maven:co.elastic.clients:elasticsearch-java',
  'python/elasticsearch-client': 'pypi:elasticsearch', 'ruby/elasticsearch': 'gem:elasticsearch',
};
// Explorer items that do not say what they instrument, as far as I can name it.
const EXPLORER_GAPS: Record<string, Id> = {
  'nuget:OpenTelemetry.Instrumentation.AspNetCore': 'github:dotnet/aspnetcore', 'nuget:OpenTelemetry.Instrumentation.AWS': 'nuget:AWSSDK.Core', 'nuget:OpenTelemetry.Instrumentation.AWSLambda': 'nuget:Amazon.Lambda.Core',
  'nuget:OpenTelemetry.Instrumentation.Cassandra': 'nuget:CassandraCSharpDriver', 'nuget:OpenTelemetry.Instrumentation.ConfluentKafka': 'nuget:Confluent.Kafka',
  'nuget:OpenTelemetry.Instrumentation.EntityFrameworkCore': 'nuget:Microsoft.EntityFrameworkCore', 'nuget:OpenTelemetry.Instrumentation.GrpcCore': 'nuget:Grpc.Core',
  'nuget:OpenTelemetry.Instrumentation.GrpcNetClient': 'nuget:Grpc.Net.Client', 'nuget:OpenTelemetry.Instrumentation.Hangfire': 'nuget:Hangfire.Core', 'nuget:OpenTelemetry.Instrumentation.Http': 'nuget:System.Net.Http',
  'nuget:OpenTelemetry.Instrumentation.Kusto': 'nuget:Microsoft.Azure.Kusto.Data', 'nuget:OpenTelemetry.Instrumentation.Owin': 'nuget:Microsoft.Owin', 'nuget:OpenTelemetry.Instrumentation.Quartz': 'nuget:Quartz',
  'nuget:OpenTelemetry.Instrumentation.ServiceFabricRemoting': 'nuget:Microsoft.ServiceFabric.Services.Remoting', 'nuget:OpenTelemetry.Instrumentation.SqlClient': 'nuget:Microsoft.Data.SqlClient',
  'nuget:OpenTelemetry.Instrumentation.StackExchangeRedis': 'nuget:StackExchange.Redis', 'nuget:OpenTelemetry.Instrumentation.Wcf': 'nuget:System.ServiceModel.Primitives',
  'npm:@opentelemetry/instrumentation-anthropic': 'npm:@anthropic-ai/sdk', 'npm:@opentelemetry/instrumentation-langchain': 'npm:langchain', 'npm:@opentelemetry/instrumentation-openai': 'npm:openai',
  'npm:@opentelemetry/instrumentation-openai-agents': 'npm:@openai/agents', 'npm:@opentelemetry/instrumentation-nestjs-core': 'npm:@nestjs/core', 'npm:@opentelemetry/instrumentation-kafkajs': 'npm:kafkajs',
  'npm:@opentelemetry/instrumentation-mongoose': 'npm:mongoose', 'npm:@opentelemetry/instrumentation-sequelize': 'npm:sequelize', 'npm:@opentelemetry/instrumentation-typeorm': 'npm:typeorm',
  'pypi:opentelemetry-instrumentation-asgi': 'pypi:asgiref', 'pypi:opentelemetry-instrumentation-system-metrics': 'pypi:psutil',
};

const gh = (url: string | undefined) => /^https?:\/\/github\.com\/([^/]+)\/([^/#?]+?)(?:\.git)?(?:\/(?:tree|blob)\/[^/]+\/(.+?))?\/*$/.exec(url ?? '');
const githubId = (url: string): Id | undefined => { const m = gh(url); return m ? (`github:${m[1]}/${m[2]}${m[3] ? `/${m[3]}` : ''}` as Id) : undefined; };
const tail = (u: string) => u.replace(/\/+$/, '').split('/').pop()!;
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function ownId(lang: string, slug: string, d: any, o: any): Id | undefined {
  if (o.package && parseId(o.package)) return o.package;
  if (o.tier === 'native') {
    if (NATIVE[`${lang}/${slug}`]) return NATIVE[`${lang}/${slug}`];
    return githubId(o.repo ?? d.target) ?? (`web:${slug}` as Id);
  }
  if (!o.repo) return `web:${slug}` as Id;
  const m = gh(o.repo);
  const seg = tail(o.repo);
  if (lang === 'python' && /instrumentation|^opentelemetry-|^openinference-/.test(seg)) return `pypi:${seg}`;
  if (lang === 'erlang' && /^opentelemetry_/.test(seg)) return `hex:${seg}`;
  if (lang === 'js' && m?.[1] === 'open-telemetry' && /^opentelemetry-instrumentation-/.test(seg)) return `npm:@opentelemetry/${seg.replace(/^opentelemetry-/, '')}`;
  if (lang === 'js' && m?.[1] === 'open-telemetry' && seg === 'host-metrics') return 'npm:@opentelemetry/host-metrics';
  if (lang === 'go' && m) return m[1] === 'open-telemetry' && m[2] === 'opentelemetry-go-contrib' ? (`go:go.opentelemetry.io/contrib${m[3] ? `/${m[3]}` : ''}` as Id) : (`go:github.com/${m[1]}/${m[2]}${m[3] ? `/${m[3]}` : ''}` as Id);
  return githubId(o.repo);
}

function instrumentsId(lang: string, slug: string, d: any, o: any, gems: Set<string>): Id | undefined {
  if (o.tier === 'native') return undefined;
  const key = `${lang}/${slug}`;
  if (key in T) return T[key] ?? undefined;
  if (lang === 'ruby') { const x = (o.package ?? '').replace('gem:opentelemetry-instrumentation-', ''); for (const c of [x, x.replace(/_/g, '-'), x.replace(/_/g, '')]) if (gems.has(c)) return `gem:${c}`; }
  const t = gh(d.target);
  if (lang === 'go') return t ? (`go:github.com/${t[1]}/${t[2]}` as Id) : /^https:\/\/pkg\.go\.dev\//.test(d.target) ? (`go:${d.target.replace('https://pkg.go.dev/', '')}` as Id) : undefined;
  if (lang === 'app') return undefined;
  return t && !t[3] ? (`github:${t[1]}/${t[2]}` as Id) : undefined;
}

// ---- read the old files
const old = (readdirSync('data', { recursive: true }) as string[]).filter((f) => /^(libraries|applications)\/.+\.yml$/.test(f)).sort();
const rubyCandidates = new Set<string>();
const parsed = old.map((f) => { const d = load(readFileSync(`data/${f}`, 'utf8')) as any; const lang = f.startsWith('applications/') ? 'app' : f.split('/')[1]; return { f, lang, slug: tail(f).replace('.yml', ''), d }; });
for (const p of parsed) if (p.lang === 'ruby') for (const o of p.d.options) { const x = (o.package ?? '').replace('gem:opentelemetry-instrumentation-', ''); for (const c of [x, x.replace(/_/g, '-'), x.replace(/_/g, '')]) rubyCandidates.add(c); }
const gemLookup = await lookupAll([...rubyCandidates].filter(Boolean).map((g) => `gem:${g}` as Id));
const gems = new Set([...gemLookup].filter(([, v]) => v !== 'unknown' && v.exists).map(([k]) => k.slice(4)));

type Rec = { id: Id; from: string; oldTier: string; body: Record<string, string> };
const recs: Rec[] = []; const problems: string[] = [];
for (const { f, lang, slug, d } of parsed) {
  for (const o of d.options) {
    const id = ownId(lang, slug, d, o);
    if (!id) { problems.push(`no id: ${f}`); continue; }
    const instruments = instrumentsId(lang, slug, d, o, gems);
    const body: Record<string, string> = {};
    if (id.startsWith('web:')) body.name = d.name ?? slug;
    if (instruments && instruments !== id) body.instruments = instruments;
    if (o.docs && (o.tier === 'native' || o.tier === 'first-party' || id.startsWith('web:'))) body.docs = o.docs;
    if (id.startsWith('web:') && !body.docs) body.docs = d.target;
    if (o.license && o.license !== 'proprietary') body.license = o.license;
    recs.push({ id, from: `${lang}/${slug}`, oldTier: o.tier, body });
  }
}
const seen = new Map<string, string>();
for (const r of recs) { if (seen.has(r.id)) problems.push(`same id twice: ${r.id} (${seen.get(r.id)} and ${r.from})`); seen.set(r.id, r.from); }

// ---- ask the registries: does every id exist, and what does PyPI already declare
const ids = [...new Set(recs.flatMap((r) => [r.id, ...(r.body.instruments ? [r.body.instruments as Id] : [])]))];
const lookup = await lookupAll(ids);
const gone = ids.filter((id) => { const v = lookup.get(id); return v && v !== 'unknown' && !v.exists; });
let declared = 0;
for (const r of recs) {
  const v = lookup.get(r.id);
  const says = v && v !== 'unknown' ? v.declares?.[0] : undefined;
  if (!says) continue;
  if (r.body.instruments && r.body.instruments !== says) problems.push(`PyPI says ${r.id} instruments ${says}; I had ${r.body.instruments}`);
  delete r.body.instruments; // the registry says it; the file stays empty
  declared++;
}
const explorer = readExplorer(EX);
const gaps = Object.entries(EXPLORER_GAPS).filter(([id]) => { const e = explorer.find((x) => x.id === id); return e && !e.instruments; });
const staleGaps = Object.keys(EXPLORER_GAPS).filter((id) => !explorer.some((x) => x.id === id));
const gapLookup = await lookupAll(gaps.map(([, v]) => v));
const goneGaps = gaps.filter(([, v]) => { const x = gapLookup.get(v); return x && x !== 'unknown' && !x.exists; });

const by = (f: (r: Rec) => string) => JSON.stringify(recs.reduce((m: any, r) => ((m[f(r)] = (m[f(r)] ?? 0) + 1), m), {}));
console.log(`records: ${recs.length} from ${old.length} old files | by type: ${by((r) => r.id.split(':')[0])}`);
console.log(`instruments written: ${recs.filter((r) => r.body.instruments).length} | left to PyPI: ${declared} | native or nothing nameable: ${recs.filter((r) => !r.body.instruments).length - declared}`);
console.log(`ids the registries do not have (${gone.length}): ${gone.join(', ') || 'none'}`);
console.log(`no definite answer for ${ids.filter((id) => lookup.get(id) === 'unknown').length} ids, by type: ${JSON.stringify(ids.filter((id) => lookup.get(id) === 'unknown').reduce((m: any, id) => ((m[id.split(':')[0]] = (m[id.split(':')[0]] ?? 0) + 1), m), {}))}`);
console.log(`explorer gaps mapped: ${gaps.length} | map keys the Explorer does not have: ${staleGaps.join(', ') || 'none'} | mapped to something that does not exist: ${goneGaps.map(([k, v]) => `${k} -> ${v}`).join(', ') || 'none'}`);
console.log(`problems (${problems.length}):\n  ${problems.join('\n  ') || 'none'}`);

if (WRITE) {
  rmSync('data/libraries', { recursive: true, force: true }); rmSync('data/applications', { recursive: true, force: true });
  for (const r of recs) {
    const path = `data/${pathFromId(r.id)}`;
    if (idFromPath(pathFromId(r.id)) !== r.id) throw new Error(`path does not round-trip: ${r.id}`);
    mkdirSync(dirname(path), { recursive: true });
    const lk = lookup.get(r.id);
    const says = lk && lk !== 'unknown' && lk.declares?.[0];
    writeFileSync(path, Object.keys(r.body).length ? dump(r.body, { lineWidth: -1, quotingType: '"' }) : says ? `# ${r.id.split(':')[0] === 'pypi' ? 'PyPI' : 'Its registry'} says what this instruments: ${says}\n` : '# Nothing to add: this is native support, or instruments nothing that has a name.\n');
  }
  writeFileSync('data/explorer.yml', ['# What an Ecosystem Explorer item instruments, where the Explorer does not say.', '# <instrumentation id>: <id of what it instruments>', '', ...gaps.sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => `${k}: ${v}`), ''].join('\n'));
  writeFileSync('.migration-tiers.json', JSON.stringify(Object.fromEntries(recs.map((r) => [pathFromId(r.id), r.oldTier]))));
  console.log('written.');
}
