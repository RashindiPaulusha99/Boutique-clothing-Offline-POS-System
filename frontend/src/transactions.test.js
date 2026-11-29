import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, seedCatalog } from './db';
import { calculateBogoDiscount, calculateTotals } from './pricing';
import { buildReceiptHistory, searchReceiptHistory } from './receiptHistory';
import { syncPending } from './sync';
import { createLocalReturn, createLocalSale } from './transactions';

describe('durable local POS transactions', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await seedCatalog();
  });

  it('persists a cash sale, change, stock movement, and outbox atomically', async () => {
    const variant = await db.variants.where('sku').equals('TEE-NV-L').first();
    const sale = await createLocalSale({
      cart: [
        {
          variantId: variant.id,
          productId: variant.productId,
          name: 'Summer Tee',
          sku: variant.sku,
          color: variant.color,
          size: variant.size,
          priceCents: variant.priceCents,
          quantity: 1,
        },
      ],
      subtotal: 2500,
      discountCents: 0,
      taxCents: 250,
      total: 2750,
      taxRate: 10,
      tender: 'cash',
      cashReceived: '30',
      terminalId: 'TERM-TEST',
      storeId: 'darimac-demo-store',
    });
    expect(sale.receiptId).toMatch(/^POS-\d{6}-TERM-TEST-\d{5}$/);
    expect((await db.variants.get(variant.id)).stock).toBe(11);
    expect(
      (await db.movements.where('saleId').equals(sale.id).first()).quantity,
    ).toBe(-1);
    expect(
      (await db.outbox.where('eventType').equals('SALE').first()).status,
    ).toBe('pending');
    expect(sale.payment.changeCents).toBe(250);
    db.close();
    await db.open();
    expect((await db.sales.get(sale.id)).receiptId).toBe(sale.receiptId);
  });

  it('saves discounted tax, cash change, receipt totals, and sale-line discount together', async () => {
    const variant = await db.variants.where('sku').equals('TEE-NV-L').first();
    const cart = [
      {
        variantId: variant.id,
        productId: variant.productId,
        name: 'Summer Tee',
        sku: variant.sku,
        color: variant.color,
        size: variant.size,
        priceCents: variant.priceCents,
        quantity: 2,
      },
    ];
    const totals = calculateTotals(cart, 10, 'percent', 10);
    const receipt = await createLocalSale({
      cart,
      ...totals,
      taxRate: 10,
      tender: 'cash',
      cashReceived: '60',
      terminalId: 'TERM-TEST',
      storeId: 'darimac-demo-store',
    });

    expect(totals).toEqual({
      subtotal: 5000,
      discountCents: 500,
      taxCents: 450,
      total: 4950,
    });
    expect(receipt).toMatchObject({
      subtotalCents: 5000,
      discountCents: 500,
      taxCents: 450,
      totalCents: 4950,
      payment: {
        method: 'cash',
        amountCents: 4950,
        receivedCents: 6000,
        changeCents: 1050,
      },
    });
    expect(receipt.items[0].discountCents).toBe(500);
    expect(await db.sales.get(receipt.id)).toMatchObject({
      receiptId: receipt.receiptId,
      totalCents: 4950,
      payment: { changeCents: 1050 },
    });
    expect((await db.outbox.where('eventType').equals('SALE').first()).payload.sale)
      .toMatchObject({ receiptId: receipt.receiptId, totalCents: 4950 });
    expect((await db.variants.get(variant.id)).stock).toBe(10);
  });

  it('snapshots BOGO discount on the sale and its line before tax', async () => {
    const variant = await db.variants.where('sku').equals('TEE-NV-L').first();
    const cart = [{
      variantId: variant.id,
      productId: variant.productId,
      name: 'Summer Tee',
      sku: variant.sku,
      color: variant.color,
      size: variant.size,
      priceCents: variant.priceCents,
      quantity: 2,
    }];
    const promotionDiscountCents = calculateBogoDiscount(cart, true);
    const totals = calculateTotals(cart, 0, 'percent', 10, promotionDiscountCents);
    const sale = await createLocalSale({
      cart,
      ...totals,
      taxRate: 10,
      tender: 'cash',
      cashReceived: '30',
      terminalId: 'TERM-TEST',
      storeId: 'darimac-demo-store',
      promotionDiscountCents,
      promotionName: 'Buy 1, get 1 free',
    });

    expect(sale).toMatchObject({
      subtotalCents: 5000,
      promotionDiscountCents: 2500,
      promotionName: 'Buy 1, get 1 free',
      discountCents: 2500,
      taxCents: 250,
      totalCents: 2750,
    });
    expect(sale.items[0].discountCents).toBe(2500);
    expect((await db.outbox.where('eventType').equals('SALE').first()).payload.sale)
      .toMatchObject({ promotionName: 'Buy 1, get 1 free', promotionDiscountCents: 2500 });
  });

  it('earns loyalty points locally and queues customer, sale, and points in order', async () => {
    const variant = await db.variants.where('sku').equals('TEE-NV-L').first();
    const customer = {
      id: 'loyalty-customer-test',
      name: 'Test Customer',
      phone: '+94770000000',
      points: 0,
      createdAt: new Date().toISOString(),
    };
    const sale = await createLocalSale({
      cart: [{
        variantId: variant.id,
        productId: variant.productId,
        name: 'Summer Tee',
        sku: variant.sku,
        color: variant.color,
        size: variant.size,
        priceCents: variant.priceCents,
        quantity: 1,
      }],
      subtotal: 2500,
      discountCents: 0,
      taxCents: 250,
      total: 2750,
      taxRate: 10,
      tender: 'cash',
      cashReceived: '30',
      terminalId: 'TERM-TEST',
      storeId: 'darimac-demo-store',
      customer,
      loyaltyPointsEarned: 27,
    });

    expect(sale).toMatchObject({
      customerName: 'Test Customer',
      loyaltyPointsEarned: 27,
    });
    expect(await db.customers.get(customer.id)).toMatchObject({ points: 27 });
    expect(await db.loyaltyTransactions.where('saleId').equals(sale.id).first())
      .toMatchObject({ pointsDelta: 27, customerId: customer.id });
    expect((await db.outbox.orderBy('sequence').toArray()).map((event) => event.eventType))
      .toEqual(['CUSTOMER_UPSERT', 'SALE', 'LOYALTY_EARN']);
  });

  it('rejects cash below the total without saving a receipt or changing stock', async () => {
    const variant = await db.variants.where('sku').equals('TEE-NV-L').first();
    await expect(
      createLocalSale({
        cart: [{
          variantId: variant.id,
          productId: variant.productId,
          name: 'Summer Tee',
          sku: variant.sku,
          color: variant.color,
          size: variant.size,
          priceCents: variant.priceCents,
          quantity: 1,
        }],
        subtotal: 2500,
        discountCents: 0,
        taxCents: 250,
        total: 2750,
        taxRate: 10,
        tender: 'cash',
        cashReceived: '27.49',
        terminalId: 'TERM-TEST',
        storeId: 'darimac-demo-store',
      }),
    ).rejects.toThrow('Cash received is less than the amount due');

    expect(await db.sales.count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
    expect((await db.variants.get(variant.id)).stock).toBe(12);
  });

  it('rolls back every sale record if a cart variant is missing', async () => {
    const variant = await db.variants.where('sku').equals('TEE-NV-L').first();
    await expect(
      createLocalSale({
        cart: [
          {
            variantId: variant.id,
            productId: variant.productId,
            name: 'Summer Tee',
            sku: variant.sku,
            color: variant.color,
            size: variant.size,
            priceCents: 2500,
            quantity: 1,
          },
          {
            variantId: 'missing-variant',
            productId: 'missing-product',
            name: 'Missing',
            sku: 'MISS',
            color: 'none',
            size: 'none',
            priceCents: 1,
            quantity: 1,
          },
        ],
        subtotal: 2501,
        discountCents: 0,
        taxCents: 250,
        total: 2751,
        taxRate: 10,
        tender: 'cash',
        cashReceived: '30',
        terminalId: 'TERM-TEST',
        storeId: 'darimac-demo-store',
      }),
    ).rejects.toThrow('Cart variant is unavailable on this terminal');
    expect(await db.sales.count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
    expect((await db.variants.get(variant.id)).stock).toBe(12);
  });

  it('supports a partial return and rejects returning more than the remaining sold quantity', async () => {
    const variant = await db.variants.where('sku').equals('TEE-NV-L').first();
    const sale = await createLocalSale({
      cart: [
        {
          variantId: variant.id,
          productId: variant.productId,
          name: 'Summer Tee',
          sku: variant.sku,
          color: variant.color,
          size: variant.size,
          priceCents: 2500,
          quantity: 2,
        },
      ],
      subtotal: 5000,
      discountCents: 0,
      taxCents: 500,
      total: 5500,
      taxRate: 10,
      tender: 'cash',
      cashReceived: '60',
      terminalId: 'TERM-TEST',
      storeId: 'darimac-demo-store',
    });
    const saleItem = sale.items[0];
    await createLocalReturn({
      sale,
      requestedItems: [{ saleItemId: saleItem.id, quantity: 1 }],
      terminalId: 'TERM-TEST',
    });
    expect((await db.variants.get(variant.id)).stock).toBe(11);
    await expect(
      createLocalReturn({
        sale,
        requestedItems: [{ saleItemId: saleItem.id, quantity: 2 }],
        terminalId: 'TERM-TEST',
      }),
    ).rejects.toThrow('Return quantity exceeds the remaining quantity sold');
    expect(await db.returns.count()).toBe(1);
    expect(await db.outbox.where('eventType').equals('RETURN').count()).toBe(1);
  });

  it('restores receipt lookup and return status after reload, then syncs sale before return', async () => {
    const variant = await db.variants.where('sku').equals('TEE-NV-L').first();
    const sale = await createLocalSale({
      cart: [{
        variantId: variant.id,
        productId: variant.productId,
        name: 'Summer Tee',
        sku: variant.sku,
        color: variant.color,
        size: variant.size,
        priceCents: variant.priceCents,
        quantity: 1,
      }],
      subtotal: 2500,
      discountCents: 0,
      taxCents: 250,
      total: 2750,
      taxRate: 10,
      tender: 'cash',
      cashReceived: '30',
      terminalId: 'TERM-TEST',
      storeId: 'darimac-demo-store',
    });
    await createLocalReturn({
      sale,
      requestedItems: [{ saleItemId: sale.items[0].id, quantity: 1 }],
      terminalId: 'TERM-TEST',
    });

    db.close();
    await db.open();

    const [savedSales, savedReturns, savedItems, queued] = await Promise.all([
      db.sales.toArray(),
      db.returns.toArray(),
      db.saleItems.toArray(),
      db.outbox.orderBy('sequence').toArray(),
    ]);
    const history = buildReceiptHistory(
      savedSales,
      savedReturns,
      savedItems,
      'darimac-demo-store',
    );
    expect(searchReceiptHistory(history, sale.receiptId)).toMatchObject([
      {
        receiptId: sale.receiptId,
        soldQuantity: 1,
        returnedQuantity: 1,
        returnCount: 1,
      },
    ]);
    expect(searchReceiptHistory(history, 'missing-receipt')).toHaveLength(0);
    expect(await db.saleItems.where('saleId').equals(sale.id).count()).toBe(1);
    expect(queued.map((event) => event.eventType)).toEqual(['SALE', 'RETURN']);

    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true });
    await syncPending();
    const eventCalls = globalThis.fetch.mock.calls.slice(1);
    expect(eventCalls.map((call) => call[1].headers['Idempotency-Key'])).toEqual(
      queued.map((event) => event.id),
    );
    expect((await db.outbox.orderBy('sequence').toArray()).every(
      (event) => event.status === 'synced',
    )).toBe(true);
  });
});
