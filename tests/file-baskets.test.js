const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const { parseFileBasketCsv } = require("../lib/basket-import");
const { normalizeFileBasket } = require("../lib/file-baskets");
const csv = fs.readFileSync(require.resolve("../public/modeles/compositions-paniers.csv"), "utf8");
const baskets = parseFileBasketCsv(csv);
const partner = { id: "panier-etudiant", name: "Panier étudiant", active: true, priceListId: "etudiant" };
function moduleInVm(relative, overrides = {}, extra = {}) {
  const file = require.resolve(relative); const local = createRequire(file);
  const context = vm.createContext({ ...extra, module: { exports: {} }, process: { env: {}, cwd: () => "/test" }, require: (id) => Object.hasOwn(overrides, id) ? overrides[id] : local(id) });
  vm.runInContext(fs.readFileSync(file, "utf8"), context);
  return { context, db: context.module.exports };
}
function jsonStorage() {
  const fixture = { data: { partners: [partner], products: [], basketTemplates: [], basketTemplateItems: [], orders: [], orderItems: [] } };
  const loaded = moduleInVm("../lib/db", { "./mysql-db": { hasMySql: () => false } }, { fixture });
  vm.runInContext('readLocal = async () => fixture.data; writeLocal = async (value) => { fixture.data = value; }; getPartners = async () => fixture.data.partners; getProducts = async () => fixture.data.products;', loaded.context);
  return { ...loaded, fixture };
}
async function apiRequest(overrides, body, admin = true) {
  const source = fs.readFileSync(require.resolve("../pages/api/basket-import.js"), "utf8").replace("export default async function handler", "async function handler");
  const calls = [];
  const mocks = { "@/lib/auth": { requireAdmin: (_req, res) => { if (!admin) res.status(401).json({ error: "refusé" }); return admin; } }, "@/lib/db": { getPartners: async () => [partner], getBasketTemplates: async () => [], saveFileBasketTemplates: async (args) => { calls.push(args); return args.baskets; }, ...overrides }, "@/lib/basket-import": require("../lib/basket-import"), "@/lib/basket-clients": require("../lib/basket-clients") };
  const context = vm.createContext({ require: (id) => mocks[id] });
  vm.runInContext(`${source}\nthis.handler = handler;`, context);
  const result = {};
  await context.handler({ method: "POST", body: { partnerId: partner.id, csv, action: "preview", ...body } }, { setHeader() {}, status(code) { result.status = code; return this; }, json(data) { result.data = data; } });
  return { ...result, calls };
}

test("CSV Alex : deux compositions, noms conservés, prix par panier 7,018 et 7,04 euros", () => {
  assert.equal(baskets.length, 2);
  assert.equal(baskets[0].items[0].productName, "Pomme de terre");
  assert.ok(Math.abs(baskets[0].items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0) - 7.018) < 1e-10);
  assert.ok(Math.abs(baskets[1].items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0) - 7.04) < 1e-10);
  assert.equal(baskets[0].items[3].productId, baskets[1].items[1].productId);
  assert.throws(() => parseFileBasketCsv("Panier;Produit;Quantité;Unité\nTest;Laitue;1;pièce"), /Prix unitaire manquant/);
  for (const price of ["", "NaN", "-1"]) assert.throws(() => parseFileBasketCsv(`Panier;Produit;Quantité;Unité;Prix unitaire\nTest;Laitue;1;pièce;${price}`));
  assert.equal(parseFileBasketCsv("Panier;Produit;Quantité;Unité;Prix unitaire\nTest;Laitue;1;pièce;0")[0].items[0].unitPrice, 0);
  assert.throws(() => normalizeFileBasket({ name: "x", items: [{ productName: "Laitue", unit: "piece", quantity: 0.5, unitPrice: 1 }] }), /invalide/);
});

test("aperçu direct sans catalogue ni écriture, puis enregistrement des mêmes références", async () => {
  const preview = await apiRequest({}, {});
  assert.equal(preview.status, 200);
  assert.equal(preview.calls.length, 0);
  assert.equal(preview.data.baskets[0].items[0].productName, "Pomme de terre");
  const saved = await apiRequest({}, { action: "import", expected: preview.data.expected });
  assert.equal(saved.status, 201);
  assert.equal(saved.calls.length, 1);
  assert.equal(saved.data.saved.length, 2);
  assert.equal((await apiRequest({}, {}, false)).status, 401);
  assert.equal((await apiRequest({}, { partnerId: "epicerie" })).status, 400);
  const absent = await apiRequest({}, { action: "import" });
  assert.equal(absent.status, 400); assert.equal(absent.calls.length, 0);
  const stale = await apiRequest({ getBasketTemplates: async () => [{ ...baskets[0], id: "existing", revision: 2, source: "file" }] }, { action: "import", expected: preview.data.expected });
  assert.equal(stale.status, 400); assert.equal(stale.calls.length, 0);
});

