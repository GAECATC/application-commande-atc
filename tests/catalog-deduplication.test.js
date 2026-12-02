const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { planCatalogDeduplication, VERIFIED_MERGES } = require("../lib/catalog-deduplication");
const merge = VERIFIED_MERGES[0];

test("la référence de mâche conservée est l'identifiant historique réel du catalogue", () => {
  const seed = JSON.parse(fs.readFileSync(require.resolve("../data/seed.json"), "utf8"));
  const historical = seed.products.find((product) => product.name === "mache/mesclum");
  assert.ok(historical);
  const planned = VERIFIED_MERGES.find((item) => item.name === "Mâche");
  assert.equal(planned.keep, historical.id);
  assert.equal(historical.unit, "kg");
});

const snapshot = () => ({
  products: [{ id: merge.keep, name: "chicorée trévise", unit: "kg", category: "Légumes feuilles", stock: "0.00", active: 0 }, { id: merge.remove, name: "Chicorée trévise", unit: "kg", category: "Légumes feuilles", stock: "0.00", active: 1 }],
  product_prices: [{ product_id: merge.keep, price_list_id: "mercuriale", price: "3.3500", listed: 1 }, { product_id: merge.keep, price_list_id: "epicerie", price: "0.0000", listed: 0 }, { product_id: merge.remove, price_list_id: "epicerie", price: "3.6784", listed: 1 }],
  partners: [{ id: "client", price_list_id: "epicerie" }],
  product_allocations: [{ delivery_date: "1900-01-01", partner_id: "client", product_id: merge.keep, quantity: "0.00", visible: 0 }, { delivery_date: "1900-01-01", partner_id: "client", product_id: merge.remove, quantity: "18.00", visible: 1 }],
  basket_template_items: [{ basket_id: "b", product_id: merge.remove, quantity: "2.50", sort_order: 0 }],
  basket_templates: [{ id: "b", file_composition: null }],
  orders: [{ id: "active", status: "active" }, { id: "archive", status: "validated" }],
  order_items: [{ id: "a", order_id: "active", product_id: merge.remove, product_name: "Ancienne dénomination", quantity: "2.50", unit_price: "3.1234" }, { id: "h", order_id: "archive", product_id: merge.remove, product_name: "Nom historique", quantity: "3.00", unit_price: "2.5000" }]
});

test("fusion : chaque grille garde son prix, la disponibilité suit la grille du client et l'historique reste intact", () => {
  const before = snapshot();
  const original = JSON.stringify(before);
  const plan = planCatalogDeduplication(before, [merge]);
  assert.deepEqual(plan.conflicts, []);
  assert.equal(JSON.stringify(before), original);
  assert.ok(plan.operations.some((op) => op.table === "products" && op.before?.id === merge.remove && op.after === null));
  const price = plan.operations.find((op) => op.table === "product_prices" && op.after?.price_list_id === "epicerie");
  assert.equal(price.after.price, "3.6784");
  assert.equal(price.after.listed, 1);
  assert.ok(!plan.operations.some((op) => op.table === "product_prices" && op.before?.price_list_id === "mercuriale"));
  const allocation = plan.operations.find((op) => op.table === "product_allocations" && op.after);
  assert.equal(allocation.after.quantity, "18.00");
  const item = plan.operations.find((op) => op.table === "order_items");
  assert.deepEqual(item.after, { ...before.order_items[0], product_id: merge.keep });
  assert.ok(!plan.operations.some((op) => op.before?.id === "h"));
  assert.equal(plan.operations.find((op) => op.table === "basket_template_items" && op.after)?.after.quantity, "2.50");
});

test("un conflit de tarif, de stock, d'unité ou de commande active bloque tout le lot", () => {
  for (const change of [
    (s) => { s.product_prices[1].price = "9.0000"; s.product_prices[1].listed = 1; },
    (s) => { s.products[1].stock = "10.00"; },
    (s) => { s.products[1].unit = "piece"; },
    (s) => { s.order_items.push({ ...s.order_items[0], id: "double", product_id: merge.keep }); }
  ]) {
    const data = snapshot(); change(data);
    const plan = planCatalogDeduplication(data, [merge]);
    assert.ok(plan.conflicts.length);
    assert.equal(plan.operations.length, 0);
  }
});

test("disponibilités contradictoires sans grille pour départager : aucune somme ni choix arbitraire", () => {
  const data = snapshot(); data.partners[0].price_list_id = "inconnue";
  assert.match(planCatalogDeduplication(data, [merge]).conflicts.join(" "), /disponibilités contradictoires/);
});

test("une ancienne allocation hors grille ne peut pas masquer la disponibilité du produit conservé", () => {
  const data = snapshot();
  data.partners[0].price_list_id = "mercuriale";
  data.product_allocations = [data.product_allocations[1]];
  data.product_allocations[0].visible = 0;
  const plan = planCatalogDeduplication(data, [merge]);
  assert.equal(plan.operations.length, 0);
  assert.match(plan.conflicts.join(" "), /disponibilité effective changerait/);
});

