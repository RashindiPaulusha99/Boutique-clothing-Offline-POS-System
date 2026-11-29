import { db, makeId } from './db';
import { enqueue } from './sync';

export async function createLocalSale({
  cart,
  subtotal,
  discountCents,
  taxCents,
  total,
  taxRate,
  tender,
  cashReceived,
  terminalId,
  storeId,
  storeName = 'Boutique Store',
  storeLocation = '',
  currency = 'USD',
  customer = null,
  loyaltyPointsEarned = 0,
  promotionDiscountCents = 0,
  promotionName = null,
}) {
  if (!cart.length) throw new Error('Cannot complete an empty sale');
  if (!['cash', 'card'].includes(tender))
    throw new Error('Choose a valid tender type');
  const receivedCents =
    tender === 'cash' ? Math.round(Number(cashReceived) * 100) : total;
  if (
    tender === 'cash' &&
    (!Number.isFinite(receivedCents) || receivedCents < total)
  )
    throw new Error('Cash received is less than the amount due');
  const saleId = makeId();
  const now = new Date().toISOString();
  let savedSale;
  const saleItems = cart.map((line) => ({
    id: makeId(),
    saleId,
    variantId: line.variantId,
    productId: line.productId,
    name: line.name,
    sku: line.sku,
    color: line.color,
    size: line.size,
    unitPriceCents: line.priceCents,
    quantity: line.quantity,
    discountCents: 0,
    taxRate: Number(taxRate) || 0,
  }));
  const requestedBogoDiscountCents = cart.reduce(
    (sum, line) => sum + Math.floor(line.quantity / 2) * line.priceCents,
    0,
  );
  const appliedBogoDiscountCents = Math.min(
    Math.max(0, promotionDiscountCents),
    requestedBogoDiscountCents,
  );
  let bogoDiscountAllocated = 0;
  let lastBogoItemIndex = -1;
  saleItems.forEach((item, index) => {
    const requestedLineDiscount =
      Math.floor(cart[index].quantity / 2) * cart[index].priceCents;
    if (requestedLineDiscount > 0) lastBogoItemIndex = index;
    const appliedLineDiscount = requestedBogoDiscountCents
      ? Math.floor(
          (appliedBogoDiscountCents * requestedLineDiscount) /
            requestedBogoDiscountCents,
        )
      : 0;
    item.discountCents = appliedLineDiscount;
    bogoDiscountAllocated += appliedLineDiscount;
  });
  if (lastBogoItemIndex >= 0) {
    saleItems[lastBogoItemIndex].discountCents +=
      appliedBogoDiscountCents - bogoDiscountAllocated;
  }
  const manualDiscountCents = Math.max(
    0,
    discountCents - appliedBogoDiscountCents,
  );
  let manualDiscountAllocated = 0;
  saleItems.forEach((item, index) => {
    const lineGross = item.unitPriceCents * item.quantity;
    const manualShare =
      index === saleItems.length - 1
        ? manualDiscountCents - manualDiscountAllocated
        : subtotal
          ? Math.floor((manualDiscountCents * lineGross) / subtotal)
          : 0;
    item.discountCents += manualShare;
    manualDiscountAllocated += manualShare;
  });
  await db.transaction(
    'rw',
    db.sales,
    db.saleItems,
    db.variants,
    db.storeStocks,
    db.movements,
    db.outbox,
    db.syncMeta,
    db.customers,
    db.loyaltyTransactions,
    async () => {
      for (const line of cart) {
        const variant = await db.variants.get(line.variantId);
        const stock = await db.storeStocks.get([storeId, line.variantId]);
        const availableStock = stock?.quantity ?? 0;
        if (!variant || !Number.isInteger(line.quantity) || line.quantity < 1)
          throw new Error('Cart variant is unavailable on this terminal');
        if (availableStock < line.quantity)
          throw new Error(`Insufficient local stock for ${line.sku}`);
      }
      const sequence = (await db.sales.count()) + 1;
      const receiptId = `POS-${now
        .slice(2, 10)
        .replaceAll('-', '')}-${terminalId}-${String(sequence).padStart(
        5,
        '0',
      )}`;
      savedSale = {
        id: saleId,
        receiptId,
        sequence,
        terminalId,
        storeId,
        storeName,
        storeLocation,
        customerId: customer?.id || null,
        customerName: customer?.name || null,
        customerPhone: customer?.phone || null,
        loyaltyPointsEarned: Math.max(0, Math.floor(loyaltyPointsEarned)),
        promotionDiscountCents: Math.max(0, Math.floor(promotionDiscountCents)),
        promotionName,
        createdAt: now,
        status: 'paid',
        currency,
        subtotalCents: subtotal,
        discountCents,
        taxCents,
        totalCents: total,
        payment: {
          method: tender,
          amountCents: total,
          receivedCents,
          changeCents: tender === 'cash' ? receivedCents - total : 0,
          simulated: tender === 'card',
        },
      };
      if (customer) {
        const savedCustomer = await db.customers.get(customer.id);
        if (!savedCustomer) {
          if (!customer.name?.trim() || !customer.phone?.trim())
            throw new Error('Loyalty customer name and phone are required');
          await db.outbox.add(
            await enqueue('CUSTOMER_UPSERT', {
              ...customer,
              name: customer.name.trim(),
              phone: customer.phone.trim(),
              storeId,
            }),
          );
        }
        await db.customers.put({
          ...savedCustomer,
          ...customer,
          points: (savedCustomer?.points || 0) + savedSale.loyaltyPointsEarned,
          updatedAt: now,
        });
      }
      await db.sales.add(savedSale);
      await db.saleItems.bulkAdd(saleItems);
      for (const line of saleItems) {
        const currentStock = await db.storeStocks.get([storeId, line.variantId]);
        await db.storeStocks.put({
          storeId,
          variantId: line.variantId,
          quantity: (currentStock?.quantity || 0) - line.quantity,
        });
        if (storeId === 'darimac-demo-store') {
          const variant = await db.variants.get(line.variantId);
          await db.variants.update(line.variantId, {
            stock: (variant?.stock || 0) - line.quantity,
          });
        }
        await db.movements.add({
          id: makeId(),
          storeId,
          variantId: line.variantId,
          type: 'SALE',
          quantity: -line.quantity,
          saleId,
          createdAt: now,
          terminalId,
        });
      }
      await db.outbox.add(
        await enqueue('SALE', { sale: savedSale, items: saleItems }),
      );
      if (customer && savedSale.loyaltyPointsEarned > 0) {
        const pointsEvent = await enqueue('LOYALTY_EARN', {
          customerId: customer.id,
          storeId,
          saleId,
          pointsDelta: savedSale.loyaltyPointsEarned,
        });
        await db.loyaltyTransactions.add({
          id: pointsEvent.id,
          customerId: customer.id,
          storeId,
          saleId,
          pointsDelta: savedSale.loyaltyPointsEarned,
          createdAt: pointsEvent.createdAt,
        });
        await db.outbox.add(pointsEvent);
      }
    },
  );
  return { ...savedSale, items: saleItems };
}

