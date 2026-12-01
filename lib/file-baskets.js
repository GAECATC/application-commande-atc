const { createHash } = require("node:crypto");
const normalize = (value) => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, " ");
function fileItemId(item) {
  return "file-item:" + createHash("sha256").update(JSON.stringify([normalize(item.productName), item.unit, Number(item.unitPrice)])).digest("hex").slice(0, 40);
}
function normalizeFileBasket(basket) {
  const name = String(basket.name || "").trim();
  const sourceKey = normalize(basket.sourceKey || name);
  if (!name || name.length > 255 || !sourceKey || sourceKey.length > 191 || !Array.isArray(basket.items) || !basket.items.length || basket.items.length > 500) throw new Error("Composition de panier invalide");
  const seen = new Set();
  const items = basket.items.map((row) => {
    const item = { productName: String(row.productName || "").trim(), unit: row.unit, quantity: Number(row.quantity), unitPrice: Number(row.unitPrice) };
    if (!item.productName || item.productName.length > 255 || !["kg", "piece"].includes(item.unit) || !Number.isFinite(item.quantity) || item.quantity <= 0 || item.quantity > 999999 || (item.unit === "piece" && !Number.isInteger(item.quantity)) || row.unitPrice === undefined || row.unitPrice === null || row.unitPrice === "" || !Number.isFinite(item.unitPrice) || item.unitPrice < 0 || item.unitPrice > 999999) throw new Error(`Nom, quantité ou prix invalide : ${item.productName}`);
    if (Math.abs(item.quantity * 100 - Math.round(item.quantity * 100)) > 0.000001 || Math.abs(item.unitPrice * 10000 - Math.round(item.unitPrice * 10000)) > 0.000001) throw new Error("Utilisez au maximum 2 décimales pour les quantités et 4 pour les prix unitaires");
    const key = normalize(item.productName) + ":" + item.unit;
    if (seen.has(key)) throw new Error(`Produit en double dans ${name} : ${item.productName}`);
    seen.add(key);
    return { ...item, productId: fileItemId(item) };
  });
  return { id: basket.id, name, sourceKey, partnerId: basket.partnerId, source: "file", active: basket.active !== false, revision: Number(basket.revision || 0), items };
}
function fileProductsFromItems(items = []) {
  return items.filter((item) => String(item.productId).startsWith("file-item:")).map((item) => ({ id: item.productId, name: item.productName, unit: item.unit, price: Number(item.unitPrice), category: "Composition des paniers", active: true }));
}
function fileProductsFromSnapshots(baskets = []) { return fileProductsFromItems(baskets.flatMap((b) => b.items || [])); }
module.exports = { normalizeFileBasket, fileProductsFromItems, fileProductsFromSnapshots, normalizeFileBasketKey: normalize };
