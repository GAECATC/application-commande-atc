const { resolveProductCategory } = require("./product-categories");

// Ordre de préparation du tableau « Quantités par client » uniquement.
const MATRIX_CATEGORY_ORDER = [
  "Légumes racines",
  "Courges",
  "Choux",
  "Poireaux",
  "Aromates et condiments",
  "Légumes feuilles",
  "Produits transformés",
  "Légumes fruits",
  "Autres légumes",
  "Bières"
];

// Identité physique pour la préparation uniquement. Le prix et l'identifiant
// commercial restent sur les lignes de commande d'origine.
function normalizePreparationName(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[’']/g, " ").replace(/\s+/g, " ").trim()
    .replace(/^echalottes?$/, "echalote")
    .replace(/^mesclum$/, "mesclun")
    // Équivalence confirmée par l'utilisateur pour le catalogue ATC.
    .replace(/^choux chinois$/, "chou chinois");
}

function preparationProductKey(item) {
  const name = normalizePreparationName(item.productName ?? item.name);
  // Ni rapprochement approximatif, ni suppression des variétés, calibres,
  // conditionnements ou unités : carotte couleur et carotte restent distinctes.
  return JSON.stringify([name || `id:${item.productId ?? item.id}`, item.unit]);
}

function preparationProductName(item) {
  const name = normalizePreparationName(item.productName ?? item.name);
  return ({ echalote: "Échalote", mesclun: "Mesclun", "chou chinois": "Chou chinois" })[name] || (item.productName ?? item.name);
}

// Garder une identité de coche stable avant/après la fusion physique des fiches.
// Les anciennes coches d'une fiche isolée ne valident pas le total réuni.
const CATALOG_DUPLICATE_NAMES = new Set(["chicoree trevise", "mache", "poireaux", "mesclun", "chou chinois"]);
function hasMergedCatalogName(item) {
  return CATALOG_DUPLICATE_NAMES.has(normalizePreparationName(item.productName ?? item.name));
}

function groupPreparationTotals(totals) {
  const groups = new Map();
  for (const item of totals) {
    const key = preparationProductKey(item);
    const group = groups.get(key) || { ...item, productName: preparationProductName(item), quantity: 0, sourceProductIds: [] };
    group.quantity += Number(item.quantity);
    if (!group.sourceProductIds.includes(item.productId)) group.sourceProductIds.push(item.productId);
    if (group.category === "Composition des paniers" && item.category) group.category = item.category;
    groups.set(key, group);
  }
  return [...groups.values()].map((item) => ({ ...item,
    // Une ancienne coche d'un seul doublon ne doit pas valider le nouveau total.
    productId: item.sourceProductIds.length > 1 || hasMergedCatalogName(item) ? `preparation:${preparationProductKey(item)}` : item.productId,
    quantity: Math.round(item.quantity * 1000000) / 1000000 }))
    .sort((a, b) => String(a.category || "").localeCompare(String(b.category || "")) || a.productName.localeCompare(b.productName, "fr"));
}

function addSitePreparationTotals(totals, siteTotals = []) {
  if (!siteTotals.length) return totals;
  const byProduct = new Map(totals.map((item) => [preparationProductKey(item), item]));
  for (const item of siteTotals) {
    const key = preparationProductKey(item);
    const existing = byProduct.get(key);
    byProduct.set(key, existing
      ? { ...existing, quantity: Math.round((existing.quantity + item.quantity) * 1000000) / 1000000 }
      : { ...item, siteOnly: true });
  }
  return [...byProduct.values()].sort((a, b) => String(a.category || "").localeCompare(String(b.category || ""))
    || a.productName.localeCompare(b.productName, "fr"));
}

function buildOrderMatrix(orders) {
  const clients = new Map();
  const rows = new Map();
  const categoryByRow = new Map();
  for (const order of orders) {
    const clientId = order.partnerId || order.partnerName;
    clients.set(clientId, { id: clientId, name: order.partnerName });
    for (const item of order.items) {
      const key = preparationProductKey(item);
      const category = String(item.category || "").trim();
      const explicitCategory = MATRIX_CATEGORY_ORDER.includes(category);
      // Les paniers importés et les anciennes commandes peuvent avoir une
      // catégorie générique : retrouver alors la famille depuis le produit.
      if (!categoryByRow.has(key) || (explicitCategory && !categoryByRow.get(key).explicit)) {
        const family = resolveProductCategory({ name: item.productName ?? item.name, category: explicitCategory ? category : undefined });
        const rank = MATRIX_CATEGORY_ORDER.indexOf(family);
        categoryByRow.set(key, { rank: rank === -1 ? MATRIX_CATEGORY_ORDER.indexOf("Autres légumes") : rank, explicit: explicitCategory });
      }
      const row = rows.get(key) || { id: key, productId: item.productId, name: preparationProductName(item), unit: item.unit, quantities: {}, sources: {} };
      row.quantities[clientId] = (row.quantities[clientId] || 0) + Number(item.quantity || 0);
      row.sources[clientId] ||= {};
      row.sources[clientId][item.productId] = (row.sources[clientId][item.productId] || 0) + Number(item.quantity || 0);
      rows.set(key, row);
    }
  }
  return {
    clients: [...clients.values()].sort((a, b) => a.name.localeCompare(b.name, "fr", { sensitivity: "base", numeric: true })),
    rows: [...rows.values()]
      .sort((a, b) => categoryByRow.get(a.id).rank - categoryByRow.get(b.id).rank
        || a.name.localeCompare(b.name, "fr", { sensitivity: "base", numeric: true }))
      .map((row) => {
        const sourceIds = new Set(Object.values(row.sources).flatMap((sources) => Object.keys(sources)));
        const mergedCatalog = hasMergedCatalogName(row);
        const id = sourceIds.size === 1 && !mergedCatalog ? `${row.productId || row.name}-${row.unit}` : `preparation:${row.id}`;
        return { ...row, id,
          checkIds: Object.fromEntries(Object.entries(row.sources).map(([clientId, sources]) => {
            const ids = Object.keys(sources);
            return [clientId, ids.length === 1 && !mergedCatalog ? `${ids[0]}-${row.unit}` : id];
          })),
          quantities: Object.fromEntries(Object.entries(row.quantities).map(([clientId, quantity]) => [clientId, Math.round(quantity * 1000000) / 1000000]))
        };
      })
  };
}

function matrixQuantityIsEditable(row, clientId) {
  return Object.keys(row.sources[clientId] || {}).length <= 1;
}

function buildMatrixOrderItems(rows, clientId, draft) {
  return rows.flatMap((row) => {
    const quantity = Number(draft[JSON.stringify([row.id, clientId])] || 0);
    if (!Number.isFinite(quantity) || quantity < 0 || (row.unit === "piece" && !Number.isInteger(quantity))) throw new Error(`Quantité invalide : ${row.name}`);
    const sources = Object.entries(row.sources[clientId] || {});
    if (sources.length > 1) {
      // Une quantité agrégée n'indique pas quelle ligne et quel tarif modifier.
      // Les autres cellules restent modifiables sans perdre ces lignes.
      if (quantity !== Number(row.quantities[clientId] || 0)) throw new Error(`Modifiez « ${row.name} » depuis le détail de la commande : plusieurs lignes tarifées sont regroupées.`);
      return sources.map(([productId, originalQuantity]) => ({ productId, quantity: originalQuantity }));
    }
    return quantity > 0 ? [{ productId: sources[0]?.[0] || row.productId, quantity }] : [];
  });
}

module.exports = { normalizePreparationName, preparationProductKey, preparationProductName, groupPreparationTotals, addSitePreparationTotals, buildOrderMatrix, matrixQuantityIsEditable, buildMatrixOrderItems };
