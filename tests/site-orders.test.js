const test = require("node:test");
const assert = require("node:assert/strict");
const { buildSiteOrders, parseMappings } = require("../lib/prestashop-site-orders");
const { addSitePreparationTotals } = require("../lib/preparation-products");
const fs = require("node:fs");
const vm = require("node:vm");

const pickupDate = "2026-12-17";
const products = [
  { id: "carotte", name: "Carotte", unit: "kg", category: "Légumes racines" },
  { id: "laitue", name: "Laitue", unit: "piece", category: "Légumes feuilles" }
];
const mappings = parseMappings(JSON.stringify({
  "10:2": { productId: "carotte", unit: "kg", quantityFactor: 0.5 },
  "11:0": { productId: "laitue", unit: "piece", quantityFactor: 1 },
  "99:0": null
}));
const row = {
  orderId: 1, reference: "A", updatedAt: "2026-12-16 10:00:00", amount: "9.90", currencyCode: "EUR",
  customerId: 1, customerName: "Client Alpha", storeId: 1, pickupDate, pickupTime: "16:30:00",
  lineId: 1, productId: 10, variantId: 2, name: "Carotte 500 g", quantity: 3, refunded: 0, returned: 0
};
const snapshot = (rows) => buildSiteOrders(rows, {
  mappings, products, today: "2026-12-15"
});

test("les quantités sont converties par déclinaison, regroupées par date et détaillées par client", () => {
  const result = snapshot([
    row, row,
    { ...row, orderId: 2, lineId: 2, reference: "B", amount: "2.45", quantity: 2 },
    { ...row, orderId: 3, lineId: 3, reference: "C", customerId: 2, customerName: "Client Bravo",
      productId: 11, variantId: 0, name: "Laitue", quantity: 2, amount: "2.16" },
    { ...row, orderId: 4, lineId: 4, reference: "D", pickupDate: "2026-12-21" }
  ]);
  assert.deepEqual(result.reviews, []);
  const [thursday, monday] = result.groups;
  assert.equal(thursday.preparationDate, pickupDate);
  assert.equal(thursday.count, 3);
  assert.equal(thursday.total, 14.51);
  assert.equal(thursday.totals.find((item) => item.productId === "carotte").quantity, 2.5);
  assert.deepEqual(thursday.matrix.clients, [{ id: "1", name: "Client Alpha" }, { id: "2", name: "Client Bravo" }]);
  const carrots = thursday.matrix.rows.find((item) => item.name === "Carotte 500 g");
  assert.equal(carrots.unit, "g");
  assert.deepEqual(carrots.quantities, { 1: 2500 });
  assert.equal(monday.preparationDate, "2026-12-21");
  assert.equal(monday.count, 1);
});

test("les retraits en cours sont lus pour chaque point et chaque créneau, sans compter les références exclues", () => {
  const result = snapshot([
    row,
    { ...row, lineId: 2, productId: 99, variantId: 0, quantity: 4, name: "Bière" },
    { ...row, orderId: 2, lineId: 3, storeId: 9 },
    { ...row, orderId: 3, lineId: 4, reference: "JOUR", pickupDate: "2026-12-15" },
    { ...row, orderId: 4, lineId: 5, pickupTime: "09:30:00" }
  ]);
  assert.equal(result.groups[0].preparationDate, "2026-12-15");
  assert.equal(result.groups[0].count, 1);
  assert.equal(result.groups[1].count, 3);
  assert.equal(result.groups[1].total, 29.7);
  assert.equal(result.groups[1].totals.length, 1);
  assert.equal(result.groups[1].totals[0].quantity, 4.5);
  assert.equal(result.groups[1].orderedTotals.find((item) => item.productName === "Bière").quantity, 4);
});

test("un retrait reprogrammé change de date à la lecture suivante et une commande honorée sort du tableau", () => {
  const first = snapshot([row, { ...row, orderId: 2, lineId: 2, reference: "B" }]);
  const next = snapshot([{ ...row, storeId: 10, pickupDate: "2026-12-23", pickupTime: "10:00:00" }]);
  assert.equal(first.groups[0].count, 2);
  assert.equal(next.groups[0].preparationDate, "2026-12-23");
  assert.equal(next.groups[0].count, 1);
  assert.equal(next.groups[0].totals[0].quantity, 1.5);
});

test("une conversion inconnue laisse la commande visible sans gonfler les quantités à préparer", () => {
  const result = snapshot([
    row, { ...row, lineId: 2, variantId: 500 },
    { ...row, orderId: 2, lineId: 3, reference: "B", refunded: 1 },
    { ...row, orderId: 3, lineId: 4, reference: "C" },
    { ...row, orderId: 3, lineId: 4, reference: "C", pickupTime: "17:00:00" }
  ]);
  assert.equal(result.groups[0].count, 1);
  assert.equal(result.groups[0].total, 9.9);
  assert.equal(result.groups[0].orderedTotals.find((item) => item.unit === "g").quantity, 1500);
  assert.equal(result.groups[0].orderedTotals.find((item) => item.unit === "unite").quantity, 3);
  assert.deepEqual(result.groups[0].totals, []);
  assert.deepEqual(result.reviews.map((entry) => entry.reference), ["A", "B", "C"]);
});

test("les retraits passés déjà payés sortent du récapitulatif sans alerte", () => {
  const past = { ...row, pickupDate: "2026-12-14" };
  const result = snapshot([past]);
  assert.deepEqual(result.reviews, []);
  assert.deepEqual(result.groups, []);
});

