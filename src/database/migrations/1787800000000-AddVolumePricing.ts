import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddVolumePricing1787800000000 implements MigrationInterface {
  name = 'AddVolumePricing1787800000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "tariffs"
      ADD COLUMN "ratePerM3" numeric(10,2) NOT NULL DEFAULT 6500
    `);

    await queryRunner.query(`
      ALTER TABLE "order_positions"
      ALTER COLUMN "weightKg" SET DEFAULT 0,
      ADD COLUMN "volumeM3" numeric(10,3),
      ADD COLUMN "volumeRateSnapshot" numeric(10,2),
      ADD COLUMN "freightCostOverride" numeric(12,2),
      ADD COLUMN "freightCost" numeric(12,2) NOT NULL DEFAULT 0
    `);

    await queryRunner.query(`
      UPDATE "order_positions" p
      SET
        "volumeRateSnapshot" = CASE
          WHEN p."volumeM3" IS NULL THEN NULL
          ELSE COALESCE(t."ratePerM3", 6500)
        END,
        "freightCost" = ROUND(
          COALESCE(p."freightCostOverride", p."weightKg" * p."rateSnapshot"),
          2
        )
      FROM "tariffs" t
      WHERE t.id = p."tariffId"
    `);

    await queryRunner.query(`
      UPDATE "order_positions" p
      SET "freightCost" = ROUND(
        COALESCE(p."freightCostOverride", p."weightKg" * p."rateSnapshot"),
        2
      )
      WHERE p."tariffId" IS NULL
    `);

    await queryRunner.query(`
      ALTER TABLE "handout_lines"
      ADD COLUMN "volumeM3" numeric(10,3) NOT NULL DEFAULT 0
    `);

    await queryRunner.query(`
      UPDATE "handouts"
      SET summary = summary || jsonb_build_object('totalVolumeM3', 0)
      WHERE summary IS NOT NULL
        AND NOT (summary ? 'totalVolumeM3')
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "handouts"
      SET summary = summary - 'totalVolumeM3'
      WHERE summary IS NOT NULL
    `);
    await queryRunner.query(`
      ALTER TABLE "handout_lines" DROP COLUMN "volumeM3"
    `);
    await queryRunner.query(`
      ALTER TABLE "order_positions"
      DROP COLUMN "freightCost",
      DROP COLUMN "freightCostOverride",
      DROP COLUMN "volumeRateSnapshot",
      DROP COLUMN "volumeM3",
      ALTER COLUMN "weightKg" DROP DEFAULT
    `);
    await queryRunner.query(`
      ALTER TABLE "tariffs" DROP COLUMN "ratePerM3"
    `);
  }
}
