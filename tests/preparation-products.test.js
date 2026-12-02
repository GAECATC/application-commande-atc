const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const preparation = require("../lib/preparation-products");
const { buildCrateSummary } = require("../lib/crate-summary");
const line = (productId, productName, quantity, unitPrice, unit = "kg") => ({ productId, productName, quantity, unitPrice, unit, category: "Légumes racines" });
const orders = [
  { id: "a", partnerId: "a", partnerName: "Client A", items: [line("file-item:prix1", "Carotte", 3, 3), line("file-item:prix2", "Carotte", 2, 4)], baskets: [] },
  { id: "b", partnerId: "b", partnerName: "Client B", items: [line("catalog-carotte", " carotte ", 10, 2.5), line("couleur", "Carotte couleur", 6, 4)], baskets: [] }
];

test("récolte : prix et identifiants distincts donnent une seule ligne de poids, sans changer les commandes", () => {
  const before = JSON.stringify(orders);
  const source = fs.readFileSync(require.resolve("../pages/api/summary.js"), "utf8").replace("export default async function handler", "async function handler");
  const context = vm.createContext({ require: (id) => id === "@/lib/preparation-products" ? preparation : {} });
  vm.runInContext(source + "\nthis.buildTotals = buildTotals;", context);
  const totals = context.buildTotals(orders);
  assert.equal(totals.length, 2);
  assert.equal(totals.find((row) => row.productName === "Carotte").quantity, 15);
  assert.equal(totals.find((row) => row.productName === "Carotte couleur").quantity, 6);
  assert.equal(JSON.stringify(orders), before);
  const crates = buildCrateSummary(orders);
  assert.equal(crates.find((row) => row.name === "Carotte").crateEquivalent, 1);
  assert.equal(crates.length, 2);
});

test("aucune fusion des unités, variétés, cultures ou produits approximativement similaires", () => {
  const rows = [line("a", "Carotte", 1, 1), line("b", "Carotte", 1, 1, "piece"), line("c", "Carotte couleur", 1, 1),
    line("d", "LS - Feuille de chene rouge", 1, 1, "piece"), line("e", "LPA - Feuille de chene rouge", 1, 1, "piece"),
    line("f", "PDT conservation jaune ottolia", 1, 1), line("g", "PDT conservation rouge désirée", 1, 1),
    line("h", "chou chinois", 1, 1), line("i", "Pak-choï", 1, 1)];
  assert.equal(preparation.groupPreparationTotals(rows).length, rows.length);
  assert.equal(preparation.preparationProductKey(line("x", "Échalote", 1, 3)), preparation.preparationProductKey(line("y", "Echalotte", 1, 4)));
  assert.equal(preparation.preparationProductKey(line("x", "Chou chinois", 1, 3)), preparation.preparationProductKey(line("y", "Choux chinois", 1, 4)));
});

test("matrice : une seule ligne par produit ; conserver les identifiants et tarifs quand une autre cellule change", () => {
  const matrix = preparation.buildOrderMatrix(orders);
  assert.equal(matrix.rows.length, 2);
  const carotte = matrix.rows.find((row) => row.name === "Carotte");
  assert.deepEqual(carotte.quantities, { a: 5, b: 10 });
  assert.equal(preparation.matrixQuantityIsEditable(carotte, "a"), false);
  assert.equal(preparation.matrixQuantityIsEditable(carotte, "b"), true);
  assert.equal(carotte.checkIds.b, "catalog-carotte-kg");
  assert.match(carotte.checkIds.a, /^preparation:/);
  const draft = Object.fromEntries(matrix.rows.map((row) => [JSON.stringify([row.id, "a"]), row.quantities.a || ""]));
  assert.deepEqual(preparation.buildMatrixOrderItems(matrix.rows, "a", draft), [
    { productId: "file-item:prix1", quantity: 3 }, { productId: "file-item:prix2", quantity: 2 }
  ]);
  draft[JSON.stringify([carotte.id, "a"])] = 6;
  assert.throws(() => preparation.buildMatrixOrderItems(matrix.rows, "a", draft), /plusieurs lignes tarifées/);
  assert.equal(preparation.buildMatrixOrderItems([carotte], "b", { [JSON.stringify([carotte.id, "b"])]: 12 })[0].productId, "catalog-carotte");
});

test("paniers : ne pas rajouter une quantité déjà présente sous une variante d'orthographe", () => {
  const source = fs.readFileSync(require.resolve("../pages/api/summary.js"), "utf8").replace("export default async function handler", "async function handler");
  const context = vm.createContext({ require: (id) => id === "@/lib/preparation-products" ? preparation : {} });
  vm.runInContext(source + "\nthis.complete = completeOrderFromBaskets; this.totals = buildTotals;", context);
  const order = { id: "a", total: 6, items: [line("catalog", "Echalotte", 2, 3)], baskets: [{ quantity: 2, items: [line("file-item:x", "Échalote", 1, 3)] }] };
  assert.equal(context.complete(order).items.length, 1);
  assert.equal(context.complete(order).total, 6);
  assert.equal(context.totals([order])[0].quantity, 2);
});

test("les coches des produits fusionnés restent stables après transfert des anciens identifiants", () => {
  const before = [{ ...orders[0], items: [line("mache-kg", "Mâche", 2, 3), line("mache-mesclum-kg", "mache", 3, 4)] }];
  const after = [{ ...before[0], items: before[0].items.map((item) => ({ ...item, productId: "mache-mesclum-kg", productName: "Mâche" })) }];
  assert.equal(preparation.groupPreparationTotals(before[0].items)[0].productId, preparation.groupPreparationTotals(after[0].items)[0].productId);
  const first = preparation.buildOrderMatrix(before).rows[0];
  const second = preparation.buildOrderMatrix(after).rows[0];
  assert.equal(first.id, second.id);
  assert.equal(first.checkIds.a, second.checkIds.a);
});
