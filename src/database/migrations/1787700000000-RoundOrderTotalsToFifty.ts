import { MigrationInterface, QueryRunner } from 'typeorm';

export class RoundOrderTotalsToFifty1787700000000 implements MigrationInterface {
  name = 'RoundOrderTotalsToFifty1787700000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "orders"
      ADD COLUMN "roundingAdjustment" numeric(10,2) NOT NULL DEFAULT 0
    `);

    await queryRunner.query(`
      WITH base AS (
        SELECT
          id,
          CEIL(GREATEST("totalCost", 0) / 50) * 50 AS rounded_total,
          "paymentMethod"
        FROM orders
      ), money AS (
        SELECT
          id,
          rounded_total,
          CASE
            WHEN "paymentMethod" = 'cashless' THEN ROUND(rounded_total * 0.10, 2)
            ELSE 0
          END AS fee
        FROM base
      )
      UPDATE orders o
      SET
        "totalCost" = m.rounded_total,
        "cashlessFee" = m.fee,
        "roundingAdjustment" =
          CEIL((m.rounded_total + m.fee) / 50) * 50
            - m.rounded_total
            - m.fee
      FROM money m
      WHERE o.id = m.id
    `);

    await queryRunner.query(`
      UPDATE customer_ledger l
      SET amount = -(
        o."totalCost"
        + COALESCE(o."cashlessFee", 0)
        + COALESCE(o."roundingAdjustment", 0)
      )
      FROM orders o
      WHERE l."orderId" = o.id
        AND l.type = 'charge'
    `);

    await queryRunner.query(`
      WITH confirmed AS (
        SELECT
          l.id,
          l.amount,
          l."overpaymentAction",
          GREATEST(
            o."totalCost"
              + COALESCE(o."cashlessFee", 0)
              + COALESCE(o."roundingAdjustment", 0)
              - COALESCE(
                  SUM(l.amount) OVER (
                    PARTITION BY l."orderId"
                    ORDER BY COALESCE(l."confirmedAt", l."createdAt"), l."createdAt", l.id
                    ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
                  ),
                  0
                ),
            0
          ) AS remaining
        FROM customer_ledger l
        JOIN orders o ON o.id = l."orderId"
        WHERE l.type = 'payment'
          AND l.status = 'confirmed'
      ), allocations AS (
        SELECT
          id,
          LEAST(amount, remaining) AS applied_to_order,
          amount - LEAST(amount, remaining) AS excess,
          "overpaymentAction"
        FROM confirmed
      )
      UPDATE customer_ledger l
      SET
        "appliedToOrder" = a.applied_to_order,
        "appliedToBalance" = CASE
          WHEN a."overpaymentAction" = 'tip' THEN 0
          ELSE a.excess
        END,
        "tipAmount" = CASE
          WHEN a."overpaymentAction" = 'tip' THEN a.excess
          ELSE 0
        END
      FROM allocations a
      WHERE l.id = a.id
    `);

    await queryRunner.query(`
      WITH confirmed_totals AS (
        SELECT "orderId", SUM("appliedToOrder") AS paid
        FROM customer_ledger
        WHERE type = 'payment' AND status = 'confirmed'
        GROUP BY "orderId"
      ), pending AS (
        SELECT
          l.id,
          l.amount,
          l."overpaymentAction",
          GREATEST(
            o."totalCost"
              + COALESCE(o."cashlessFee", 0)
              + COALESCE(o."roundingAdjustment", 0)
              - COALESCE(c.paid, 0),
            0
          ) AS remaining
        FROM customer_ledger l
        JOIN orders o ON o.id = l."orderId"
        LEFT JOIN confirmed_totals c ON c."orderId" = l."orderId"
        WHERE l.type = 'payment' AND l.status = 'pending'
      ), allocations AS (
        SELECT
          id,
          LEAST(amount, remaining) AS applied_to_order,
          amount - LEAST(amount, remaining) AS excess,
          "overpaymentAction"
        FROM pending
      )
      UPDATE customer_ledger l
      SET
        "appliedToOrder" = a.applied_to_order,
        "appliedToBalance" = CASE
          WHEN a."overpaymentAction" = 'tip' THEN 0
          ELSE a.excess
        END,
        "tipAmount" = CASE
          WHEN a."overpaymentAction" = 'tip' THEN a.excess
          ELSE 0
        END
      FROM allocations a
      WHERE l.id = a.id
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE customer_ledger l
      SET amount = -(o."totalCost" + COALESCE(o."cashlessFee", 0))
      FROM orders o
      WHERE l."orderId" = o.id
        AND l.type = 'charge'
    `);
    await queryRunner.query(`
      ALTER TABLE "orders" DROP COLUMN "roundingAdjustment"
    `);
  }
}
