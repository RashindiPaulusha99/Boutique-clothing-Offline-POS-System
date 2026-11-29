import Dexie from 'dexie';

export const db = new Dexie('darimac-offline-pos');
db.version(1).stores({
  products: 'id, name, category, active',
  variants: 'id, productId, sku, barcode, size, color, active',
  sales: 'id, receiptId, createdAt, status, storeId, terminalId',
  saleItems: 'id, saleId, variantId',
  movements: 'id, storeId, variantId, createdAt, saleId, returnId',
  returns: 'id, receiptId, createdAt, status',
  outbox: 'id, eventType, createdAt, status, nextAttemptAt, [createdAt+id]',
});
db.version(2).stores({
  variants: 'id, productId, &sku, &barcode, size, color, active',
});
db.version(3).stores({
  sales: 'id, &receiptId, createdAt, status, storeId, terminalId',
});
db.version(4)
  .stores({
    outbox: 'id, eventType, createdAt, status, nextAttemptAt, &sequence, [createdAt+id]',
    syncMeta: 'key',
  })
  .upgrade(async (transaction) => {
    const events = await transaction
      .table('outbox')
      .orderBy('[createdAt+id]')
      .toArray();
    events.forEach((event, index) => {
      event.sequence = index + 1;
    });
    if (events.length) await transaction.table('outbox').bulkPut(events);
    await transaction.table('syncMeta').put({
      key: 'outboxClock',
      sequence: events.length,
      lastCreatedAt: events.length
        ? Date.parse(events[events.length - 1].createdAt) || 0
        : 0,
    });
  });
db.version(5)
  .stores({
    stores: 'id, &code, name, active',
    storeStocks: '[storeId+variantId], storeId, variantId',
  })
  .upgrade(async (transaction) => {
    const defaultStore = {
      id: 'darimac-demo-store',
      code: 'MAIN',
      name: 'Boutique Store',
      location: 'Colombo · Main store',
      active: true,
      createdAt: new Date().toISOString(),
    };
    await transaction.table('stores').put(defaultStore);
    const variants = await transaction.table('variants').toArray();
    if (variants.length) {
      await transaction.table('storeStocks').bulkPut(
        variants.map((variant) => ({
          storeId: defaultStore.id,
          variantId: variant.id,
          quantity: variant.stock || 0,
        })),
      );
    }
  });
db.version(6).stores({
  customers: 'id, name, phone, createdAt',
  loyaltyTransactions: 'id, customerId, storeId, saleId, createdAt',
});

const sample = [
  [
    'Summer Tee',
    'Tops',
    'TEE',
    [
      ['Navy', 'L', 25, 12],
      ['Navy', 'M', 25, 8],
      ['White', 'L', 25, 10],
      ['Black', 'S', 25, 6],
    ],
  ],
  [
    'Linen Shirt',
    'Tops',
    'LIN',
    [
      ['Black', 'M', 48, 1],
      ['Sand', 'L', 48, 7],
      ['White', 'M', 48, 5],
    ],
  ],
  [
    'Everyday Oxford',
    'Tops',
    'OXF',
    [
      ['Sky', 'M', 42, 9],
      ['White', 'L', 42, 6],
    ],
  ],
  [
    'Relaxed Chino',
    'Trousers',
    'CHI',
    [
      ['Olive', '32', 58, 5],
      ['Sand', '34', 58, 8],
      ['Navy', '32', 58, 4],
    ],
  ],
  [
    'Straight Denim',
    'Trousers',
    'DEN',
    [
      ['Indigo', '30', 72, 7],
      ['Indigo', '32', 72, 4],
      ['Black', '30', 72, 3],
    ],
  ],
  [
    'Summer Midi Dress',
    'Dresses',
    'DRS',
    [
      ['Floral', 'S', 86, 3],
      ['Floral', 'M', 86, 6],
      ['Sage', 'M', 86, 4],
    ],
  ],
  [
    'Wrap Dress',
    'Dresses',
    'WRP',
    [
      ['Rust', 'S', 94, 2],
      ['Navy', 'M', 94, 5],
    ],
  ],
  [
    'Canvas Tote',
    'Accessories',
    'TOT',
    [
      ['Natural', 'One size', 18, 15],
      ['Black', 'One size', 18, 9],
    ],
  ],
  [
    'Leather Belt',
    'Accessories',
    'BLT',
    [
      ['Tan', 'M', 35, 4],
      ['Black', 'L', 35, 3],
    ],
  ],
  [
    'Ribbed Tank',
    'Tops',
    'TNK',
    [
      ['Cream', 'S', 22, 11],
      ['Black', 'M', 22, 8],
    ],
  ],
  [
    'Pleated Skirt',
    'Bottoms',
    'SKT',
    [
      ['Charcoal', 'S', 64, 3],
      ['Moss', 'M', 64, 5],
    ],
  ],
  [
    'Linen Scarf',
    'Accessories',
    'SCF',
    [
      ['Terracotta', 'One size', 29, 7],
      ['Blue', 'One size', 29, 6],
    ],
  ],
];

