import { Logger } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { IsNull, LessThan, Like, Not } from 'typeorm';
import {
  MAX_CATALOGS_PER_RUN,
  REFRESH_LOCK_KEY,
  SCHEDULED_REFRESH_MAX_AGE_MS,
  ScheduledModelRefreshService,
} from './scheduled-model-refresh.service';
import { TenantProvider } from '../entities/tenant-provider.entity';
import { REENCRYPTION_ADVISORY_LOCK_KEY } from '../database/secret-reencryption.service';

const NOW = Date.parse('2026-10-23T12:00:00.000Z');

function makeProvider(id: string, overrides: Partial<TenantProvider> = {}): TenantProvider {
  return {
    id,
    tenant_id: `tenant-${id}`,
    provider: 'openai',
    auth_type: 'subscription',
    is_active: true,
    models_fetched_at: null,
    ...overrides,
  } as TenantProvider;
}

describe('ScheduledModelRefreshService', () => {
  const query = jest.fn();
  const connect = jest.fn();
  const release = jest.fn();
  const createQueryRunner = jest.fn(() => ({ query, connect, release }));
  const providerRepo = { find: jest.fn() };
  const discovery = { discoverModels: jest.fn() };
  const config = { get: jest.fn() };
  let service: ScheduledModelRefreshService;
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    connect.mockResolvedValue(undefined);
    release.mockResolvedValue(undefined);
    query.mockImplementation(async (sql: string) =>
      sql.includes('pg_try_advisory_lock') ? [{ acquired: true }] : [],
    );
    providerRepo.find.mockResolvedValue([]);
    discovery.discoverModels.mockResolvedValue([]);
    config.get.mockReturnValue(10);
    service = new ScheduledModelRefreshService(
      providerRepo as never,
      discovery as never,
      { createQueryRunner } as never,
      config as never,
    );
  });

  afterEach(() => {
    log.mockRestore();
    warn.mockRestore();
    error.mockRestore();
  });

  it('re-discovers active catalogs from any provider that are stale or were never fetched', async () => {
    const stale = makeProvider('stale', {
      provider: 'anthropic',
      models_fetched_at: '2026-10-22T00:00:00.000Z',
    });
    const never = makeProvider('never', { auth_type: 'api_key' });
    providerRepo.find.mockResolvedValue([stale, never]);

    await expect(service.refreshStaleCatalogs(NOW)).resolves.toBe(2);

    const cutoff = new Date(NOW - SCHEDULED_REFRESH_MAX_AGE_MS).toISOString();
    expect(providerRepo.find).toHaveBeenCalledWith({
      where: [
        { is_active: true, models_fetched_at: LessThan(cutoff), provider: Not(Like('custom:%')) },
        { is_active: true, models_fetched_at: IsNull(), provider: Not(Like('custom:%')) },
      ],
      order: { models_fetched_at: { direction: 'ASC', nulls: 'FIRST' }, id: 'ASC' },
      take: MAX_CATALOGS_PER_RUN,
    });
    const clauses = providerRepo.find.mock.calls[0][0].where as Array<Record<string, unknown>>;
    expect(clauses.length).toBeGreaterThan(0);
    // Every provider except custom ones is due; no provider allow-list remains.
    expect(clauses.every((clause) => 'provider' in clause)).toBe(true);
    expect(discovery.discoverModels).toHaveBeenCalledWith(stale);
    expect(discovery.discoverModels).toHaveBeenCalledWith(never);
    expect(log).toHaveBeenCalledWith('Scheduled model refresh attempted 2 provider catalog(s)');
    expect(query).toHaveBeenCalledWith('SELECT pg_advisory_unlock($1::bigint)', [REFRESH_LOCK_KEY]);
    expect(release).toHaveBeenCalled();
  });

  it('caps a run at MAX_CATALOGS_PER_RUN catalogs, never-fetched rows first', async () => {
    const overflow = Array.from({ length: MAX_CATALOGS_PER_RUN + 25 }, (_, i) =>
      makeProvider(`p${i}`, {
        models_fetched_at: i % 2 === 0 ? null : '2026-10-22T00:00:00.000Z',
      }),
    );
    providerRepo.find.mockResolvedValue(overflow);

    await expect(service.refreshStaleCatalogs(NOW)).resolves.toBe(MAX_CATALOGS_PER_RUN);

    const options = providerRepo.find.mock.calls[0][0];
    expect(options.take).toBe(MAX_CATALOGS_PER_RUN);
    // Postgres sorts NULLs last on a plain ASC, so never-fetched rows need an
    // explicit NULLS FIRST or they would starve behind every dated row.
    expect(options.order).toEqual({
      models_fetched_at: { direction: 'ASC', nulls: 'FIRST' },
      id: 'ASC',
    });
    expect(discovery.discoverModels).toHaveBeenCalledTimes(MAX_CATALOGS_PER_RUN);
    expect(log).toHaveBeenCalledWith(
      `Scheduled model refresh attempted ${MAX_CATALOGS_PER_RUN} provider catalog(s)`,
    );
  });

  it('never returns a custom-provider row, so its catalog is not decrypted daily', async () => {
    const custom = makeProvider('custom', {
      provider: 'custom:2f0d1c7a-6b4e-4c1a-9f2a-1d3b5c7e9a11',
      auth_type: 'api_key',
    });
    providerRepo.find.mockResolvedValue([custom]);

    await expect(service.refreshStaleCatalogs(NOW)).resolves.toBe(0);

    expect(discovery.discoverModels).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('holds its own advisory lock, distinct from the boot-time re-encryption lock', async () => {
    expect(REFRESH_LOCK_KEY).not.toBe(REENCRYPTION_ADVISORY_LOCK_KEY);

    await service.refreshStaleCatalogs(NOW);

    expect(query).toHaveBeenCalledWith('SELECT pg_try_advisory_lock($1::bigint) AS acquired', [
      REFRESH_LOCK_KEY,
    ]);
  });

  it('runs once daily after the models.dev sync instead of every hour', () => {
    const cron = Reflect.getMetadata(
      'SCHEDULE_CRON_OPTIONS',
      ScheduledModelRefreshService.prototype.refreshStaleCatalogs,
    ) as { cronTime: string | Date };

    expect(cron.cronTime).toBe(CronExpression.EVERY_DAY_AT_5AM);
  });

  it('runs on the default clock when invoked by the scheduler', async () => {
    await expect(service.refreshStaleCatalogs()).resolves.toBe(0);

    expect(providerRepo.find).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
  });

  it('bounds how many catalogs refresh at once', async () => {
    const providers = Array.from({ length: 6 }, (_, i) => makeProvider(`p${i}`));
    providerRepo.find.mockResolvedValue(providers);
    let inFlight = 0;
    let peak = 0;
    discovery.discoverModels.mockImplementation(async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight--;
      return [];
    });

    await expect(service.refreshStaleCatalogs(NOW)).resolves.toBe(6);

    expect(discovery.discoverModels).toHaveBeenCalledTimes(6);
    expect(peak).toBe(4);
  });

  it('retries a known-broken catalog on the next daily run', async () => {
    const broken = makeProvider('broken');
    providerRepo.find.mockResolvedValue([broken]);
    discovery.discoverModels.mockRejectedValue(new Error('401 token expired'));

    await expect(service.refreshStaleCatalogs(NOW)).resolves.toBe(1);
    expect(warn).toHaveBeenCalledWith(
      'Scheduled model refresh failed for openai (tenant tenant-broken): 401 token expired',
    );

    // A row that keeps failing leaves models_fetched_at untouched, so the next
    // run picks it up again — a fixed key must be able to recover.
    await expect(service.refreshStaleCatalogs(NOW + 24 * 60 * 60 * 1000)).resolves.toBe(1);
    expect(discovery.discoverModels).toHaveBeenCalledTimes(2);
  });

  it('logs non-Error discovery failures', async () => {
    providerRepo.find.mockResolvedValue([makeProvider('odd')]);
    discovery.discoverModels.mockRejectedValue('boom');

    await service.refreshStaleCatalogs(NOW);

    expect(warn).toHaveBeenCalledWith(
      'Scheduled model refresh failed for openai (tenant tenant-odd): boom',
    );
  });

  it('skips the run when the DB pool cannot hold the lock plus a discovery write', async () => {
    config.get.mockReturnValue(1);
    const singleConnection = new ScheduledModelRefreshService(
      providerRepo as never,
      discovery as never,
      { createQueryRunner } as never,
      config as never,
    );

    await expect(singleConnection.refreshStaleCatalogs(NOW)).resolves.toBe(0);

    expect(config.get).toHaveBeenCalledWith('app.dbPoolMax');
    expect(createQueryRunner).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      'Scheduled model refresh skipped: DB_POOL_MAX must be at least 2',
    );
  });

  it('assumes the default pool size when none is configured', async () => {
    config.get.mockReturnValue(undefined);
    const defaults = new ScheduledModelRefreshService(
      providerRepo as never,
      discovery as never,
      { createQueryRunner } as never,
      config as never,
    );

    await expect(defaults.refreshStaleCatalogs(NOW)).resolves.toBe(0);

    expect(createQueryRunner).toHaveBeenCalled();
  });

  it('skips the run when another replica holds the lock', async () => {
    query.mockResolvedValue([{ acquired: false }]);

    await expect(service.refreshStaleCatalogs(NOW)).resolves.toBe(0);

    expect(providerRepo.find).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalledWith(expect.stringContaining('pg_advisory_unlock'), [
      REFRESH_LOCK_KEY,
    ]);
    expect(release).toHaveBeenCalled();
  });

  it('reports a failed run and still releases the lock', async () => {
    providerRepo.find.mockRejectedValue(new Error('connection reset'));
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('pg_try_advisory_lock')) return [{ acquired: true }];
      throw new Error('unlock failed');
    });
    release.mockRejectedValue(new Error('release failed'));

    await expect(service.refreshStaleCatalogs(NOW)).resolves.toBe(0);

    expect(error).toHaveBeenCalledWith('Scheduled model refresh failed: connection reset');
    expect(query).toHaveBeenCalledWith('SELECT pg_advisory_unlock($1::bigint)', [REFRESH_LOCK_KEY]);
  });

  it('reports non-Error run failures', async () => {
    connect.mockRejectedValue('pool exhausted');

    await expect(service.refreshStaleCatalogs(NOW)).resolves.toBe(0);

    expect(error).toHaveBeenCalledWith('Scheduled model refresh failed: pool exhausted');
  });
});
