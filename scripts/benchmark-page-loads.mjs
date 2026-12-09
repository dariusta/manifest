#!/usr/bin/env node
/**
 * Page-load benchmark for the three dashboard GETs behind the slowest pages:
 *
 *   GET /api/v1/providers/plan-usage   (Plan Usage page)
 *   GET /api/v1/billing/status         (sidebar / upgrade / account)
 *   GET /api/v1/providers/usage        (Subscriptions / Usage-based pages)
 *
 * Seeds a fixed fixture (3 provider connections, 5,000 attempts spread over the
 * last 30 days) into a LOCAL dev database — never production — then times each
 * endpoint once cold and N times warm, reporting p50.
 *
 * "Cold" is the first hit after the backend process starts, so run this against
 * a freshly started backend (see the plan's Task 1). The server-side response
 * cache (StaleAnalyticsCacheInterceptor, 30s fresh) is what makes later hits
 * warm; plan-usage has no server cache today, so each of its hits is a real
 * query. Warm numbers are therefore only comparable across runs that used the
 * same protocol.
 *
 * Auth is a Better Auth session cookie from the seeded dev login; no provider
 * API is ever contacted by this script (plan-usage probes run server-side and
 * may fail — only latency is measured, not correctness).
 *
 * Usage:
 *   DATABASE_URL=postgresql://... API_BASE=http://127.0.0.1:38240 \
 *   BENCH_EMAIL=admin@manifest.build BENCH_PASSWORD=<seeded dev password> \
 *   node scripts/benchmark-page-loads.mjs [--runs 5] [--json out.json]
 *
 * `pg` resolves from packages/backend, so run `npm ci` first.
 */
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { performance } from 'node:perf_hooks';

const require = createRequire(new URL('../packages/backend/package.json', import.meta.url));
const { Client } = require('pg');

const TENANT_ID = 'seed-tenant-001';
const AGENT_ID = 'seed-agent-001';
const AGENT_NAME = 'demo-agent';
const FIXTURE_PROVIDERS = 3;
const FIXTURE_MESSAGES = 5000;

const ENDPOINTS = [
  '/api/v1/providers/plan-usage',
  '/api/v1/billing/status',
  '/api/v1/providers/usage',
];

function parseArgs(argv) {
  const a = {
    runs: 5,
    json: null,
    url: process.env.DATABASE_URL,
    base: process.env.API_BASE ?? 'http://127.0.0.1:38240',
    email: process.env.BENCH_EMAIL ?? 'admin@manifest.build',
    // No default: the seeded dev password is environment-specific, so it is
    // supplied explicitly rather than baked into a committed script.
    password: process.env.BENCH_PASSWORD,
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--runs') a.runs = Number(argv[++i]);
    else if (argv[i] === '--json') a.json = argv[++i];
    else if (argv[i] === '--url') a.url = argv[++i];
    else if (argv[i] === '--base') a.base = argv[++i];
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!a.url) throw new Error('DATABASE_URL (or --url) is required');
  if (!a.password) throw new Error('BENCH_PASSWORD is required (seeded dev login password)');
  if (!Number.isInteger(a.runs) || a.runs < 1) throw new Error('--runs must be an integer >= 1');
  return a;
}

async function seed(client) {
  await client.query('BEGIN');
  // Idempotent: a previous run's fixture rows are removed first.
  await client.query(`DELETE FROM agent_messages WHERE id LIKE 'bench-msg-%'`);
  await client.query(`DELETE FROM tenant_providers WHERE id LIKE 'bench-tp-%'`);
  await client.query(
    `INSERT INTO tenant_providers (id, tenant_id, provider, auth_type, label, priority, is_active)
     SELECT 'bench-tp-' || g, $1, (ARRAY['anthropic','openai','gemini'])[g], 'api_key',
            'bench-' || g, g, true
       FROM generate_series(1, $2) AS g`,
    [TENANT_ID, FIXTURE_PROVIDERS],
  );
  await client.query(
    `INSERT INTO agent_messages
       (id, tenant_id, agent_id, agent_name, timestamp, status, provider, auth_type,
        tenant_provider_id, model, input_tokens, output_tokens, cost_usd)
     SELECT 'bench-msg-' || g,
            $1,
            $2,
            $3,
            NOW() - (random() * INTERVAL '30 days'),
            'ok',
            (ARRAY['anthropic','openai','gemini'])[1 + (g % $4)],
            'api_key',
            'bench-tp-' || (1 + (g % $4)),
            'bench-model',
            100 + (g % 900),
            50 + (g % 450),
            ((g % 100) / 100.0)
       FROM generate_series(1, $5) AS g`,
    [TENANT_ID, AGENT_ID, AGENT_NAME, FIXTURE_PROVIDERS, FIXTURE_MESSAGES],
  );
  await client.query('COMMIT');
}

async function assertFixture(client) {
  const providers = await client.query(
    `SELECT count(*)::int AS n FROM tenant_providers WHERE id LIKE 'bench-tp-%'`,
  );
  const messages = await client.query(
    `SELECT count(*)::int AS n FROM agent_messages WHERE id LIKE 'bench-msg-%'`,
  );
  const got = { providers: providers.rows[0].n, messages: messages.rows[0].n };
  if (got.providers !== FIXTURE_PROVIDERS || got.messages !== FIXTURE_MESSAGES) {
    throw new Error(
      `Fixture mismatch: expected ${FIXTURE_PROVIDERS} providers / ${FIXTURE_MESSAGES} messages, got ${got.providers} / ${got.messages}`,
    );
  }
  return got;
}

async function login(base, email, password) {
  const res = await fetch(`${base}/api/auth/sign-in/email`, {
    method: 'POST',
    // Better Auth rejects a sign-in with no Origin header (403 MISSING_OR_NULL_ORIGIN).
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`Login failed: ${res.status} ${await res.text()}`);
  const setCookie = res.headers.getSetCookie?.() ?? [];
  const cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  if (!cookie) throw new Error('Login returned no session cookie');
  return cookie;
}

async function timeGet(base, path, cookie) {
  const start = performance.now();
  const res = await fetch(`${base}${path}`, { headers: { cookie } });
  const ms = performance.now() - start;
  // Drain the body so the timing covers the full response.
  await res.arrayBuffer();
  if (!res.ok) throw new Error(`${path} → ${res.status} ${await res.text().catch(() => '')}`);
  return ms;
}

function p50(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const client = new Client({ connectionString: args.url });
  await client.connect();
  try {
    await seed(client);
    const fixture = await assertFixture(client);
    const cookie = await login(args.base, args.email, args.password);

    const results = [];
    for (const path of ENDPOINTS) {
      const coldMs = await timeGet(args.base, path, cookie);
      const warm = [];
      for (let i = 0; i < args.runs; i++) warm.push(await timeGet(args.base, path, cookie));
      results.push({ endpoint: path, coldMs: Math.round(coldMs), warmMs: Math.round(p50(warm)) });
    }

    const output = {
      ranAt: new Date().toISOString(),
      base: args.base,
      runs: args.runs,
      fixture,
      results,
    };
    console.log(JSON.stringify(output, null, 2));
    if (args.json) {
      mkdirSync(dirname(args.json), { recursive: true });
      writeFileSync(args.json, `${JSON.stringify(output, null, 2)}\n`);
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
