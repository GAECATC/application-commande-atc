const test = require("node:test");
const assert = require("node:assert/strict");
const { buildSiteOrders, parseMappings } = require("../lib/prestashop-site-orders");
const { addSitePreparationTotals } = require("../lib/preparation-products");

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
  assert.deepEqual(thursday.matrix.rows.find((item) => item.name === "Carotte 500 g").quantities, { 1: 5 });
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
  assert.equal(result.groups[0].orderedTotals[0].quantity, 6);
  assert.deepEqual(result.groups[0].totals, []);
  assert.deepEqual(result.reviews.map((entry) => entry.reference), ["A", "B", "C"]);
});

test("les retraits passés déjà payés sortent du récapitulatif sans alerte", () => {
  const past = { ...row, pickupDate: "2026-12-14" };
  const result = snapshot([past]);
  assert.deepEqual(result.reviews, []);
  assert.deepEqual(result.groups, []);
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