test("chou chinois confirmé : une seule fiche sans changement d'unité ou de prix par grille", () => {
  const confirmed = VERIFIED_MERGES.find((row) => row.name === "Chou chinois");
  const data = snapshot();
  for (const table of Object.values(data)) for (const row of table) {
    for (const key of ["id", "product_id"]) {
      if (row[key] === merge.keep) row[key] = confirmed.keep;
      if (row[key] === merge.remove) row[key] = confirmed.remove;
    }
  }
  data.products[0].name = "chou chinois";
  data.products[1].name = "Choux chinois";
  data.products[0].category = data.products[1].category = "Choux";
  const plan = planCatalogDeduplication(data, [confirmed]);
  assert.deepEqual(plan.conflicts, []);
  assert.equal(plan.merges.length, 1);
  assert.ok(plan.operations.some((op) => op.after?.id === confirmed.keep && op.after.name === "Chou chinois"));
});

test("le plan refuse un faux doublon tel que pak-choï / chou chinois", () => {
  const data = snapshot(); data.products[1].name = "Pak-choï";
  assert.equal(planCatalogDeduplication(data, [merge]).operations.length, 0);
  data.products[0].name = "Pak-choï";
  assert.equal(planCatalogDeduplication(data, [merge]).operations.length, 0);
});

test("les quantités des deux lignes d'un modèle de panier sont additionnées sans perte", () => {
  const data = snapshot(); data.basket_template_items.push({ basket_id: "b", product_id: merge.keep, quantity: "1.25", sort_order: 1 });
  const plan = planCatalogDeduplication(data, [merge]);
  assert.equal(plan.operations.find((op) => op.table === "basket_template_items" && op.after)?.after.quantity, "3.75");
});

test("l'API refuse de recréer une fiche équivalente, même dans une autre grille, avant toute écriture", async () => {
  let written = false;
  const mocks = {
    "@/lib/db": { getProducts: async () => [{ id: "trevise", name: "Chicorée trévise", unit: "kg" }], upsertProduct: async () => { written = true; } },
    "@/lib/auth": { requireAdmin: () => true }, "@/lib/schedule": {}, "@/lib/availability-products": {},
    "@/lib/preparation-products": require("../lib/preparation-products")
  };
  const source = fs.readFileSync(require.resolve("../pages/api/products.js"), "utf8").replace("export default async function handler", "async function handler");
  const context = vm.createContext({ require: (id) => mocks[id] });
  vm.runInContext(source + "\nthis.handler = handler;", context);
  const result = {};
  await context.handler({ method: "POST", body: { id: "autre", name: " chicoree TREVISE ", unit: "kg", priceListId: "nouvelle", price: 4 } }, {
    status(code) { result.status = code; return this; }, json(data) { result.data = data; }
  });
  assert.equal(result.status, 409);
  assert.equal(result.data.existingProductId, "trevise");
  assert.equal(written, false);
});

test("script : sauvegarde altérée bloque toute écriture ; ordre SQL compatible avec les clés étrangères", async () => {
  const realFs = require("node:fs/promises");
  const realPath = require("node:path");
  const root = await realFs.mkdtemp(realPath.join(require("node:os").tmpdir(), "atc-dedup-"));
  const source = fs.readFileSync(require.resolve("../scripts/deduplicate-catalog.js"), "utf8");
  const context = vm.createContext({ require: (id) => ({
    "node:fs/promises": { mkdir: async () => {}, writeFile: async () => {}, readFile: async () => JSON.stringify({ checksum: "invalide", payload: "{}" }) },
    "node:path": realPath, "node:crypto": require("node:crypto"), "mysql2/promise": {}, "@next/env": {}, "../lib/catalog-deduplication": require("../lib/catalog-deduplication")
  })[id], module: { exports: {} }, process: { cwd: () => root }, structuredClone, console });
  vm.runInContext(source, context);
  await assert.rejects(context.module.exports.saveVerifiedBackup([], "hash"), /Sauvegarde non vérifiée/);
  const sql = [];
  await context.module.exports.writeOperations({ execute: async (query) => { sql.push(query); return [{ affectedRows: 1 }]; } }, [
    { table: "products", before: { id: "old", name: "Ancien" }, after: null },
    { table: "product_prices", before: { product_id: "old", price_list_id: "a" }, after: null },
    { table: "product_prices", before: null, after: { product_id: "keep", price_list_id: "a", price: "3.00", listed: 1 } }
  ]);
  assert.match(sql[0], /INSERT INTO `product_prices`/);
  assert.match(sql.at(-1), /DELETE FROM `products`/);
  assert.ok(!sql.some((s) => /ALTER|CREATE|TRUNCATE/.test(s)));
  const { fingerprint, expectedTables } = context.module.exports;
  const data = snapshot();
  const plan = planCatalogDeduplication(data, [merge]);
  const after = expectedTables(data, plan.operations);
  assert.equal(planCatalogDeduplication(after, [merge]).operations.length, 0);
  assert.notEqual(fingerprint(after), fingerprint(data));
  const changed = structuredClone(after);
  changed.order_items.push({ id: "commande-apres-fusion" });
  assert.notEqual(fingerprint(after), fingerprint(changed));
  await realFs.rmdir(root);
});
