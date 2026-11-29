import { describe, expect, it } from 'vitest';
import { calculateTotals } from './pricing';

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
});
