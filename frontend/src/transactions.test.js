import { beforeEach, describe, expect, it } from 'vitest';
import { db, seedCatalog } from './db';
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
});
