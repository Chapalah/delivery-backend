import { MigrationInterface, QueryRunner } from 'typeorm';

export class OrderPaymentsAndHandoutExpenses1787600000000 implements MigrationInterface {
  name = 'OrderPaymentsAndHandoutExpenses1787600000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "order_notes"
      ADD COLUMN "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
    `);
    await queryRunner.query(`
      ALTER TABLE "customer_ledger"
      ADD COLUMN "status" varchar,
      ADD COLUMN "appliedToOrder" numeric(10,2) NOT NULL DEFAULT 0,
      ADD COLUMN "appliedToBalance" numeric(10,2) NOT NULL DEFAULT 0,
      ADD COLUMN "tipAmount" numeric(10,2) NOT NULL DEFAULT 0,
      ADD COLUMN "overpaymentAction" varchar,
      ADD COLUMN "cancelledAt" TIMESTAMPTZ,
      ADD COLUMN "cancelledById" uuid,
      ADD COLUMN "cancelReason" text,
      ADD COLUMN "replacesPaymentId" uuid,
      ADD COLUMN "replacedByPaymentId" uuid,
      ADD COLUMN "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
    `);
    await queryRunner.query(`
      WITH payments AS (
        SELECT
          l.id,
          l.amount,
          GREATEST(
            (o."totalCost" + COALESCE(o."cashlessFee", 0))
              - COALESCE(
                  SUM(l.amount) OVER (
                    PARTITION BY l."orderId"
                    ORDER BY l."createdAt", l.id
                    ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
                  ),
                  0
                ),
            0
          ) AS remaining
        FROM customer_ledger l
        JOIN orders o ON o.id = l."orderId"
        WHERE l.type = 'payment'
      )
      UPDATE customer_ledger l
      SET
        status = CASE
          WHEN l."confirmedAt" IS NULL THEN 'pending'
          ELSE 'confirmed'
        END,
        "appliedToOrder" = LEAST(p.amount, p.remaining),
        "appliedToBalance" = p.amount - LEAST(p.amount, p.remaining),
        "tipAmount" = 0,
        "overpaymentAction" = 'balance'
      FROM payments p
      WHERE l.id = p.id
    `);
    await queryRunner.query(`
      ALTER TABLE "customer_ledger"
      ADD CONSTRAINT "FK_customer_ledger_cancelled_by"
      FOREIGN KEY ("cancelledById") REFERENCES "users"("id")
      ON DELETE SET NULL
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_customer_ledger_status" ON "customer_ledger" ("status")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_customer_ledger_replaces" ON "customer_ledger" ("replacesPaymentId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_customer_ledger_replaced_by" ON "customer_ledger" ("replacedByPaymentId")`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_customer_ledger_payment_queue"`,
    );
    await queryRunner.query(`
      CREATE INDEX "IDX_customer_ledger_payment_queue"
      ON "customer_ledger" ("type", "method", "status", "createdAt")
    `);

    await queryRunner.query(`
      CREATE TABLE "handout_expenses" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "handoutId" uuid NOT NULL,
        "category" varchar NOT NULL,
        "amount" numeric(10,2) NOT NULL,
        "comment" text,
        "createdById" uuid,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "deletedAt" TIMESTAMPTZ,
        "deletedById" uuid,
        CONSTRAINT "PK_handout_expenses" PRIMARY KEY ("id"),
        CONSTRAINT "FK_handout_expenses_handout"
          FOREIGN KEY ("handoutId") REFERENCES "handouts"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_handout_expenses_created_by"
          FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_handout_expenses_deleted_by"
          FOREIGN KEY ("deletedById") REFERENCES "users"("id") ON DELETE SET NULL
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_handout_expenses_handout" ON "handout_expenses" ("handoutId")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "handout_expenses"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_customer_ledger_payment_queue"`,
    );
    await queryRunner.query(`
      CREATE INDEX "IDX_customer_ledger_payment_queue"
      ON "customer_ledger" ("type", "method", "confirmedAt", "createdAt")
    `);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_customer_ledger_replaced_by"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_customer_ledger_replaces"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_customer_ledger_status"`,
    );
    await queryRunner.query(`
      ALTER TABLE "customer_ledger"
      DROP CONSTRAINT "FK_customer_ledger_cancelled_by",
      DROP COLUMN "updatedAt",
      DROP COLUMN "replacedByPaymentId",
      DROP COLUMN "replacesPaymentId",
      DROP COLUMN "cancelReason",
      DROP COLUMN "cancelledById",
      DROP COLUMN "cancelledAt",
      DROP COLUMN "overpaymentAction",
      DROP COLUMN "tipAmount",
      DROP COLUMN "appliedToBalance",
      DROP COLUMN "appliedToOrder",
      DROP COLUMN "status"
    `);
    await queryRunner.query(
      `ALTER TABLE "order_notes" DROP COLUMN "updatedAt"`,
    );
  }
}