export async function createLocalReturn({ sale, requestedItems, terminalId }) {
  if (!requestedItems.length)
    throw new Error('Select at least one return quantity');
  const returnId = makeId();
  const now = new Date().toISOString();
  let record;
  await db.transaction(
    'rw',
    db.sales,
    db.saleItems,
    db.returns,
    db.variants,
    db.storeStocks,
    db.movements,
    db.outbox,
    db.syncMeta,
    async () => {
      const originalSale = await db.sales.get(sale.id);
      if (!originalSale)
        throw new Error('Original sale is not stored on this terminal');
      const priorReturns = await db.returns
        .where('receiptId')
        .equals(sale.receiptId)
        .toArray();
      const alreadyReturned = priorReturns
        .flatMap((row) => row.items || [])
        .reduce((result, item) => {
          result[item.saleItemId] =
            (result[item.saleItemId] || 0) + item.quantity;
          return result;
        }, {});
      const items = [];
      for (const request of requestedItems) {
        const original = await db.saleItems.get(request.saleItemId);
        if (!original || original.saleId !== sale.id)
          throw new Error('Return line does not belong to this receipt');
        const quantity = Number(request.quantity);
        if (
          !Number.isInteger(quantity) ||
          quantity < 1 ||
          quantity + (alreadyReturned[original.id] || 0) > original.quantity
        ) {
          throw new Error(
            'Return quantity exceeds the remaining quantity sold',
          );
        }
        const gross = original.unitPriceCents * quantity;
        const discountShare = Math.round(
          ((original.discountCents || 0) * quantity) / original.quantity,
        );
        const net = gross - discountShare;
        items.push({
          id: makeId(),
          saleItemId: original.id,
          variantId: original.variantId,
          productId: original.productId,
          name: original.name,
          sku: original.sku,
          quantity,
          amountCents: net + Math.round((net * (original.taxRate || 0)) / 100),
        });
        alreadyReturned[original.id] =
          (alreadyReturned[original.id] || 0) + quantity;
      }
      const amountCents = items.reduce(
        (sum, item) => sum + item.amountCents,
        0,
      );
      record = {
        id: returnId,
        receiptId: sale.receiptId,
        saleId: sale.id,
        storeId: sale.storeId,
        createdAt: now,
        status: 'refunded',
        method: sale.payment.method,
        simulated: true,
        amountCents,
        items,
      };
      await db.returns.add(record);
      for (const item of items) {
        const current = await db.storeStocks.get([sale.storeId, item.variantId]);
        await db.storeStocks.put({
          storeId: sale.storeId,
          variantId: item.variantId,
          quantity: (current?.quantity || 0) + item.quantity,
        });
        if (sale.storeId === 'darimac-demo-store') {
          const variant = await db.variants.get(item.variantId);
          await db.variants.update(item.variantId, {
            stock: (variant?.stock || 0) + item.quantity,
          });
        }
        await db.movements.add({
          id: makeId(),
          storeId: sale.storeId,
          variantId: item.variantId,
          type: 'RETURN',
          quantity: item.quantity,
          returnId,
          saleId: sale.id,
          createdAt: now,
          terminalId,
        });
      }
      await db.outbox.add(await enqueue('RETURN', { return: record }));
    },
  );
  return record;
}
