const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const schedule = require("../lib/schedule");
const { parseBasketCsv, resolveBasketImport } = require("../lib/basket-import");
const now = new Date("2026-12-01T10:00:00Z");
const products = [{ id: "p", name: "Poireaux", unit: "kg", price: 3.6 }, { id: "l", name: "Laitue", unit: "piece", price: 1.4 }];
const partner = { id: "panier-etudiant", active: true, priceListId: "etudiant" };
const template = { id: "b", name: "Poireaux S49", items: [{ productId: "p", quantity: 0.65 }, { productId: "l", quantity: 1 }] };

test("étudiants : livraison jeudi et préparation mercredi, y compris au changement de semaine", () => {
  for (const date of ["2026-12-01", "2026-12-02", "2026-12-04", "2026-12-07"]) {
    const delivery = schedule.getNextPartnerDelivery(partner.id, new Date(`${date}T10:00:00Z`));
    assert.equal(new Date(delivery.deliveryDate).getUTCDay(), 4);
    assert.equal(new Date(delivery.preparationDate).getUTCDay(), 3);
  }
  assert.equal(schedule.getNextPartnerDelivery(partner.id, now).deliveryDate, "2026-12-03");
  assert.equal(schedule.getNextPartnerDelivery("panier-saint-genix", now).deliveryDate, "2026-12-04");
  assert.throws(() => schedule.getAdminDelivery(partner.id, "2026-12-04", now), /jeudi/);
  assert.throws(() => schedule.getAdminDelivery("panier-saint-genix", "2026-12-03", now), /vendredi/);
  for (const date of ["2026-02-31", "2026-11-26", "invalide"]) assert.throws(() => schedule.getAdminDelivery(partner.id, date, now));
});

test("import CSV : accents, virgules décimales, guillemets, produits et doublons contrôlés", () => {
  const csv = '\uFEFFPanier;Produit;Quantité;Unité\r\n"Étudiant; S49";Poireaux;0,65;kg\r\n"Étudiant; S49";Laitue;1;Pce';
  const rows = parseBasketCsv(csv);
  const baskets = resolveBasketImport(rows, products);
  assert.equal(baskets.length, 1);
  assert.equal(baskets[0].items[0].quantity, 0.65);
  assert.throws(() => resolveBasketImport(rows, products, [{ name: "Étudiant; S49" }]), /déjà/);
  assert.throws(() => resolveBasketImport(rows, [...products, products[0]]), /Choisissez/);
  assert.throws(() => resolveBasketImport([...rows, rows[0]], products), /double/);
  assert.throws(() => resolveBasketImport([{ ...rows[1], quantity: 0.5 }], products), /entière/);
  assert.throws(() => parseBasketCsv('Panier;Produit;Quantité;Unité\nA;Poireaux;NaN;kg'), /invalide/);
  assert.throws(() => parseBasketCsv('Panier;Produit;Quantité;Unité\n"A;Poireaux;1;kg'), /fermés/);
  assert.equal(parseBasketCsv('Panier,Produit,Quantité,Unité\nA,Poireaux,"0,65",kg')[0].quantity, 0.65);
});

async function postOrder(body, admin = true) {
  const saved = []; let mails = 0;
  const source = fs.readFileSync(require.resolve("../pages/api/orders.js"), "utf8").replace("export default async function handler", "async function handler");
  const mocks = {
    "@/lib/db": { getPartners: async () => [partner], getPartnerByCredentials: async (_id, code) => code === "valid" ? partner : null, getProducts: async () => products, getBasketTemplates: async ({ partnerId }) => partnerId === partner.id ? [template] : [], getProductAllocations: async () => [], validateProductAllocations: async () => { throw new Error("Disponibilité réservée au parcours client"); }, createOrder: async (order) => { saved.push(order); return { ...order, id: "order", status: "active" }; } },
    "@/lib/auth": { isAdmin: () => admin },
    "@/lib/schedule": { ...schedule, getAdminDelivery: (id, date) => schedule.getAdminDelivery(id, date, now), getNextPartnerDelivery: (id) => schedule.getNextPartnerDelivery(id, now) },
    "@/lib/mailer": { classifyMailError: () => "smtp", sendOrderConfirmation: async () => { mails++; return { sent: true }; }, sendAdminOrderAlert: async () => { mails++; return { sent: true }; } },
    "@/lib/order-comment": require("../lib/order-comment"), "@/lib/order-email-policy": require("../lib/order-email-policy"), "@/lib/order-reply-history": {}
  };
  const context = vm.createContext({ require: (id) => { assert.ok(mocks[id], id); return mocks[id]; }, console: { error() {} } });
  vm.runInContext(`${source}\nthis.handler = handler;`, context);
  const result = {};
  await context.handler({ method: "POST", headers: {}, body: { action: "admin-create", partnerId: partner.id, deliveryDate: "2026-12-03", basketSelections: [{ basketId: "b", quantity: 70 }], ...body } }, { setHeader() {}, status(code) { result.status = code; return this; }, json(data) { result.data = data; } });
  return { ...result, saved, mails };
}

