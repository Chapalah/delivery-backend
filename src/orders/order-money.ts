import { PaymentMethod } from './order.entity';

export const ORDER_TOTAL_ROUNDING_STEP = 50;
export const CASHLESS_RATE = 0.1;

export const roundMoney = (value: number): number =>
  Math.round(value * 100) / 100;

export const roundOrderTotal = (value: number): number => {
  const normalized = roundMoney(value);
  if (normalized <= 0) return 0;
  return roundMoney(
    Math.ceil(normalized / ORDER_TOTAL_ROUNDING_STEP) *
      ORDER_TOTAL_ROUNDING_STEP,
  );
};

export interface OrderMoney {
  totalCost: number;
  cashlessFee: number;
  roundingAdjustment: number;
  amountDue: number;
}

/**
 * The services total and the final amount due are rounded upward to ₽50.
 * Cashless fee remains exactly 10%; the second rounding delta is explicit.
 */
export const calculateOrderMoney = (
  rawTotalCost: number,
  method: PaymentMethod | null,
): OrderMoney => {
  const totalCost = roundOrderTotal(rawTotalCost);
  const cashlessFee =
    method === PaymentMethod.CASHLESS
      ? roundMoney(totalCost * CASHLESS_RATE)
      : 0;
  const beforeFinalRounding = roundMoney(totalCost + cashlessFee);
  const amountDue = roundOrderTotal(beforeFinalRounding);
  const roundingAdjustment = roundMoney(amountDue - beforeFinalRounding);

  return { totalCost, cashlessFee, roundingAdjustment, amountDue };
};
