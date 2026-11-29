export function buildReceiptHistory(savedSales, savedReturns, savedItems, storeId) {
  const soldQuantities = new Map();
  savedItems.forEach((item) => {
    soldQuantities.set(
      item.saleId,
      (soldQuantities.get(item.saleId) || 0) + item.quantity,
    );
  });

  const returnedBySale = new Map();
  savedReturns.forEach((record) => {
    const current = returnedBySale.get(record.saleId) || {
      quantity: 0,
      amountCents: 0,
      count: 0,
    };
    current.quantity += (record.items || []).reduce(
      (sum, item) => sum + item.quantity,
      0,
    );
    current.amountCents += record.amountCents || 0;
    current.count += 1;
    returnedBySale.set(record.saleId, current);
  });

  return savedSales
    .filter((sale) => sale.storeId === storeId)
    .map((sale) => ({
      ...sale,
      soldQuantity: soldQuantities.get(sale.id) || 0,
      returnedQuantity: returnedBySale.get(sale.id)?.quantity || 0,
      returnedAmountCents: returnedBySale.get(sale.id)?.amountCents || 0,
      returnCount: returnedBySale.get(sale.id)?.count || 0,
    }));
}

export function searchReceiptHistory(sales, query) {
  const receiptQuery = String(query || '').trim().toLowerCase();
  return sales.filter(
    (sale) => !receiptQuery || sale.receiptId.toLowerCase().includes(receiptQuery),
  );
}
