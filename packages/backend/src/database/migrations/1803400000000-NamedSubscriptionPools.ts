import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Pools become named, ordered member lists that a route opts into, instead of
 * one provider-wide on/off policy. A provider may now hold many pools.
 *
 * `off` rows described the absence of a pool and are deleted. Rows kept from
 * the old shape get the name `Default` and an empty member list, which the
 * Pool page shows so the owner can add members.
 */
export class NamedSubscriptionPools1803400000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "subscription_pools" ADD COLUMN IF NOT EXISTS "name" varchar(80) NOT NULL DEFAULT 'Default'`,
    );
    await queryRunner.query(
      `ALTER TABLE "subscription_pools" ADD COLUMN IF NOT EXISTS "members" jsonb NOT NULL DEFAULT '[]'::jsonb`,
    );
    await queryRunner.query(
      `ALTER TABLE "subscription_pools" DROP CONSTRAINT IF EXISTS "subscription_pools_tenant_provider"`,
    );
    await queryRunner.query(
      `ALTER TABLE "subscription_pools" DROP CONSTRAINT IF EXISTS "subscription_pools_mode"`,
    );
    await queryRunner.query(`DELETE FROM "subscription_pools" WHERE "mode" = 'off'`);
    await queryRunner.query(
      `ALTER TABLE "subscription_pools" ALTER COLUMN "mode" SET DEFAULT 'failover'`,
    );
    await queryRunner.query(
      `ALTER TABLE "subscription_pools" ADD CONSTRAINT "subscription_pools_mode" CHECK ("mode" IN ('failover', 'cycle'))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "subscription_pools_tenant_provider_name" ON "subscription_pools" ("tenant_id", "provider", lower("name"))`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "subscription_pools_tenant_provider_name"`);
    // The old shape allowed one row per provider: keep the lowest id.
    await queryRunner.query(`DELETE FROM "subscription_pools" a USING "subscription_pools" b
      WHERE a.tenant_id = b.tenant_id AND a.provider = b.provider AND a.id > b.id`);
    await queryRunner.query(
      `ALTER TABLE "subscription_pools" DROP CONSTRAINT IF EXISTS "subscription_pools_mode"`,
    );
    await queryRunner.query(
      `ALTER TABLE "subscription_pools" ADD CONSTRAINT "subscription_pools_mode" CHECK ("mode" IN ('off', 'failover', 'cycle'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "subscription_pools" ALTER COLUMN "mode" SET DEFAULT 'off'`,
    );
    await queryRunner.query(
      `ALTER TABLE "subscription_pools" ADD CONSTRAINT "subscription_pools_tenant_provider" UNIQUE ("tenant_id", "provider")`,
    );
    await queryRunner.query(`ALTER TABLE "subscription_pools" DROP COLUMN IF EXISTS "members"`);
    await queryRunner.query(`ALTER TABLE "subscription_pools" DROP COLUMN IF EXISTS "name"`);
  }
}
