const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const clients = require("../lib/basket-clients");
const schedule = require("../lib/schedule");
const { normalizeFileBasket } = require("../lib/file-baskets");
const destinations = ["panier-etudiant-chambery", "panier-etudiant-la-motte-servolex"];
const shared = { ...normalizeFileBasket({ name: "Poireaux S49", items: [{ productName: "Poireaux", unit: "kg", quantity: 2, unitPrice: 3 }] }), id: "shared", partnerId: "panier-etudiant", active: true };
function handler(relative, mocks) {
  const source = fs.readFileSync(require.resolve(relative), "utf8").replace("export default async function handler", "async function handler");
  const context = vm.createContext({ require: (id) => { assert.ok(mocks[id], id); return mocks[id]; }, console: { error() {} } });
  vm.runInContext(`${source}\nthis.handler = handler;`, context); return context.handler;
}
function response() { const result = {}; return { result, res: { setHeader() {}, status(code) { result.status = code; return this; }, json(data) { result.data = data; } } }; }

test("les deux destinations étudiantes partagent les compositions, gardent le jeudi et préparent le mercredi", () => {
  for (const id of destinations) {
    assert.equal(clients.isStudentPartner(id), true);
    assert.equal(clients.isBasketPartner({ id }), true);
    assert.equal(clients.isBasketForPartner(shared, id), true);
    assert.equal(clients.isBasketForPartner({ partnerId: "panier-saint-genix" }, id), false);
    const delivery = schedule.getNextPartnerDelivery(id, new Date("2026-12-02T10:00:00Z"));
    assert.equal(delivery.deliveryDate, "2026-12-03");
    assert.equal(delivery.preparationDate, "2026-12-02");
    assert.equal(schedule.getOrderPreparationDate({ partnerId: id, deliveryDate: delivery.deliveryDate }), "2026-12-02");
    assert.throws(() => schedule.getAdminDelivery(id, "2026-12-04", new Date("2026-12-02")), /jeudi/);
  }
  assert.equal(clients.isBasketForPartner(shared, "marche"), false);
  assert.equal(schedule.getNextPartnerDelivery("panier-saint-genix", new Date("2026-12-02")).deliveryDate, "2026-12-04");
});

test("les mêmes paniers commandés pour Chambéry et La Motte conservent deux décomptes de préparation", async () => {
  const saved = [];
  const partners = destinations.map((id) => ({ id, name: id, active: true, priceListId: "etudiant" }));
  const run = handler("../pages/api/orders.js", {
    "@/lib/basket-clients": clients, "@/lib/auth": { isAdmin: () => true },
    "@/lib/schedule": { ...schedule, getAdminDelivery: (id, date) => schedule.getAdminDelivery(id, date, new Date("2026-12-02T10:00:00Z")) },
    "@/lib/mailer": {}, "@/lib/order-comment": require("../lib/order-comment"), "@/lib/order-email-policy": require("../lib/order-email-policy"), "@/lib/order-reply-history": {},
    "@/lib/db": { getPartners: async () => partners, getProducts: async () => [], getProductAllocations: async () => [], getBasketTemplates: async ({ partnerId }) => partnerId === shared.partnerId ? [shared] : [], createOrder: async (order) => { const result = { ...order, id: `order-${saved.length}`, baskets: order.basketSnapshots, items: order.items.map((item) => ({ ...item, productName: "Poireaux", category: "Composition des paniers", unit: "kg", unitPrice: 3 })) }; saved.push(result); return result; } }
  });
  for (let i = 0; i < destinations.length; i++) {
    const { result, res } = response();
    await run({ method: "POST", body: { action: "admin-create", partnerId: destinations[i], deliveryDate: "2026-12-03", basketSelections: [{ basketId: shared.id, quantity: i ? 4 : 7 }] } }, res);
    assert.equal(result.status, 201);
    assert.equal(result.data.order.partnerId, destinations[i]);
    assert.equal(result.data.order.items[0].quantity, i ? 8 : 14);
  }
  const summary = handler("../pages/api/summary.js", {
    "@/lib/preparation-products": require("../lib/preparation-products"),
    "@/lib/db": { getOrders: async () => saved, getPartners: async () => partners, getProducts: async () => [], getPreparationChecks: async () => [] },
    "@/lib/auth": { requireAdmin: () => true }, "@/lib/schedule": schedule, "@/lib/crate-summary": require("../lib/crate-summary")
  });
  const { result, res } = response();
  await summary({ method: "GET", query: {} }, res);
  assert.equal(result.status, 200);
  assert.equal(result.data.groups.length, 1);
  const group = result.data.groups[0];
  assert.equal(group.preparationDate, "2026-12-02");
  assert.equal(group.totals[0].quantity, 22);
  assert.equal(group.baskets.length, 2);
  assert.equal(group.baskets.find((b) => b.partnerId === destinations[0]).quantity, 7);
  assert.equal(group.baskets.find((b) => b.partnerId === destinations[1]).quantity, 4);
  assert.equal(shared.partnerId, "panier-etudiant");
});


test("Lamotte est reconnu par son nom même avec un identifiant libre, sans imposer de recréer le compte", () => {
  const lamotte = { id: "destination-lamotte", name: "Panier étudiant Lamotte", active: true };
  const chambery = { id: "destination-chambery", name: "Panier étudiant Chambéry", active: true };
  const market = { id: "marche", name: "Marché" };
  const registry = [lamotte, chambery, market];
  assert.equal(clients.isBasketPartner(lamotte), true);
  assert.equal(clients.isStudentPartner("panier-etudiant-lamotte"), true);
  assert.equal(clients.isBasketPartner(market), false);
  assert.equal(clients.isBasketForPartner(shared, lamotte, registry), true);
  assert.equal(clients.isBasketForPartner({ partnerId: chambery.id }, lamotte, registry), true);
  assert.equal(clients.isBasketForPartner({ partnerId: market.id }, lamotte, registry), false);
  assert.equal(clients.isBasketForPartner(shared, market, registry), false);
  const delivery = schedule.getNextPartnerDelivery(lamotte, new Date("2026-12-02T10:00:00Z"));
  assert.equal(delivery.deliveryDate, "2026-12-03");
  assert.equal(delivery.preparationDate, "2026-12-02");
  assert.equal(schedule.getOrderPreparationDate({ partnerId: lamotte.id, partnerName: lamotte.name, deliveryDate: "2026-12-03" }), "2026-12-02");
  assert.throws(() => schedule.getAdminDelivery(lamotte, "2026-12-04", new Date("2026-12-02")), /jeudi/);
});


test("la disponibilité admin de Lamotte reste sur le jeudi suivant même lorsque le compte a un identifiant libre", async () => {
  const partner = { id: "destination-lamotte", name: "Panier étudiant Lamotte", active: true };
  const run = handler("../pages/api/availability.js", {
    "@/lib/db": { DEFAULT_AVAILABILITY_DATE: "1900-01-01", getPartners: async () => [partner], getProductAllocations: async () => [], getOrders: async () => [], getAvailabilityMessage: async () => "" },
    "@/lib/auth": { isAdmin: () => true }, "@/lib/mailer": {},
    "@/lib/schedule": { getNextPartnerDelivery: (p) => schedule.getNextPartnerDelivery(p, new Date("2026-12-04T10:00:00Z")) },
    "@/lib/availability-scope": require("../lib/availability-scope"), "@/lib/partner-emails": {}
  });
  const { result, res } = response();
  await run({ method: "GET", query: { partnerId: partner.id }, headers: {} }, res);
  assert.equal(result.status, 200);
  assert.equal(result.data.deliveryDate, "2026-12-10");
});
