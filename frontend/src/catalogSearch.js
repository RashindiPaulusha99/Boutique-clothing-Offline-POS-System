export function filterCatalog(catalog, category, query) {
  const text = String(query || '').trim().toLowerCase();
  return catalog.filter(
    (item) =>
      item.active &&
      (category === 'All items' || item.product?.category === category) &&
      (!text ||
        `${item.product?.name || ''} ${item.sku || ''} ${item.barcode || ''} ${item.color || ''} ${item.size || ''}`
          .toLowerCase()
          .includes(text)),
  );
}

export function findScannedVariant(catalog, value) {
  const scan = String(value || '').trim().toLowerCase();
  if (!scan) return undefined;
  return catalog.find(
    (item) =>
      String(item.sku || '').toLowerCase() === scan ||
      String(item.barcode || '').toLowerCase() === scan,
  );
}
