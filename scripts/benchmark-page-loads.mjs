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
 * endpoint once cold and N times warm, reporting the median of the warm hits.
 *
 * ## DESTRUCTIVE — opt in explicitly
 *
 * This script issues a `DELETE` and ~5,000 `INSERT`s into whatever
 * `DATABASE_URL` points at. It refuses to run unless you pass `--allow-write`
 * or set `BENCH_TARGET_IS_COPY=1` (the same guard `scripts/db-footprint-bench.mjs`
 * uses). Point it at a disposable database.
 *
 * ## Sampling protocol
 *
 * 1. Cold pass: ONE hit per endpoint, in the order listed above, before any warm
 *    hit anywhere. Exactly one cold sample per endpoint by design — a second
 *    "cold" hit is not cold. The JSON records `coldSamples: [n]` so the
 *    single-sample nature is explicit.
 * 2. Warm pass: `--runs` (default 5) further hits per endpoint. All samples are
 *    emitted (`warmSamples`) alongside min / median / max, because run-to-run
 *    spread on these endpoints is large (plan-usage probes run server-side).
 *
 * "Cold" means "first hit after the backend process started". Pass
 * `--restart-cmd "<shell command>"` and the script runs that command before the cold pass. The command must stop the old
 * process, launch the replacement in the background and exit successfully. The script then polls `/api/v1/health` until the fresh process
 * answers — that is a real cold, and `backendBootMs` records how long it took.
 * Without `--restart-cmd` the script does NOT restart anything and records
 * `"coldMechanism": "first-hit-on-running-server"`, so such a baseline is
 * self-describing and not comparable with a restarted one.
 *
 * The server-side response cache (StaleAnalyticsCacheInterceptor, 30s fresh) is
 * what makes later hits warm; plan-usage has no server cache today, so each of
 * its hits is a real query. Warm numbers are therefore only comparable across
 * runs that used the same protocol.
 *
 * ## Auth — deviation from the Task 1 brief
 *
 * The brief said this script takes `DATABASE_URL` and `API_KEY`. It takes
 * `BENCH_PASSWORD` and does a Better Auth cookie login instead, because the
 * env `API_KEY` (the operator fallback credential, which attaches no tenant)
 * answers **401 "This endpoint requires a tenant-scoped credential (session
 * cookie or API key)"** on all three endpoints, so the brief's invocation cannot
 * measure them at all. A tenant-scoped `api_keys` row would work, but the
 * seeded dev login is what this environment has, so cookie auth it is.
 *
 * No provider API is contacted by this script (plan-usage probes run
 * server-side and may fail — only latency is measured, not correctness). A
 * non-2xx response does not abort the run: its status is recorded and the
 * endpoint is marked `ok: false`.
 *
 * Usage:
 *   DATABASE_URL=postgresql://... API_BASE=http://127.0.0.1:38240 \
 *   BENCH_EMAIL=admin@manifest.build BENCH_PASSWORD=<seeded dev password> \
 *   node scripts/benchmark-page-loads.mjs --allow-write \
 *     [--runs 5] [--json out.json] [--restart-cmd "<shell command>"] \
 *     [--url <postgres url>] [--base <backend origin>]
 *
 * `pg` resolves from packages/backend, so run `npm ci` first.
 */
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const require = createRequire(new URL('../packages/backend/package.json', import.meta.url));
const { Client } = require('pg');

const TENANT_ID = 'seed-tenant-001';
const AGENT_ID = 'seed-agent-001';
const AGENT_NAME = 'demo-agent';
const FIXTURE_PROVIDERS = 3;
const FIXTURE_MESSAGES = 5000;
const RESTART_TIMEOUT_MS = 240_000;

const ENDPOINTS = [
  '/api/v1/providers/plan-usage',
  '/api/v1/billing/status',
  '/api/v1/providers/usage',
];

function parseArgs(argv) {
  const a = {
    runs: 5,
    json: null,
    restartCmd: null,
    allowWrite: process.env.BENCH_TARGET_IS_COPY === '1',
    url: process.env.DATABASE_URL,
    base: process.env.API_BASE ?? 'http://127.0.0.1:38240',
    email: process.env.BENCH_EMAIL ?? 'admin@manifest.build',
    // No default: the seeded dev password is environment-specific, so it is
    // supplied explicitly rather than baked into a committed script.
    password: process.env.BENCH_PASSWORD,
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--allow-write') a.allowWrite = true;
    else if (flag === '--runs') a.runs = Number(requireValue(argv, ++i, '--runs'));
    else if (flag === '--json') a.json = requireValue(argv, ++i, '--json');
    else if (flag === '--restart-cmd') a.restartCmd = requireValue(argv, ++i, '--restart-cmd');
    else if (flag === '--url') a.url = requireValue(argv, ++i, '--url');
    else if (flag === '--base') a.base = requireValue(argv, ++i, '--base');
    else throw new Error(`Unknown argument: ${flag}`);
  }
  if (!a.allowWrite) {
    throw new Error(
      'Refusing to run: this script DELETEs and INSERTs fixture rows. Pass --allow-write or set BENCH_TARGET_IS_COPY=1 to confirm the target database is a disposable copy.',
    );
  }
  if (!a.url) throw new Error('DATABASE_URL (or --url) is required');
  if (!a.password) throw new Error('BENCH_PASSWORD is required (seeded dev login password)');
  if (!Number.isInteger(a.runs) || a.runs < 1) throw new Error('--runs must be an integer >= 1');
  return a;
}

