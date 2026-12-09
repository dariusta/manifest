import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSubscriptionPools1803300000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "subscription_pools" (
      "id" varchar PRIMARY KEY,
      "tenant_id" varchar NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
      "provider" varchar NOT NULL,
      "mode" varchar NOT NULL DEFAULT 'off',
      "updated_at" timestamp NOT NULL DEFAULT NOW(),
      CONSTRAINT "subscription_pools_tenant_provider" UNIQUE ("tenant_id", "provider"),
      CONSTRAINT "subscription_pools_mode" CHECK ("mode" IN ('off', 'failover', 'cycle'))
    )`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS "subscription_pools"');
  }
}
