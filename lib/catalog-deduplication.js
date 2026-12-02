const { normalizePreparationName } = require("./preparation-products");

// Couples contrôlés dans le catalogue ATC. Aucun rapprochement approximatif.
const VERIFIED_MERGES = [
  { keep: "chicoree-de-trevise-kg", remove: "chicoree-trevise-kg", name: "Chicorée trévise" },
  { keep: "mache-mesclum-kg", remove: "mache-kg", name: "Mâche" },
  { keep: "poireau-kg", remove: "poireaux-kg", name: "Poireaux" },
  { keep: "mesclum", remove: "mesclum-kg", name: "Mesclun" },
  // Malgré l'ancien identifiant pak-choï, l'utilisateur confirme qu'il s'agit
  // du même chou chinois (2 décembre 2026). Les autres variétés restent séparées.
  { keep: "chou-chinois-pak-choi-kg", remove: "choux-chinois-kg", name: "Chou chinois" }
];

const TABLE_KEYS = {
  products: ["id"], product_prices: ["price_list_id", "product_id"],
  product_allocations: ["delivery_date", "partner_id", "product_id"],
  basket_template_items: ["basket_id", "product_id"], order_items: ["id"]
};

function rowKey(table, row) { return JSON.stringify(TABLE_KEYS[table].map((key) => row[key])); }
function listed(row) { return Boolean(Number(row?.listed || 0)); }
function sameNumber(a, b) { return Number(a) === Number(b); }

function availabilityConflicts(before, after, merges) {
  const conflicts = [];
  // Chaque jeu de disponibilités daté doit conserver sa valeur effective.
  // Leurs dates ne changent pas : l'héritage habituel/livraison reste donc identique.
  for (const partner of before.partners) {
    const dates = new Set(before.product_allocations.filter((row) => row.partner_id === partner.id).map((row) => String(row.delivery_date)));
    dates.add("1900-01-01");
    for (const merge of merges) {
      const members = before.products.filter((row) => [merge.keep, merge.remove].includes(row.id)
        && listed(before.product_prices.find((price) => price.product_id === row.id && price.price_list_id === partner.price_list_id)));
      if (!members.length) continue;
      const target = after.products.find((row) => row.id === merge.keep);
      if (!target) continue;
      const state = (tables, product, date) => {
        const rows = tables.product_allocations.filter((row) => row.partner_id === partner.id && String(row.delivery_date) === date);
        const row = rows.find((entry) => entry.product_id === product.id);
        return JSON.stringify([row ? Boolean(Number(row.visible)) : true, row ? Number(row.quantity) : rows.length ? 0 : Number(product.stock)]);
      };
      for (const date of dates) {
        const states = new Set(members.map((member) => state(before, member, date)));
        if (states.size !== 1 || !states.has(state(after, target, date))) conflicts.push(`${merge.name} : la disponibilité effective changerait pour un client le ${date}`);
      }
    }
  }
  return conflicts;
}

