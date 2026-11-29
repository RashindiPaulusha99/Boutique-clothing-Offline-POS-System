import { describe, expect, it } from 'vitest';
import { calculateBogoDiscount, calculateTotals } from './pricing';

describe('checkout totals', () => {
  const cart = [
    { priceCents: 2500, quantity: 1 },
    { priceCents: 1250, quantity: 2 },
  ];

  it('applies percentage discount before tax and rounds to cents', () => {
    expect(calculateTotals(cart, 10, 'percent', 10)).toEqual({
      subtotal: 5000,
      discountCents: 500,
      taxCents: 450,
      total: 4950,
    });
  });

  it('caps fixed discount at the subtotal and clamps negative tax', () => {
    expect(calculateTotals(cart, 80, 'fixed', -5)).toEqual({
      subtotal: 5000,
      discountCents: 5000,
      taxCents: 0,
      total: 0,
    });
  });

  it('discounts one unit for each same-variant pair in a BOGO offer before tax', () => {
    const bogoCart = [
      { priceCents: 2500, quantity: 3 },
      { priceCents: 1250, quantity: 1 },
    ];
    const promotionDiscount = calculateBogoDiscount(bogoCart, true);

    expect(promotionDiscount).toBe(2500);
    expect(calculateBogoDiscount(bogoCart, false)).toBe(0);
    expect(calculateTotals(bogoCart, 0, 'percent', 10, promotionDiscount)).toEqual({
      subtotal: 8750,
      discountCents: 2500,
      taxCents: 625,
      total: 6875,
    });
  });
});
