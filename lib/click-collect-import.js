const { createHash, timingSafeEqual } = require("node:crypto");

function validDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T12:00:00Z`))
    && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;
}

function requiredText(value, label, maxLength = 191) {
  if (typeof value !== "string" && typeof value !== "number") throw new Error(`${label} manquant`);
  const text = String(value).trim();
  if (!text || text.length > maxLength || /[\r\n\x00]/.test(text)) throw new Error(`${label} invalide`);
  return text;
}

function sourceIdentity(order) {
  if (!["prestashop", "shopify"].includes(order?.source)) throw new Error("Source inconnue");
  return {
    source: order.source,
    shop: requiredText(order.shop, "Boutique"),
    externalId: requiredText(order.externalId, "Référence externe")
  };
}

function importKey(order) {
  const identity = sourceIdentity(order);
  return JSON.stringify([identity.source, identity.shop, identity.externalId]);
}

// Une notification signée ne constitue pas une nouvelle commande : les reprises
// doivent ensuite être traitées par clé d'origine et version, sans doublon.
function verifyImportSignature({ rawBody, timestamp, signature, secret, now = Date.now() }) {
  if (!secret || !Buffer.isBuffer(rawBody) || !/^\d{10}$/.test(String(timestamp)) || !/^[a-f0-9]{64}$/i.test(String(signature))) return false;
  if (Math.abs(now - Number(timestamp) * 1000) > 300000) return false;
  const expected = createHashHmac(secret, `${timestamp}.`, rawBody);
  return timingSafeEqual(Buffer.from(signature, "hex"), expected);
}

function createHashHmac(secret, prefix, body) {
  return require("node:crypto").createHmac("sha256", secret).update(prefix).update(body).digest();
}

function normalizeClickCollectOrder(order, { mappings = [], products = [] } = {}) {
  const identity = sourceIdentity(order);
  if (!order.updatedAt || Number.isNaN(Date.parse(order.updatedAt))) throw new Error("Version de commande requise");
  const base = { ...identity, key: importKey(order), updatedAt: new Date(order.updatedAt).toISOString() };
  const pickup = order.pickup || {};
  if (!validDate(pickup.date) || !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(pickup.time || "")) {
    return { ...base, state: "review", issues: ["Date ou créneau de retrait absent ou invalide"] };
  }
  if (order.cancelled === true) return { ...base, state: "cancelled", deliveryDate: pickup.date };
  if (order.paid !== true || order.fulfilled === true) return { ...base, state: "excluded", reason: "not-to-prepare" };
  if (!Array.isArray(order.items) || !order.items.length) return { ...base, state: "review", issues: ["Commande sans lignes"] };
  const mappingByKey = new Map(mappings.filter((mapping) => mapping.approved === true).map((mapping) => [mapping.sourceKey, mapping]));
  const productById = new Map(products.map((product) => [product.id, product]));
  const issues = [];
  const items = [];
  let excludedLines = 0;
  for (const line of order.items) {
    if (line.isVegetable === false) { excludedLines++; continue; }
    if (line.isVegetable !== true) { issues.push("Catégorie de produit à vérifier"); continue; }
    const sourceKey = `${line.productId}:${line.variantId ?? 0}`;
    const mapping = mappingByKey.get(sourceKey);
    const product = mapping && productById.get(mapping.productId);
    const quantity = Number(line.quantity);
    const factor = Number(mapping?.quantityFactor);
    if (!mapping || !product || mapping.unit !== product.unit || !Number.isFinite(factor) || factor <= 0) {
      issues.push(`Correspondance à valider : ${line.name || sourceKey}`);
      continue;
    }
    if (!Number.isSafeInteger(quantity) || quantity <= 0 || !Number.isFinite(quantity * factor)) {
      issues.push(`Quantité invalide : ${line.name || sourceKey}`);
      continue;
    }
    const preparedQuantity = Math.round(quantity * factor * 1000000) / 1000000;
    if (preparedQuantity <= 0 || (product.unit === "piece" && !Number.isSafeInteger(preparedQuantity))) {
      issues.push(`Conditionnement incompatible : ${line.name || sourceKey}`);
      continue;
    }
    items.push({
      sourceKey, sourceName: String(line.name || ""), sourceQuantity: quantity,
      sourceUnitPrice: line.unitPrice, productId: product.id, productName: product.name,
      unit: product.unit, quantity: preparedQuantity
    });
  }
  // Aucune commande partiellement convertie ne doit gonfler un total présenté
  // comme complet. Ses lignes source restent à examiner avant import.
  if (issues.length) return { ...base, state: "review", deliveryDate: pickup.date, issues, items: [] };
  if (!items.length) return { ...base, state: "excluded", reason: "no-vegetables", deliveryDate: pickup.date };
  return {
    ...base, state: "ready", deliveryDate: pickup.date, pickupTime: pickup.time,
    customerName: String(order.customerName || "Client Click & Collect"),
    reference: String(order.reference || order.externalId), totalPaid: order.totalPaid,
    items, excludedLines
  };
}

function importVersionDecision(previous, incoming) {
  if (!previous) return "insert";
  if (importKey(previous) !== importKey(incoming)) throw new Error("Origines de commande différentes");
  const before = Date.parse(previous.updatedAt);
  const after = Date.parse(incoming.updatedAt);
  if (!Number.isFinite(before) || !Number.isFinite(after)) throw new Error("Version de commande invalide");
  if (after < before) return "ignore-stale";
  if (after > before) return "update";
  const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  return hash(previous) === hash(incoming) ? "ignore-duplicate" : "review-conflict";
}

module.exports = { importKey, importVersionDecision, normalizeClickCollectOrder, verifyImportSignature };
