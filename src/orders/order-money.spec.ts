import { PaymentMethod } from './order.entity';
import { calculateOrderMoney, roundOrderTotal } from './order-money';

describe('order money rounding', () => {
  it.each([
    [500, 500],
    [501, 550],
    [549, 550],
    [551, 600],
    [0, 0],
  ])('rounds %s upward to %s', (input, expected) => {
    expect(roundOrderTotal(input)).toBe(expected);
  });

  it('rounds the services total for cash without an adjustment', () => {
    expect(calculateOrderMoney(501, PaymentMethod.CASH)).toEqual({
      totalCost: 550,
      cashlessFee: 0,
      roundingAdjustment: 0,
      amountDue: 550,
    });
  });

  it('keeps the cashless fee at 10% and rounds the final due upward to ₽50', () => {
    expect(calculateOrderMoney(501, PaymentMethod.CASHLESS)).toEqual({
      totalCost: 550,
      cashlessFee: 55,
      roundingAdjustment: 45,
      amountDue: 650,
    });
  });
});