test("JSON : corriger nom et prix conserve l’identité et refuse un aperçu périmé", async () => {
  const { db } = jsonStorage();
  const expected = Object.fromEntries(baskets.map((b) => [b.sourceKey, 0]));
  const saved = await db.saveFileBasketTemplates({ partnerId: partner.id, baskets, expected });
  const changed = { ...saved[0], name: "Nouveau nom", items: saved[0].items.map((item, index) => index ? item : { ...item, productName: "Pomme de terre nouvelle", unitPrice: 3 }) };
  const updated = await db.saveFileBasketTemplates({ partnerId: partner.id, baskets: [changed], expected: { [changed.sourceKey]: 1 } });
  assert.equal(updated[0].id, saved[0].id);
  assert.equal(updated[0].revision, 2);
  assert.equal(updated[0].sourceKey, saved[0].sourceKey);
  await assert.rejects(db.saveFileBasketTemplates({ partnerId: partner.id, baskets: [saved[0]], expected: { [changed.sourceKey]: 1 } }), /modifiée/);
  const current = await db.getBasketTemplates({ partnerId: partner.id });
  assert.equal(current.length, 2);
  assert.equal(current.find((b) => b.id === saved[0].id).items[0].unitPrice, 3);
});

test("JSON : 70 Poireaux et 49 Courge à 836,22 euros ; une correction future ne réécrit pas la commande", async () => {
  const { db } = jsonStorage();
  const counts = [70, 49];
  const snapshots = baskets.map((b, i) => ({ basketId: `b${i}`, name: b.name, source: "file", quantity: counts[i], items: b.items, unitPrice: b.items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0) }));
  const totals = new Map();
  for (const b of snapshots) for (const item of b.items) totals.set(item.productId, (totals.get(item.productId) || 0) + b.quantity * item.quantity);
  const items = [...totals].map(([productId, quantity]) => ({ productId, quantity: Math.round(quantity * 100) / 100 }));
  const order = await db.createOrder({ partnerId: partner.id, deliveryDate: "2026-12-03", harvestDay: "mercredi", items, basketSnapshots: snapshots });
  assert.equal(Math.round(order.total * 100) / 100, 836.22);
  assert.equal(order.items.find((item) => item.productName === "Laitue").quantity, 119);
  await db.saveFileBasketTemplates({ partnerId: partner.id, baskets, expected: Object.fromEntries(baskets.map((b) => [b.sourceKey, 0])) });
  const saved = (await db.getBasketTemplates({ partnerId: partner.id }))[0];
  await db.saveFileBasketTemplates({ partnerId: partner.id, baskets: [{ ...saved, items: saved.items.map((item) => ({ ...item, unitPrice: 99 })) }], expected: { [saved.sourceKey]: saved.revision } });
  const before = (await db.getOrders({ partnerId: partner.id }))[0];
  assert.equal(Math.round(before.total * 100) / 100, 836.22);
  const edit = await db.updateOrder({ orderId: order.id, partnerId: partner.id, items, comment: "À préparer mercredi" });
  assert.equal(Math.round(edit.total * 100) / 100, 836.22);
  assert.equal(edit.items.find((item) => item.productName === "Poireaux").unitPrice, 3.6);
});

test("MySQL : lot transactionnel, refus des révisions périmées, aucun changement de schéma automatique", async () => {
  const calls = [];
  let rows = [];
  const connection = { beginTransaction: async () => calls.push("begin"), commit: async () => calls.push("commit"), rollback: async () => calls.push("rollback"), release() {}, execute: async (sql, params) => { calls.push(sql); if (sql.startsWith("select")) return [rows]; if (sql.startsWith("insert")) { if (params[1].includes("Courge")) throw new Error("panne simulée"); return [{ affectedRows: 1 }]; } return [{ affectedRows: 1 }]; } };
  const { db } = moduleInVm("../lib/mysql-db", { "mysql2/promise": { createPool: () => ({ getConnection: async () => connection }) } });
  const expected = Object.fromEntries(baskets.map((b) => [b.sourceKey, 0]));
  await assert.rejects(db.saveFileBasketTemplates({ partnerId: partner.id, baskets, expected }), /panne/);
  assert.ok(calls.includes("rollback")); assert.ok(!calls.includes("commit"));
  assert.ok(!calls.some((sql) => /create table|alter table/i.test(sql)));
  calls.length = 0;
  rows = [{ id: "b1", name: baskets[0].name, file_key: baskets[0].sourceKey, revision: 3 }];
  await assert.rejects(db.saveFileBasketTemplates({ partnerId: partner.id, baskets: [baskets[0]], expected: { [baskets[0].sourceKey]: 2 } }), /modifiée/);
  assert.ok(!calls.some((sql) => /^(update|insert)/i.test(sql)));
});


