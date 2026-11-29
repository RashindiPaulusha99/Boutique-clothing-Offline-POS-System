export function calculateTotals(cart, discount, discountKind, taxRate) {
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
  const taxable = subtotal - discountCents;
  const taxCents = Math.round(
    taxable * (Math.min(100, Math.max(0, Number(taxRate) || 0)) / 100),
  );
  return { subtotal, discountCents, taxCents, total: taxable + taxCents };
}
