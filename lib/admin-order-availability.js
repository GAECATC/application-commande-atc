function getAvailabilityLimit(product) {
  if (product.clientUnlimited) return undefined;
  const stock = Number(product.stock || 0);
  if (product.clientAllocation) return Math.max(0, stock);
  return stock > 0 ? stock : undefined;
}
function getAvailableOrderItems(products, quantities) {
  const ids = new Set(products.map((p) => p.id));
  const selected = Object.entries(quantities).filter(([, q]) => Number(q) > 0);
  return { items: selected.filter(([id]) => ids.has(id)).map(([productId, quantity]) => ({ productId, quantity: Number(quantity) })), unavailable: selected.filter(([id]) => !ids.has(id)).map(([id]) => id) };
}
module.exports = { getAvailabilityLimit, getAvailableOrderItems };
