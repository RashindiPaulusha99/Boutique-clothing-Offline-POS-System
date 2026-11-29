export function calculateBogoDiscount(cart, enabled) {
  if (!enabled) return 0;
  return cart.reduce(
    (sum, item) =>
      sum + Math.floor(item.quantity / 2) * item.priceCents,
    0,
  );
}

export function calculateTotals(
  cart,
  discount,
  discountKind,
  taxRate,
  promotionDiscountCents = 0,
) {
  const subtotal = cart.reduce(
    (sum, item) => sum + item.priceCents * item.quantity,
    0,
  );
  const discountCents =
    discountKind === 'percent'
      ? Math.min(
          subtotal,
          Math.round(
            (subtotal * Math.min(100, Math.max(0, Number(discount) || 0))) /
              100,
          ),
        )
      : Math.min(
          subtotal,
          Math.max(0, Math.round((Number(discount) || 0) * 100)),
        );
  const combinedDiscountCents = Math.min(
    subtotal,
    discountCents + Math.max(0, promotionDiscountCents),
  );
  const taxable = subtotal - combinedDiscountCents;
  const taxCents = Math.round(
    taxable * (Math.min(100, Math.max(0, Number(taxRate) || 0)) / 100),
  );
  return {
    subtotal,
    discountCents: combinedDiscountCents,
    taxCents,
    total: taxable + taxCents,
  };
}
