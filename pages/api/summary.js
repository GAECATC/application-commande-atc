const { buildCrateSummary } = require("@/lib/crate-summary");
const { getBasketTemplates, getOrders, getPartners, getPreparationChecks, getProducts } = require("@/lib/db");
const { getNextDelivery, getOrderPreparationDate } = require("@/lib/schedule");
const { requireAdmin } = require("@/lib/auth");

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Methode non autorisee" });
  }
  if (!requireAdmin(req, res)) return;

  const requestedDeliveryDate = req.query.deliveryDate;
  const deliveryDate = requestedDeliveryDate || getNextDelivery().deliveryDate;
  const [orders, partners, catalogProducts] = await Promise.all([
    getOrders({ deliveryDate: requestedDeliveryDate || undefined, includeReplies: true }),
    getPartners(),
    getProducts({ includeHidden: true })
  ]);
  const partnerById = new Map(partners.map((partner) => [partner.id, partner.name]));
  const currentProductNameById = new Map(catalogProducts.map((product) => [product.id, product.name]));
  const legacyBasketCache = new Map();
  const namedOrders = await Promise.all(orders.map(async (order) => {
    let baskets = order.baskets || [];
    if (!baskets.length) {
      if (!legacyBasketCache.has(order.partnerId)) {
        const partner = partners.find((entry) => entry.id === order.partnerId);
        legacyBasketCache.set(order.partnerId, partner ? await loadBasketCatalog(partner) : null);
      }
      baskets = inferLegacyBaskets(order, legacyBasketCache.get(order.partnerId));
    } else if (baskets.some((basket) => basket.items?.some((item) => !item.productId))) {
      if (!legacyBasketCache.has(order.partnerId)) {
        const partner = partners.find((entry) => entry.id === order.partnerId);
        legacyBasketCache.set(order.partnerId, partner ? await loadBasketCatalog(partner) : null);
      }
      baskets = enrichBasketProductIds(baskets, legacyBasketCache.get(order.partnerId));
    }
    const completedOrder = completeOrderFromBaskets({ ...order, baskets, partnerName: partnerById.get(order.partnerId) || order.partnerId });
    return {
      ...completedOrder,
      preparationDate: getOrderPreparationDate({ ...order, partnerName: partnerById.get(order.partnerId) || order.partnerName }),
      items: completedOrder.items.map((item) => ({
        ...item,
        originalProductName: item.productName,
        productName: currentProductNameById.get(item.productId) || item.productName
      }))
    };
  }));
  const ordersByPreparationDate = new Map();
  for (const order of namedOrders) {
    const group = ordersByPreparationDate.get(order.preparationDate) || [];
    group.push(order);
    ordersByPreparationDate.set(order.preparationDate, group);
  }
  const groups = await Promise.all(Array.from(ordersByPreparationDate.entries())
    .sort(([dateA], [dateB]) => dateA.localeCompare(dateB))
    .map(async ([preparationDate, groupOrders]) => ({
      preparationDate,
      deliveryDates: [...new Set(groupOrders.map((order) => order.deliveryDate))].sort(),
      orders: groupOrders,
      totals: buildTotals(groupOrders),
      crates: buildCrateSummary(groupOrders),
      baskets: buildBasketTotals(groupOrders),
      checkedKeys: await getPreparationChecks(preparationDate)
    })));

  return res.status(200).json({
    deliveryDate,
    orders: namedOrders,
    totals: buildTotals(namedOrders),
    groups
  });
};

function buildTotals(orders) {
  const totals = new Map();
  for (const order of orders) {
    const actualByNameAndUnit = new Map();
    for (const item of order.items) {
      const key = `${item.productId}:${item.unit}`;
      const current = totals.get(key) || {
        productId: item.productId,
        productName: item.productName,
        category: item.category,
        unit: item.unit,
        quantity: 0
      };
      current.quantity += Number(item.quantity);
      totals.set(key, current);
      const nameKey = `${normalizeName(item.productName)}:${item.unit}`;
      actualByNameAndUnit.set(nameKey, (actualByNameAndUnit.get(nameKey) || 0) + Number(item.quantity));
    }
    const expectedByNameAndUnit = new Map();
    for (const basket of order.basketCompositionEdited ? [] : (order.baskets || [])) {
      for (const item of basket.items || []) {
        const nameKey = `${normalizeName(item.productName)}:${item.unit}`;
        const expected = Number(item.quantity) * Number(basket.quantity);
        const current = expectedByNameAndUnit.get(nameKey) || { ...item, quantity: 0 };
        current.quantity += expected;
        expectedByNameAndUnit.set(nameKey, current);
      }
    }
    for (const [nameKey, expected] of expectedByNameAndUnit) {
      const missing = expected.quantity - Number(actualByNameAndUnit.get(nameKey) || 0);
      if (missing <= 0.000001) continue;
      const key = `${expected.productId || `basket:${nameKey}`}:${expected.unit}`;
      const current = totals.get(key) || { productId: expected.productId || `basket:${nameKey}`, productName: expected.productName, category: "Composition des paniers", unit: expected.unit, quantity: 0 };
      current.quantity += missing;
      totals.set(key, current);
    }
  }
  return Array.from(totals.values())
    .sort((a, b) => a.category.localeCompare(b.category) || a.productName.localeCompare(b.productName));
}