test("API commande : prix et noms du fichier sans catalogue ; les quantités envoyées par le navigateur ne les remplacent pas", async () => {
  const { db } = jsonStorage();
  const templates = baskets.map((b, i) => ({ ...b, id: `file-${i}`, partnerId: partner.id }));
  const schedule = require("../lib/schedule");
  const mocks = {
    "@/lib/db": { getPartners: async () => [partner], getProducts: async () => [], getBasketTemplates: async () => templates, getProductAllocations: async () => [], createOrder: db.createOrder },
    "@/lib/auth": { isAdmin: () => true },
    "@/lib/basket-clients": require("../lib/basket-clients"),
    "@/lib/schedule": { getAdminDelivery: (id, date) => schedule.getAdminDelivery(id, date, new Date("2026-12-01T10:00:00Z")) },
    "@/lib/mailer": { classifyMailError: () => "smtp" }, "@/lib/order-comment": require("../lib/order-comment"), "@/lib/order-email-policy": require("../lib/order-email-policy"), "@/lib/order-reply-history": {}
  };
  const source = fs.readFileSync(require.resolve("../pages/api/orders.js"), "utf8").replace("export default async function handler", "async function handler");
  const context = vm.createContext({ require: (id) => mocks[id], console });
  vm.runInContext(`${source}\nthis.handler = handler;`, context);
  const result = {};
  await context.handler({ method: "POST", headers: {}, body: { action: "admin-create", partnerId: partner.id, deliveryDate: "2026-12-03", basketSelections: [{ basketId: "file-0", quantity: 70 }, { basketId: "file-1", quantity: 49 }], items: [{ productId: templates[0].items[0].productId, quantity: 999, unitPrice: 999 }] } }, { setHeader() {}, status(code) { result.status = code; return this; }, json(data) { result.data = data; } });
  assert.equal(result.status, 201);
  assert.equal(Math.round(result.data.order.total * 100) / 100, 836.22);
  assert.equal(result.data.order.items.find((i) => i.productName === "Pomme de terre").quantity, 95.9);
  assert.equal(result.data.order.items.find((i) => i.productName === "Pomme de terre").unitPrice, 2.2);
});


test("prix affiché dans la saisie admin : le fichier reste prioritaire sur les tarifs du catalogue", () => {
  const { getBasketUnitPrice } = require("../lib/basket-pricing");
  const catalog = baskets[0].items.map((item) => ({ id: item.productId, price: 99 }));
  assert.ok(Math.abs(getBasketUnitPrice(baskets[0], catalog) - 7.018) < 1e-10);
  assert.equal(getBasketUnitPrice({ items: [{ productId: "catalog", quantity: 2, unitPrice: 1 }] }, [{ id: "catalog", price: 3 }]), 6);
});


test("migration : aucune modification avant sauvegarde relue et vérifiée ; une sauvegarde altérée bloque le schéma", async () => {
  const run = async (corrupt) => {
    const events = []; let backup;
    const db = { execute: async () => [[]], query: async (sql) => { if (/alter table/i.test(sql)) events.push("schema"); return [[]]; }, commit: async () => {}, end: async () => {} };
    const mocks = {
      "node:fs/promises": { mkdir: async () => {}, writeFile: async (_file, value) => { events.push("backup"); backup = value; }, readFile: async (file) => { if (String(file).endsWith(".sql")) return "ALTER TABLE basket_templates ADD COLUMN file_key VARCHAR(191) NULL"; events.push("reread"); return corrupt ? "corrompu" : backup; } },
      "node:path": require("node:path"), "node:crypto": require("node:crypto"), "mysql2/promise": { createConnection: async () => db }, "@next/env": { loadEnvConfig() {} }
    };
    const source = fs.readFileSync(require.resolve("../scripts/migrate-file-baskets.js"), "utf8");
    const context = vm.createContext({ require: (id) => mocks[id], process: { argv: ["node", "migration", "--apply"], env: Object.fromEntries(["MYSQL_HOST", "MYSQL_DATABASE", "MYSQL_USER", "MYSQL_PASSWORD"].map((key) => [key, "test"])), cwd: () => "/test" }, console: { log() {} } });
    vm.runInContext(source.slice(0, source.indexOf("main().catch")), context);
    if (corrupt) await assert.rejects(context.main(), /non vérifiée/);
    else await context.main();
    return events;
  };
  assert.deepEqual(await run(false), ["backup", "reread", "schema"]);
  assert.deepEqual(await run(true), ["backup", "reread"]);
});