let seedInProgress;
export function seedCatalog() {
  if (seedInProgress) return seedInProgress;
  seedInProgress = (async () => {
    if (await db.products.count()) return;
    const products = [];
    const variants = [];
    sample.forEach(([name, category, prefix, options], pIndex) => {
      const productId = `00000000-0000-4000-8000-${String(pIndex + 1).padStart(
        12,
        '0',
      )}`;
      products.push({
        id: productId,
        name,
        category,
        description: `${name} from the everyday collection`,
        active: true,
      });
      options.forEach(([color, size, price, stock], index) => {
        const colorCodes = {
          Navy: 'NV',
          White: 'WH',
          Black: 'BK',
          Sand: 'SD',
          Sky: 'SK',
          Olive: 'OL',
          Indigo: 'IN',
          Floral: 'FL',
          Sage: 'SA',
          Rust: 'RS',
          Natural: 'NT',
          Tan: 'TN',
          Cream: 'CR',
          Charcoal: 'CH',
          Moss: 'MS',
          Blue: 'BL',
          Terracotta: 'TC',
        };
        const colorCode =
          colorCodes[color] ||
          color
            .toUpperCase()
            .replace(/[^A-Z]/g, '')
            .slice(0, 2);
        const sizeCode =
          size === 'One size'
            ? 'OS'
            : size.toUpperCase().replace(/\s/g, '').slice(0, 2);
        const sku = `${prefix}-${colorCode}-${sizeCode}`;
        variants.push({
          id: `00000000-0000-4000-8000-${String(pIndex + 1).padStart(
            6,
            '0',
          )}${String(index + 1).padStart(6, '0')}`,
          productId,
          sku,
          barcode: `890${String(pIndex + 1).padStart(3, '0')}${String(
            index + 1,
          ).padStart(5, '0')}`,
          size,
          color,
          priceCents: Math.round(price * 100),
          currency: 'USD',
          stock,
          active: true,
        });
      });
    });
    await db.transaction('rw', db.products, db.variants, db.stores, db.storeStocks, async () => {
      if (await db.products.count()) return;
      await db.stores.put({
        id: 'darimac-demo-store',
        code: 'MAIN',
        name: 'Boutique Store',
        location: 'Colombo · Main store',
        active: true,
        createdAt: new Date().toISOString(),
      });
      await db.products.bulkAdd(products);
      await db.variants.bulkAdd(variants);
      await db.storeStocks.bulkAdd(
        variants.map((variant) => ({
          storeId: 'darimac-demo-store',
          variantId: variant.id,
          quantity: variant.stock,
        })),
      );
    });
  })().finally(() => {
    seedInProgress = undefined;
  });
  return seedInProgress;
}

export function makeId() {
  return crypto.randomUUID();
}
