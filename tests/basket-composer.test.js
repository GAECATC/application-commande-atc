const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { getBasketSuggestions } = require("../lib/basket-search");
const { normalizeFileBasket } = require("../lib/file-baskets");
const catalog = [
  { id: "pdt", name: "PDT chair ferme", unit: "kg", price: 2.2 },
  { id: "poireaux", name: "Poireaux", unit: "kg", price: 3.6 },
  { id: "laitue", name: "Laitue Batavia", unit: "piece", price: 1.4 },
  { id: "haricots", name: "Haricots verts", unit: "kg", price: 5 },
  { id: "celeri", name: "Céleri branche", unit: "kg", price: 3 }
];
const partner = { id: "panier-etudiant", active: true, priceListId: "etudiant" };
const imported = { ...normalizeFileBasket({ name: "Étudiant Poireaux S49", sourceKey: "s49", items: [{ productName: "Pomme de terre", quantity: 0.95, unit: "kg", unitPrice: 2.2 }] }), id: "imported", partnerId: partner.id, revision: 1 };

test("suggestions : initiales, accents et noms courants patate et salade", () => {
  assert.equal(getBasketSuggestions(catalog, "patate")[0].id, "pdt");
  assert.equal(getBasketSuggestions(catalog, "sal")[0].id, "laitue");
  assert.equal(getBasketSuggestions(catalog, "H")[0].id, "haricots");
  assert.equal(getBasketSuggestions(catalog, "celeri")[0].id, "celeri");
  assert.ok(getBasketSuggestions(catalog, "p").some((p) => p.id === "poireaux"));
  assert.equal(getBasketSuggestions(catalog, "").length, 0);
  assert.equal(getBasketSuggestions(catalog, "inexistant").length, 0);
  assert.equal(getBasketSuggestions(catalog, "p", 1).length, 1);
});

async function request({ method = "POST", body = {}, admin = true } = {}) {
  const writes = []; const fileWrites = [];
  const source = fs.readFileSync(require.resolve("../pages/api/baskets.js"), "utf8").replace("export default async function handler", "async function handler");
  const mocks = {
    "node:crypto": require("node:crypto"), "@/lib/basket-clients": require("../lib/basket-clients"),
    "@/lib/auth": { isAdmin: () => admin, requireAdmin: (_req, res) => { if (!admin) res.status(401).json({ error: "refusé" }); return admin; } },
    "@/lib/db": {
      getPartners: async () => [partner], getProducts: async () => catalog,
      getBasketTemplates: async () => [structuredClone(imported)],
      upsertBasketTemplate: async (basket) => { writes.push(basket); return { ...basket, id: basket.id || "new" }; },
      saveFileBasketTemplates: async (args) => { fileWrites.push(args); return args.baskets; }
    }
  };
  const context = vm.createContext({ require: (id) => { assert.ok(mocks[id], id); return mocks[id]; }, console });
  vm.runInContext(`${source}\nthis.handler = handler;`, context);
  const result = {};
  await context.handler({ method, query: {}, body: { action: "save-composition", partnerId: partner.id, name: "Étudiant S50", source: "catalog", active: true, items: [{ productId: "pdt", quantity: 0.95 }, { productId: "laitue", quantity: 1 }], ...body } }, { setHeader() {}, status(code) { result.status = code; return this; }, json(data) { result.data = data; } });
  return { ...result, writes, fileWrites };
}

test("création en lignes : les références du catalogue et quantités sont enregistrées sans toucher au panier importé", async () => {
  const result = await request();
  assert.equal(result.status, 200);
  assert.equal(result.writes.length, 1);
  assert.equal(result.fileWrites.length, 0);
  assert.equal(result.writes[0].items[0].quantity, 0.95);
  assert.equal(result.writes[0].items[1].productId, "laitue");
});

test("les paniers importés restent lisibles avec leurs noms, prix et quantités propres", async () => {
  const result = await request({ method: "GET" });
  assert.equal(result.status, 200);
  const basket = result.data.baskets[0];
  assert.equal(basket.id, imported.id);
  assert.equal(basket.items[0].productName, "Pomme de terre");
  assert.equal(basket.items[0].quantity, 0.95);
  assert.equal(basket.items[0].unitPrice, 2.2);
  assert.equal(result.writes.length + result.fileWrites.length, 0);
});

test("modifier et proposer un panier importé conserve sa référence et sa révision ; dupliquer crée une nouvelle référence", async () => {
  const updated = await request({ body: { ...imported, active: true, name: "Étudiant renommé" } });
  assert.equal(updated.status, 200);
  assert.equal(updated.fileWrites[0].baskets[0].sourceKey, imported.sourceKey);
  assert.equal(updated.fileWrites[0].expected[imported.sourceKey], 1);
  const duplicate = await request({ body: { ...imported, id: "", active: false, name: "Étudiant S50 (copie)" } });
  assert.equal(duplicate.status, 200);
  assert.notEqual(duplicate.fileWrites[0].baskets[0].sourceKey, imported.sourceKey);
  assert.equal(duplicate.fileWrites[0].baskets[0].items[0].unitPrice, 2.2);
  assert.equal(duplicate.writes.length, 0);
});

test("la saisie refuse un client non autorisé, un produit non choisi, les doublons et les quantités incorrectes", async () => {
  assert.equal((await request({ admin: false })).status, 401);
  for (const body of [
    { partnerId: "epicerie" }, { id: "autre-client" },
    { items: [{ productId: "inconnu", quantity: 1 }] },
    { items: [{ productId: "laitue", quantity: 0.5 }] },
    { items: [{ productId: "pdt", quantity: 0.001 }] },
    { items: [{ productId: "pdt", quantity: 1 }, { productId: "pdt", quantity: 1 }] },
    { id: imported.id, source: "catalog" }
  ]) {
    const result = await request({ body });
    assert.equal(result.status, 400);
    assert.equal(result.writes.length + result.fileWrites.length, 0);
  }
});