/** A flag with no value would otherwise silently fall through to `undefined`. */
function requireValue(argv, index, flag) {
  const value = argv[index];
  if (!value?.trim() || value.startsWith('--')) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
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
            -- Deterministic spread over the last 30 days: g % 30 days back plus a
            -- fixed intra-day offset of (g % 1440) minutes. No random(), so two
            -- runs seed the same shape and are comparable.
            NOW() - ((g % 30) * INTERVAL '1 day') - ((g % 1440) * INTERVAL '1 minute'),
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

/**
 * Times one GET, covering the FULL response: the clock stops only after the
 * body has been drained. Never throws on a non-2xx — probes may fail and the
 * run should keep going, so the status is returned instead.
 */
async function timeGet(base, path, cookie) {
  const start = performance.now();
  const res = await fetch(`${base}${path}`, { headers: { cookie } });
  const body = await res.arrayBuffer();
  const ms = performance.now() - start;
  const sample = { ms, status: res.status, ok: res.ok };
  if (path === ENDPOINTS[0]) {
    // Record quota outcomes, not credentials, labels or raw provider errors.
    sample.probeOutcomes = res.ok
      ? JSON.parse(Buffer.from(body).toString()).connections.map((row) => row.quota?.status ?? 'unknown')
      : null;
  }
  return sample;
}

/** True median: the mean of the two middle elements for even N. */
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function round(ms) {
  return Math.round(ms);
}

// Wait for the restart command before polling: the old listener can answer
// health while a detached restart is still shutting it down.
async function restartBackend(base, cmd) {
  const start = performance.now();
  const restart = spawnSync(cmd, { shell: true, stdio: 'ignore', timeout: RESTART_TIMEOUT_MS });
  if (restart.error || restart.status !== 0) throw new Error('Backend restart command failed');
  const deadline = start + RESTART_TIMEOUT_MS;
  let lastErr = 'no response';
  while (performance.now() < deadline) {
    try {
      const res = await fetch(`${base}/api/v1/health`, { signal: AbortSignal.timeout(3000) });
      if (res.ok) {
        await res.arrayBuffer();
        return Math.round(performance.now() - start);
      }
      lastErr = `health → ${res.status}`;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Backend did not come up within ${RESTART_TIMEOUT_MS}ms (${lastErr})`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const client = new Client({ connectionString: args.url });
  await client.connect();
  try {
    await seed(client);
    const fixture = await assertFixture(client);

    const coldMechanism = args.restartCmd ? 'restart-cmd' : 'first-hit-on-running-server';
    const backendBootMs = args.restartCmd
      ? await restartBackend(args.base, args.restartCmd)
      : null;

    const cookie = await login(args.base, args.email, args.password);

    // Cold pass FIRST, one hit per endpoint, so no endpoint's "cold" is really
    // the Nth request of the run.
    const cold = new Map();
    for (const path of ENDPOINTS) cold.set(path, await timeGet(args.base, path, cookie));

    // Warm pass.
    const warm = new Map(ENDPOINTS.map((p) => [p, []]));
    for (const path of ENDPOINTS) {
      for (let i = 0; i < args.runs; i++) {
        warm.get(path).push(await timeGet(args.base, path, cookie));
      }
    }

    const results = ENDPOINTS.map((path) => {
      const c = cold.get(path);
      const w = warm.get(path);
      const warmMs = w.map((s) => s.ms);
      return {
        endpoint: path,
        // The two fields later tasks compare on.
        coldMs: round(c.ms),
        warmMs: round(median(warmMs)),
        ok: c.ok && w.every((s) => s.ok),
        coldSamples: [round(c.ms)],
        warmSamples: warmMs.map(round),
        warmStats: {
          min: round(Math.min(...warmMs)),
          median: round(median(warmMs)),
          max: round(Math.max(...warmMs)),
        },
        statuses: [c.status, ...w.map((s) => s.status)],
        ...(path === ENDPOINTS[0] && { probeOutcomes: [c, ...w].map((s) => s.probeOutcomes) }),
      };
    });

    const output = {
      ranAt: new Date().toISOString(),
      base: args.base,
      runs: args.runs,
      fixture,
      conditions: {
        coldMechanism,
        restartCmdProvided: Boolean(args.restartCmd),
        backendBootMs,
        coldSamplesPerEndpoint: 1,
        auth: 'better-auth-session-cookie',
        note: 'coldMs is a single sample (a second cold hit is not cold); warmMs is the median of warmSamples.',
      },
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