test("commande admin : sans code, composition multipliée côté serveur, prix du client, statut actif et mail explicite", async () => {
  const result = await postOrder({});
  assert.equal(result.status, 201);
  assert.equal(result.saved.length, 1);
  assert.equal(result.saved[0].items.find((i) => i.productId === "p").quantity, 45.5);
  assert.equal(result.saved[0].items.find((i) => i.productId === "l").quantity, 70);
  assert.equal(result.saved[0].basketSnapshots[0].items[0].unitPrice, 3.6);
  assert.equal(result.data.order.status, "active");
  assert.equal(result.saved[0].harvestDay, "mercredi");
  assert.equal(result.mails, 0);
  assert.equal((await postOrder({ sendEmail: true })).mails, 2);
});

test("commande admin : accès interdit sans authentification et données incorrectes sans écriture", async () => {
  assert.equal((await postOrder({}, false)).status, 401);
  assert.equal((await postOrder({ action: undefined }, false)).status, 401);
  const invalid = [{ partnerId: "autre" }, { deliveryDate: "2026-12-04" }, { basketSelections: [] }, { basketSelections: [{ basketId: "autre-client", quantity: 1 }] }, { basketSelections: [{ basketId: "b", quantity: 1.5 }] }, { basketSelections: [{ basketId: "b", quantity: 1 }, { basketId: "b", quantity: 1 }] }, { items: [{ productId: "inconnu", quantity: 1 }] }, { items: [{ productId: "l", quantity: 0.5 }] }];
  for (const body of invalid) { const result = await postOrder(body); assert.ok([400, 401].includes(result.status)); assert.equal(result.saved.length, 0); }
});

async function importRequest({ admin = true, action = "preview", partnerId = partner.id, existing = [], csv = "Panier;Produit;Quantité;Unité\nPoireaux S49;Poireaux;0,65;kg", failAfter = Infinity, mappings = {} } = {}) {
  const saved = [];
  const source = fs.readFileSync(require.resolve("../pages/api/basket-import.js"), "utf8").replace("export default async function handler", "async function handler");
  const mocks = {
    "@/lib/auth": { requireAdmin: (_req, res) => { if (!admin) res.status(401).json({ error: "refusé" }); return admin; } },
    "@/lib/db": { getPartners: async () => [partner, { id: "panier-saint-genix", active: true }], getProducts: async () => products, getBasketTemplates: async () => existing, upsertBasketTemplate: async (basket) => { if (saved.length >= failAfter) throw new Error("panne"); saved.push(basket); return basket; } },
    "@/lib/basket-import": require("../lib/basket-import"), "@/lib/basket-clients": require("../lib/basket-clients")
  };
  const context = vm.createContext({ require: (id) => mocks[id] });
  vm.runInContext(`${source}\nthis.handler = handler;`, context);
  const result = {};
  await context.handler({ method: "POST", body: { action, partnerId, csv, mappings } }, { setHeader() {}, status(code) { result.status = code; return this; }, json(data) { result.data = data; } });
  return { ...result, saved };
}

test("import administrateur : aperçu sans écriture, séparation des clients, refus avant toute création", async () => {
  const preview = await importRequest();
  assert.equal(preview.status, 200);
  assert.equal(preview.saved.length, 0);
  assert.equal(preview.data.baskets[0].items[0].productName, "Poireaux");
  const imported = await importRequest({ action: "import", partnerId: "panier-saint-genix" });
  assert.equal(imported.status, 201);
  assert.equal(imported.saved[0].partnerId, "panier-saint-genix");
  for (const args of [{ admin: false }, { partnerId: "epicerie" }, { existing: [{ name: "Poireaux S49" }] }, { csv: "Panier;Produit;Quantité;Unité\nPoireaux S49;Poireaux;0,65;kg\nCourge S49;inconnu;1;kg" }]) {
    const result = await importRequest({ action: "import", ...args });
    assert.ok([400, 401].includes(result.status));
    assert.equal(result.saved.length, 0);
  }
});