function planCatalogDeduplication(tables, merges = VERIFIED_MERGES) {
  const after = structuredClone(tables);
  const conflicts = [];
  const applied = [];
  const activeOrders = new Set(tables.orders.filter((row) => row.status === "active").map((row) => row.id));
  const partnerLists = new Map(tables.partners.map((row) => [row.id, row.price_list_id]));
  for (const merge of merges) {
    const source = after.products.find((row) => row.id === merge.remove);
    const target = after.products.find((row) => row.id === merge.keep);
    if (!source && target) continue; // Réexécution sans effet.
    if (!source || !target || source.unit !== target.unit || source.category !== target.category
      || normalizePreparationName(source.name) !== normalizePreparationName(target.name)
      || normalizePreparationName(source.name) !== normalizePreparationName(merge.name)) {
      conflicts.push(`${merge.name} : produits absents, unités ou dénominations incompatibles`); continue;
    }
    if (!sameNumber(source.stock, target.stock)) { conflicts.push(`${merge.name} : stocks différents`); continue; }
    for (const template of after.basket_templates) {
      if (template.file_composition && String(template.file_composition).includes(merge.remove)) conflicts.push(`${merge.name} : composition de fichier à examiner`);
    }
    for (const orderId of activeOrders) {
      const items = after.order_items.filter((item) => item.order_id === orderId);
      if (items.some((item) => item.product_id === merge.remove) && items.some((item) => item.product_id === merge.keep)) conflicts.push(`${merge.name} : une commande active utilise déjà les deux identifiants`);
    }
    for (const price of after.product_prices.filter((row) => row.product_id === merge.remove)) {
      const existing = after.product_prices.find((row) => row.product_id === merge.keep && row.price_list_id === price.price_list_id);
      if (!existing) after.product_prices.push({ ...price, product_id: merge.keep });
      else if (sameNumber(price.price, existing.price)) existing.listed = listed(existing) || listed(price) ? 1 : 0;
      else if (!listed(existing) && Number(existing.price) === 0) Object.assign(existing, { price: price.price, listed: price.listed });
      else if (!listed(price) && Number(price.price) === 0) { /* ancien zéro de remplissage : conserver le tarif */ }
      else conflicts.push(`${merge.name} : tarifs différents dans ${price.price_list_id}`);
    }
    for (const allocation of after.product_allocations.filter((row) => row.product_id === merge.remove)) {
      const existing = after.product_allocations.find((row) => row.product_id === merge.keep && row.partner_id === allocation.partner_id && String(row.delivery_date) === String(allocation.delivery_date));
      if (!existing) after.product_allocations.push({ ...allocation, product_id: merge.keep });
      else if (!sameNumber(existing.quantity, allocation.quantity) || Number(existing.visible) !== Number(allocation.visible)) {
        // Les deux anciens produits appartenaient souvent à des grilles différentes.
        // Conserver la disponibilité du produit de la grille du client, sans somme.
        const priceListId = partnerLists.get(allocation.partner_id);
        const isListed = (id) => listed(tables.product_prices.find((row) => row.product_id === id && row.price_list_id === priceListId));
        if (isListed(merge.remove) && !isListed(merge.keep)) Object.assign(existing, { quantity: allocation.quantity, visible: allocation.visible });
        else if (!(isListed(merge.keep) && !isListed(merge.remove))) conflicts.push(`${merge.name} : disponibilités contradictoires pour un client le ${allocation.delivery_date}`);
      }
    }
    for (const item of after.basket_template_items.filter((row) => row.product_id === merge.remove)) {
      const existing = after.basket_template_items.find((row) => row.product_id === merge.keep && row.basket_id === item.basket_id);
      if (!existing) after.basket_template_items.push({ ...item, product_id: merge.keep });
      else {
        const quantity = Math.round((Number(existing.quantity) + Number(item.quantity)) * 100) / 100;
        if (!Number.isFinite(quantity) || quantity <= 0 || quantity >= 100000000) conflicts.push(`${merge.name} : quantité de panier invalide`);
        else existing.quantity = quantity.toFixed(2);
      }
    }
    // Changer uniquement la référence des commandes actives : nom, prix, poids,
    // montant et commandes archivées sont conservés à l'identique.
    for (const item of after.order_items.filter((row) => activeOrders.has(row.order_id))) {
      if (item.product_id === merge.remove) item.product_id = merge.keep;
      else if (item.category === "__basket_item__") {
        const parts = String(item.product_id).split(":");
        if (parts.length >= 4 && decodeURIComponent(parts.slice(3).join(":")) === merge.remove) {
          item.product_id = `${parts.slice(0, 3).join(":")}:${encodeURIComponent(merge.keep)}`;
        }
      }
    }
    for (const table of ["product_prices", "product_allocations", "basket_template_items"]) after[table] = after[table].filter((row) => row.product_id !== merge.remove);
    after.products = after.products.filter((row) => row.id !== merge.remove);
    target.name = merge.name;
    target.active = Number(Boolean(Number(target.active) || Number(source.active)));
    applied.push(merge);
  }
  conflicts.push(...availabilityConflicts(tables, after, applied));
  const operations = [];
  for (const table of Object.keys(TABLE_KEYS)) {
    const beforeByKey = new Map(tables[table].map((row) => [rowKey(table, row), row]));
    const afterByKey = new Map(after[table].map((row) => [rowKey(table, row), row]));
    for (const key of new Set([...beforeByKey.keys(), ...afterByKey.keys()])) {
      const before = beforeByKey.get(key) || null;
      const next = afterByKey.get(key) || null;
      if (JSON.stringify(before) !== JSON.stringify(next)) operations.push({ table, before, after: next });
    }
  }
  return { merges: applied, conflicts, operations: conflicts.length ? [] : operations };
}

module.exports = { VERIFIED_MERGES, TABLE_KEYS, rowKey, planCatalogDeduplication };