function normalizeName(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLocaleLowerCase("fr");
}

function enrichBasketProductIds(baskets, catalog) {
  if (!catalog) return baskets;
  const products = Array.from(catalog.productById.values());
  return baskets.map((basket) => ({
    ...basket,
    items: (basket.items || []).map((item) => {
      if (item.productId) return item;
      const product = products.find((entry) => normalizeName(entry.name) === normalizeName(item.productName) && entry.unit === item.unit);
      return product ? { ...item, productId: product.id } : item;
    })
  }));
}

function completeOrderFromBaskets(order) {
  if (order.basketCompositionEdited) return order;
  const items = [...order.items];
  const actual = new Map();
  for (const item of items) {
    const key = `${normalizeName(item.productName)}:${item.unit}`;
    actual.set(key, (actual.get(key) || 0) + Number(item.quantity));
  }
  const expected = new Map();
  for (const basket of order.baskets || []) for (const item of basket.items || []) {
    const key = `${normalizeName(item.productName)}:${item.unit}`;
    const current = expected.get(key) || { ...item, quantity: 0 };
    current.quantity += Number(item.quantity) * Number(basket.quantity);
    expected.set(key, current);
  }
  let total = Number(order.total || 0);
  for (const [key, item] of expected) {
    const missing = item.quantity - Number(actual.get(key) || 0);
    if (missing <= 0.000001) continue;
    items.push({
      id: `basket-recovery:${order.id}:${key}`, productId: item.productId || `basket:${key}`,
      productName: item.productName, category: "Composition des paniers", unit: item.unit,
      quantity: missing, unitPrice: Number(item.unitPrice || 0)
    });
    total += missing * Number(item.unitPrice || 0);
  }
  return { ...order, items, total };
}

async function loadBasketCatalog(partner) {
  const [templates, products] = await Promise.all([
    getBasketTemplates({ partnerId: partner.id, includeInactive: true }),
    getProducts({ includeHidden: true, priceListId: partner.priceListId })
  ]);
  return { templates, productById: new Map(products.map((product) => [product.id, product])) };
}

function inferLegacyBaskets(order, catalog) {
  if (!catalog?.templates?.length) return [];
  const orderQuantity = new Map(order.items.map((item) => [item.productId, Number(item.quantity)]));
  const usageCount = new Map();
  for (const template of catalog.templates) for (const item of template.items) usageCount.set(item.productId, (usageCount.get(item.productId) || 0) + 1);
  return catalog.templates.flatMap((template) => {
    const ratios = template.items
      .filter((item) => usageCount.get(item.productId) === 1 && orderQuantity.has(item.productId) && Number(item.quantity) > 0)
      .map((item) => orderQuantity.get(item.productId) / Number(item.quantity));
    const count = ratios[0];
    if (!count || count <= 0 || Math.abs(count - Math.round(count)) >= 0.0001 || ratios.some((ratio) => Math.abs(ratio - count) >= 0.0001)) return [];
    const items = template.items.map((item) => {
      const product = catalog.productById.get(item.productId);
      return { productId: item.productId, productName: product?.name || item.productId, unit: product?.unit || "", quantity: Number(item.quantity), unitPrice: Number(product?.price || 0) };
    });
    return [{ basketId: template.id, name: template.name, quantity: Math.round(count), items, unitPrice: items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0) }];
  });
}

function buildBasketTotals(orders) {
  const totals = new Map();
  for (const order of orders) {
    for (const basket of order.baskets || []) {
      const key = `${order.partnerId}:${basket.basketId}:${order.deliveryDate}`;
      const preparationDate = getOrderPreparationDate(order);
      const current = totals.get(key) || { ...basket, quantity: 0, partnerId: order.partnerId, partnerName: order.partnerName, preparationDate, deliveryDate: order.deliveryDate };
      current.quantity += Number(basket.quantity);
      totals.set(key, current);
    }
  }
  return Array.from(totals.values()).sort((a, b) => a.name.localeCompare(b.name, "fr"));
}