test("un import interrompu expose les compositions enregistrées sans annoncer un succès global", async () => {
  const result = await importRequest({ action: "import", failAfter: 1, csv: "Panier;Produit;Quantité;Unité\nPoireaux S49;Poireaux;0,65;kg\nCourge S49;Laitue;1;piece" });
  assert.equal(result.status, 500);
  assert.equal(result.data.saved.length, 1);
  assert.match(result.data.error, /1 panier/);
});

test("préparation : séparation des clients et multiplication des quantités de paniers étudiants", () => {
  const source = fs.readFileSync(require.resolve("../pages/api/summary.js"), "utf8").replace("export default async function handler", "async function handler");
  const context = vm.createContext({ require: () => ({}) });
  vm.runInContext(`${source}\nthis.buildBasketTotals = buildBasketTotals; this.buildTotals = buildTotals;`, context);
  const rows = [
    { partnerId: partner.id, partnerName: "Panier étudiant", deliveryDate: "2026-12-03", items: [], baskets: [{ basketId: "poireaux", name: "Poireaux", quantity: 70, items: [{ productId: "p", productName: "Poireaux", unit: "kg", quantity: 0.65 }] }, { basketId: "courge", name: "Courge", quantity: 49, items: [{ productId: "c", productName: "Potimarron", unit: "kg", quantity: 1.2 }] }] },
    { partnerId: "panier-saint-genix", partnerName: "Panier Saint-Genix", deliveryDate: "2026-12-04", items: [], baskets: [{ basketId: "poireaux", name: "Poireaux", quantity: 10, items: [{ productId: "p", productName: "Poireaux", unit: "kg", quantity: 1 }] }] }
  ];
  const baskets = context.buildBasketTotals(rows);
  assert.equal(baskets.length, 3);
  assert.equal(baskets.find((b) => b.partnerName === "Panier étudiant").preparationDate, "2026-12-02");
  assert.equal(baskets.find((b) => b.partnerName === "Panier Saint-Genix").quantity, 10);
  const totals = context.buildTotals([rows[0]]);
  assert.equal(totals.find((p) => p.productId === "p").quantity, 45.5);
  assert.equal(totals.find((p) => p.productId === "c").quantity, 58.8);
});


test("import : un nom générique propose un choix sans écriture et applique le choix aux deux paniers", async () => {
  const { getUnresolvedImportProducts } = require("../lib/basket-import");
  const rows = [{ name: "Poireaux S49", product: "Pomme de terre", quantity: 0.95, unit: "kilogramme" }, { name: "Courge S49", product: "Pomme de terre", quantity: 0.6, unit: "kg" }];
  const catalog = [{ id: "pdt-chair-ferme", name: "PDT chair ferme", unit: "kg" }, { id: "pdt-farineuse", name: "PDT farineuse", unit: "kg" }, { id: "piece", name: "Pomme de terre", unit: "piece" }];
  const unresolved = getUnresolvedImportProducts(rows, catalog);
  assert.equal(unresolved.length, 1);
  assert.throws(() => resolveBasketImport(rows, catalog), /Choisissez/);
  const mappings = { [unresolved[0].key]: "pdt-chair-ferme" };
  const baskets = resolveBasketImport(rows, catalog, [], mappings);
  assert.equal(baskets[0].items[0].productId, "pdt-chair-ferme");
  assert.equal(baskets[0].items[0].quantity, 0.95);
  assert.equal(baskets[1].items[0].quantity, 0.6);
  for (const id of ["inconnu", "piece"]) assert.throws(() => resolveBasketImport(rows, catalog, [], { [unresolved[0].key]: id }), /invalide/);
  assert.throws(() => resolveBasketImport(rows, catalog, [], []), /invalides/);
  const csv = "Panier;Produit;Quantité;Unité\nTest;Poireau générique;0,65;kg";
  const preview = await importRequest({ csv });
  assert.equal(preview.status, 200);
  assert.equal(preview.saved.length, 0);
  assert.equal(preview.data.unresolved.length, 1);
  assert.ok(preview.data.products.some((p) => p.id === "p"));
  const map = { [preview.data.unresolved[0].key]: "p" };
  const resolved = await importRequest({ csv, mappings: map });
  assert.equal(resolved.data.baskets[0].items[0].productName, "Poireaux");
  const saved = await importRequest({ action: "import", csv, mappings: map });
  assert.equal(saved.status, 201);
  assert.equal(saved.saved[0].items[0].productId, "p");
  const rejected = await importRequest({ action: "import", csv, mappings: { [preview.data.unresolved[0].key]: "l" } });
  assert.equal(rejected.status, 400);
  assert.equal(rejected.saved.length, 0);
});