test("les neuf commandes réaffichées aujourd’hui conservent leurs montants et quantités sans double comptage", () => {
  const amounts = ["11.10", "10.80", "23.40", "14.60", "46.30", "15.80", "41.10", "42.70", "17.00"];
  const restored = amounts.map((amount, index) => ({
    ...row, orderId: 105 - index, lineId: index + 1, reference: `R${index}`, amount
  }));
  const before = JSON.stringify(restored);
  const preparationOverrides = Object.fromEntries(restored.map((order) => [order.orderId, "2026-12-18"]));
  const result = buildSiteOrders([...restored, restored[0], { ...row, orderId: 96, lineId: 12 }], {
    mappings, products, today: "2026-12-18", preparationOverrides
  });
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0].preparationDate, "2026-12-18");
  assert.equal(result.groups[0].count, 9);
  assert.equal(result.groups[0].total, 222.8);
  assert.equal(result.groups[0].totals[0].quantity, 13.5);
  assert.deepEqual(result.reviews, []);
  assert.equal(JSON.stringify(restored), before);
  const tomorrow = buildSiteOrders(restored, { mappings, products, today: "2026-12-19", preparationOverrides });
  assert.deepEqual(tomorrow.groups, []);
});

test("les neuf conditionnements confirmés par Achraf valent chacun un kilo", () => {
  const configuration = require("../data/prestashop-product-map.json");
  const catalog = require("../data/seed.json").products;
  const approved = parseMappings(JSON.stringify(configuration));
  const keys = ["6:0", "11:0", "34:0", "37:0", "54:0", "56:0", "57:0", "103:0", "99:0"];
  const rows = keys.map((key, index) => {
    const [productId, variantId] = key.split(":").map(Number);
    return { ...row, lineId: index + 1, productId, variantId, quantity: 1, name: key };
  });
  const result = buildSiteOrders(rows, { mappings: approved, products: catalog, today: "2026-12-15" });
  assert.deepEqual(result.reviews, []);
  assert.equal(result.groups[0].totals.reduce((sum, item) => sum + item.quantity, 0), 9);
  for (const key of keys) {
    assert.equal(configuration[key].quantityFactor, 1);
    assert.equal(configuration[key].unit, "kg");
  }
  assert.ok(result.groups[0].orderedTotals.every((item) => item.unit === "kg" && item.quantity === 1));
});

test("l’ajout au total général respecte l’unité et conserve les identifiants des coches existantes", () => {
  const pro = [{ productId: "ancien-id", productName: "Carotte", unit: "kg", quantity: 4 }];
  const site = [{ productId: "carotte", productName: "carotte", unit: "kg", quantity: 1.5 },
    { productId: "carotte-piece", productName: "Carotte", unit: "piece", quantity: 3 }];
  const totals = addSitePreparationTotals(pro, site);
  assert.deepEqual(totals.find((item) => item.unit === "kg"), { ...pro[0], quantity: 5.5 });
  assert.deepEqual(totals.find((item) => item.unit === "piece"), { ...site[1], siteOnly: true });
  assert.equal(pro[0].quantity, 4);
});

test("les coches site sont renvoyées pour une date sans commande professionnelle", async () => {
  const source = fs.readFileSync(require.resolve("../pages/api/site-orders"), "utf8")
    .replace("export default async function handler", "async function handler");
  const key = "site:client:carotte-kg:client";
  const context = vm.createContext({ require: (id) => ({
    "@/lib/auth": { requireAdmin: () => true },
    "@/lib/prestashop-site-orders": { getSiteOrders: async () => ({ status: "connected", groups: [{ preparationDate: pickupDate }] }) },
    "@/lib/db": { getPreparationChecks: async (date) => {
      assert.equal(date, pickupDate);
      return [key, "client:carotte-kg:pro"];
    } }
  })[id] });
  vm.runInContext(source + "\nthis.handler = handler;", context);
  let payload;
  const res = { setHeader() {}, status(code) { assert.equal(code, 200); return this; }, json(value) { payload = value; } };
  await context.handler({ method: "GET" }, res);
  assert.equal(payload.groups[0].checkedKeys.length, 1);
  assert.equal(payload.groups[0].checkedKeys[0], key);
});

test("valider la préparation professionnelle conserve les coches site déjà enregistrées en JSON", async () => {
  const source = fs.readFileSync(require.resolve("../lib/db"), "utf8");
  const clear = source.slice(source.indexOf("async function clearPreparationChecks("), source.indexOf("\nmodule.exports =", source.indexOf("async function clearPreparationChecks(")));
  const site = { deliveryDate: pickupDate, itemKey: "site:client:carotte-kg:client" };
  const later = { deliveryDate: "2026-12-21", itemKey: "client:carotte-kg:pro" };
  const db = { preparationChecklist: [site, { deliveryDate: pickupDate, itemKey: "client:carotte-kg:pro" }, later] };
  let saved;
  const context = vm.createContext({
    hasMySql: () => false, hasSupabase: () => false, readLocal: async () => db,
    writeLocal: async (value) => { saved = value; }
  });
  vm.runInContext(clear + "\nthis.clear = clearPreparationChecks;", context);
  await context.clear(pickupDate);
  assert.deepEqual(saved.preparationChecklist, [site, later]);
});
