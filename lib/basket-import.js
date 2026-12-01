function key(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, " ");
}
function parseBasketCsv(text) {
  if (text.length > 200000) throw new Error("Fichier trop volumineux (200 Ko maximum)");
  text = text.replace(/^\uFEFF/, "");
  const first = text.split(/\r?\n/, 1)[0];
  const separator = first.includes(";") ? ";" : ",";
  const rows = []; let row = []; let cell = ""; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else if (!quoted && cell) throw new Error("Guillemets CSV invalides");
      else quoted = !quoted;
    } else if (!quoted && (c === separator || c === "\n" || c === "\r")) {
      row.push(cell); cell = "";
      if (c !== separator) { if (row.some((v) => v.trim())) rows.push(row); row = []; if (c === "\r" && text[i + 1] === "\n") i++; }
    } else cell += c;
  }
  if (quoted) throw new Error("Guillemets CSV non fermés");
  row.push(cell); if (row.some((v) => v.trim())) rows.push(row);
  const headers = rows.shift()?.map(key) || [];
  const required = ["panier", "produit", "quantite", "unite"];
  if (required.some((name) => !headers.includes(name)) || new Set(headers).size !== headers.length) throw new Error("Colonnes attendues : Panier ; Produit ; Quantité ; Unité");
  if (!rows.length || rows.length > 500) throw new Error("Le fichier doit contenir de 1 à 500 lignes");
  return rows.map((cells, index) => {
    if (cells.length !== headers.length) throw new Error(`Ligne ${index + 2} : nombre de colonnes incorrect`);
    const value = (name) => cells[headers.indexOf(name)]?.trim();
    const quantity = Number(value("quantite").replace(",", "."));
    if (!value("panier") || !value("produit") || !Number.isFinite(quantity) || quantity <= 0) throw new Error(`Ligne ${index + 2} : nom ou quantité invalide`);
    const priceColumn = headers.find((name) => ["prix unitaire", "prix/unite", "prix/kg"].includes(name));
    const priceText = priceColumn ? value(priceColumn) : undefined;
    const unitPrice = priceText === undefined || priceText === "" ? undefined : Number(priceText.replace(",", "."));
    return { name: value("panier"), product: value("produit"), quantity, unit: value("unite"), ...(headers.includes("reference") ? { sourceKey: value("reference") } : {}), ...(priceColumn ? { unitPrice } : {}) };
  });
}
function normalizeUnit(value) {
  const unit = key(value);
  if (["pce", "piece", "pieces"].includes(unit)) return "piece";
  if (["kg", "kilogramme", "kilogrammes"].includes(unit)) return "kg";
  return unit;
}
function importProductKey(row) { return JSON.stringify([key(row.product), normalizeUnit(row.unit)]); }
function matchingProducts(row, products, mappings) {
  const unit = normalizeUnit(row.unit);
  const mappingKey = importProductKey(row);
  if (Object.hasOwn(mappings, mappingKey) && mappings[mappingKey]) {
    const selected = products.filter((p) => p.id === mappings[mappingKey] && normalizeUnit(p.unit) === unit);
    if (selected.length !== 1) throw new Error(`Correspondance invalide : ${row.product} (${row.unit})`);
    return selected;
  }
  return products.filter((p) => (key(p.name) === key(row.product) || p.id === row.product) && normalizeUnit(p.unit) === unit);
}
function getUnresolvedImportProducts(rows, products, mappings = {}) {
  if (!mappings || typeof mappings !== "object" || Array.isArray(mappings)) throw new Error("Correspondances invalides");
  const unresolved = new Map();
  for (const row of rows) {
    if (matchingProducts(row, products, mappings).length !== 1) {
      const id = importProductKey(row);
      unresolved.set(id, { key: id, product: row.product, unit: normalizeUnit(row.unit) });
    }
  }
  return [...unresolved.values()];
}
function resolveBasketImport(rows, products, existing = [], mappings = {}) {
  if (!mappings || typeof mappings !== "object" || Array.isArray(mappings)) throw new Error("Correspondances invalides");
  const grouped = new Map();
  for (const row of rows) {
    const unit = normalizeUnit(row.unit);
    const matches = matchingProducts(row, products, mappings);
    if (matches.length !== 1) throw new Error(`Choisissez le produit du catalogue pour : ${row.product} (${row.unit})`);
    if (unit === "piece" && !Number.isInteger(row.quantity)) throw new Error(`Quantité entière requise : ${row.product}`);
    const id = key(row.name);
    if (existing.some((b) => key(b.name) === id)) throw new Error(`Panier déjà enregistré : ${row.name}`);
    const basket = grouped.get(id) || { name: row.name, active: true, items: [] };
    if (basket.items.some((item) => item.productId === matches[0].id)) throw new Error(`Produit en double dans ${row.name} : ${row.product}`);
    basket.items.push({ productId: matches[0].id, quantity: row.quantity });
    grouped.set(id, basket);
  }
  return [...grouped.values()];
}
module.exports = { parseBasketCsv, resolveBasketImport, getUnresolvedImportProducts, normalizeUnit };

function parseFileBasketCsv(text) {
  const { normalizeFileBasket, normalizeFileBasketKey } = require("./file-baskets");
  const rows = parseBasketCsv(text);
  const grouped = new Map();
  for (const row of rows) {
    if (row.unitPrice === undefined) throw new Error(`Prix unitaire manquant pour ${row.product}. Utilisez le CSV avec la colonne Prix unitaire.`);
    const sourceKey = row.sourceKey || normalizeFileBasketKey(row.name);
    const basket = grouped.get(sourceKey) || { name: row.name, sourceKey, items: [] };
    if (basket.name !== row.name) throw new Error("Une même référence doit désigner un seul panier");
    basket.items.push({ productName: row.product, quantity: row.quantity, unit: normalizeUnit(row.unit), unitPrice: row.unitPrice });
    grouped.set(sourceKey, basket);
  }
  const baskets = [...grouped.values()].map(normalizeFileBasket);
  if (new Set(baskets.map((b) => normalizeFileBasketKey(b.name))).size !== baskets.length) throw new Error("Deux références ne peuvent pas porter le même nom de panier");
  return baskets;
}
module.exports.parseFileBasketCsv = parseFileBasketCsv;
