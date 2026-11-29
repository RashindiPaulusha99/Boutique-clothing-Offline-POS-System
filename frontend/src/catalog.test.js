import { beforeEach, describe, expect, it } from 'vitest';
import { db, seedCatalog } from './db';
import { filterCatalog, findScannedVariant } from './catalogSearch';

describe('offline apparel catalog', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await seedCatalog();
  });

  it('seeds products with size/color variants, unique SKU/barcodes, prices, and store stock', async () => {
    const [products, variants, stocks] = await Promise.all([
      db.products.toArray(),
      db.variants.toArray(),
      db.storeStocks.toArray(),
    ]);

    expect(products).toHaveLength(12);
    expect(variants).toHaveLength(30);
    expect(new Set(variants.map((variant) => variant.sku)).size).toBe(variants.length);
    expect(new Set(variants.map((variant) => variant.barcode)).size).toBe(variants.length);

    for (const variant of variants) {
      expect(products.some((product) => product.id === variant.productId)).toBe(true);
      expect(variant.size).toBeTruthy();
      expect(variant.color).toBeTruthy();
      expect(Number.isInteger(variant.priceCents)).toBe(true);
      expect(variant.priceCents).toBeGreaterThanOrEqual(0);
      expect(Number.isInteger(variant.stock)).toBe(true);
      expect(variant.stock).toBeGreaterThanOrEqual(0);

      const stock = stocks.find(
        (row) => row.storeId === 'darimac-demo-store' && row.variantId === variant.id,
      );
      expect(stock?.quantity).toBe(variant.stock);
    }

    expect(await db.variants.where('sku').equals('TEE-NV-L').first()).toMatchObject({
      color: 'Navy',
      size: 'L',
      priceCents: 2500,
      stock: 12,
    });
  });

  it('rejects duplicate SKU and barcode values locally', async () => {
    const existing = await db.variants.where('sku').equals('TEE-NV-L').first();

    await expect(
      db.variants.add({ ...existing, id: 'duplicate-sku', barcode: 'UNIQUE-BARCODE' }),
    ).rejects.toThrow();
    await expect(
      db.variants.add({ ...existing, id: 'duplicate-barcode', sku: 'UNIQUE-SKU' }),
    ).rejects.toThrow();
  });

  it('searches by product details and resolves exact SKU or barcode scans', async () => {
    const [products, variants] = await Promise.all([
      db.products.toArray(),
      db.variants.toArray(),
    ]);
    const catalog = variants.map((variant) => ({
      ...variant,
      stock: 12,
      product: products.find((product) => product.id === variant.productId),
    }));

    expect(filterCatalog(catalog, 'Tops', '  summer tee ')).toHaveLength(4);
    expect(filterCatalog(catalog, 'Bottoms', 'summer tee')).toHaveLength(0);
    expect(findScannedVariant(catalog, ' tee-nv-l ')?.barcode).toBe('89000100001');
    expect(findScannedVariant(catalog, '89000100001')?.sku).toBe('TEE-NV-L');
    expect(findScannedVariant(catalog, 'not-a-sku')).toBeUndefined();
  });

  it('keeps each store’s stock separate for the same shared variant', async () => {
    const variant = await db.variants.where('sku').equals('TEE-NV-L').first();
    const secondStore = {
      id: 'catalog-test-store-2',
      code: 'TEST2',
      name: 'Second Boutique',
      active: true,
    };
    await db.stores.add(secondStore);
    await db.storeStocks.put({
      storeId: secondStore.id,
      variantId: variant.id,
      quantity: 3,
    });

    expect(await db.storeStocks.get(['darimac-demo-store', variant.id])).toMatchObject({
      quantity: 12,
    });
    expect(await db.storeStocks.get([secondStore.id, variant.id])).toMatchObject({
      quantity: 3,
    });
    expect(await db.variants.get(variant.id)).toMatchObject({ stock: 12 });
  });
});
