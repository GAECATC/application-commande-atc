const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const schedule = require("../lib/schedule");
const { getAvailabilityLimit, getAvailableOrderItems } = require("../lib/admin-order-availability");
const catalog = [
  { id: "carotte", name: "Carotte", active: true, listed: true, price: 3, stock: 10 },
  { id: "masque", name: "Masqué", active: true, listed: true, price: 1 },
  { id: "epuise", name: "Épuisé", active: true, listed: true, price: 2 },
  { id: "hors-grille", name: "Hors grille", active: true, listed: false, price: 2 },
  { id: "inactif", name: "Inactif", active: false, listed: true, price: 2 },
  { id: "nouveau", name: "Nouveau", active: true, listed: true, price: 4 }
];
async function productsRequest({ admin = true, query = {}, code = "ok" } = {}) {
  const calls = [];
  const partner = { id: "marche", active: true, priceListId: "marches" };
  const mocks = {
    "@/lib/preparation-products": require("../lib/preparation-products"),
    "@/lib/auth": { isAdmin: () => admin, requireAdmin: (_req, res) => { if (!admin) res.status(401).json({ error: "refusé" }); return admin; } },
    "@/lib/schedule": { getNextPartnerDelivery: () => ({ deliveryDate: "2026-12-03" }), getAdminDelivery: (id, date) => schedule.getAdminDelivery(id, date, new Date("2026-12-02T10:00:00Z")) },
    "@/lib/availability-products": require("../lib/availability-products"),
    "@/lib/db": {
      getPartners: async () => [partner], getPartnerByCredentials: async () => code === "ok" ? partner : null,
      getProducts: async ({ priceListId }) => { assert.equal(priceListId, "marches"); return catalog; },
      getProductAllocations: async (args) => { calls.push(args); return [{ productId: "carotte", visible: true, quantity: 10 }, { productId: "masque", visible: false }, { productId: "epuise", visible: true, quantity: 3 }]; },
      getOrders: async (args) => { calls.push(args); return [{ items: [{ productId: "carotte", quantity: 3 }, { productId: "epuise", quantity: 3 }] }]; },
      getAvailabilityMessage: async () => "Message pour le marché"
    }
  };
  const source = fs.readFileSync(require.resolve("../pages/api/products.js"), "utf8").replace("export default async function handler", "async function handler");
  const context = vm.createContext({ require: (id) => { assert.ok(mocks[id], id); return mocks[id]; } });
  vm.runInContext(`${source}\nthis.handler = handler;`, context);
  const result = {};
  await context.handler({ method: "GET", query: { partnerId: partner.id, ...query }, headers: {} }, { setHeader() {}, status(code) { result.status = code; return this; }, json(data) { result.data = data; } });
  return { ...result, calls };
}

test("la commande admin retrouve les disponibilités du portail client avec les quantités restantes et le bon tarif", async () => {
  const admin = await productsRequest();
  const client = await productsRequest({ admin: false });
  assert.equal(admin.status, 200);
  assert.deepEqual(JSON.parse(JSON.stringify(admin.data.products)), JSON.parse(JSON.stringify(client.data.products)));
  assert.deepEqual(Array.from(admin.data.products, (p) => p.id), ["carotte", "nouveau"]);
  assert.equal(admin.data.products[0].stock, 7);
  assert.equal(admin.data.products[0].price, 3);
  assert.equal(admin.data.products[1].clientUnlimited, true);
  assert.equal(admin.data.availabilityMessage, "Message pour le marché");
});

test("une date choisie par l’administrateur utilise ses disponibilités et ses commandes, sans ouvrir ce choix au client", async () => {
  const result = await productsRequest({ query: { deliveryDate: "2026-12-10" } });
  assert.equal(result.status, 200);
  assert.ok(result.calls.every((args) => args.deliveryDate === "2026-12-10"));
  const client = await productsRequest({ admin: false, query: { deliveryDate: "2026-12-10" } });
  assert.ok(client.calls.every((args) => args.deliveryDate === "2026-12-03"));
  assert.equal((await productsRequest({ query: { deliveryDate: "invalide" } })).status, 400);
  assert.equal((await productsRequest({ admin: false, code: "incorrect" })).status, 401);
});

test("la saisie respecte les limites et détecte un produit devenu indisponible sans perdre les autres quantités", () => {
  assert.equal(getAvailabilityLimit({ stock: 7, clientAllocation: true }), 7);
  assert.equal(getAvailabilityLimit({ stock: 0, clientAllocation: true }), 0);
  assert.equal(getAvailabilityLimit({ stock: 0, clientUnlimited: true }), undefined);
  assert.equal(getAvailabilityLimit({ stock: 0 }), undefined);
  const quantities = { carotte: "2.5", masque: "3", vide: "" };
  const result = getAvailableOrderItems([{ id: "carotte" }], quantities);
  assert.deepEqual(result.items, [{ productId: "carotte", quantity: 2.5 }]);
  assert.deepEqual(result.unavailable, ["masque"]);
  assert.equal(quantities.masque, "3");
});
