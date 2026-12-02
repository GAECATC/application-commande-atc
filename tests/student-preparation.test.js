const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const schedule = require("../lib/schedule");
const makeOrder = (id, partnerId, deliveryDate, quantity) => ({ id, partnerId, deliveryDate, harvestDay: "jeudi", items: [{ productId: "carotte", productName: "Carotte", category: "Légumes", unit: "kg", quantity, unitPrice: 3 }], baskets: [] });
const student = makeOrder("student", "panier-etudiant", "2026-12-03", 6);
student.baskets = [{ basketId: "b1", name: "Étudiant S49", quantity: 3, items: [{ productId: "carotte", productName: "Carotte", unit: "kg", quantity: 2, unitPrice: 3 }] }];
const orders = [student, makeOrder("wed", "halles-de-chartreuse", "2026-12-02", 4), makeOrder("thu", "epicerie", "2026-12-03", 8), makeOrder("fri", "panier-saint-genix", "2026-12-04", 15)];
const partners = [...new Set(orders.map((order) => order.partnerId))].map((id) => ({ id, name: id }));
function response() {
  const result = {};
  return { result, res: { setHeader() {}, status(code) { result.status = code; return this; }, json(data) { result.data = data; } } };
}
function handler(relative, mocks) {
  const source = fs.readFileSync(require.resolve(relative), "utf8").replace("export default async function handler", "async function handler");
  const context = vm.createContext({ require: (id) => { assert.ok(mocks[id], id); return mocks[id]; }, console });
  vm.runInContext(`${source}\nthis.handler = handler;`, context);
  return context.handler;
}

test("la préparation étudiante se déduit du jeudi sans modifier la livraison ni les autres clients", () => {
  for (const [deliveryDate, expected] of [["2026-12-03", "2026-12-02"], ["2027-01-07", "2027-01-06"], ["2026-10-29", "2026-10-28"]]) {
    const order = { ...student, deliveryDate };
    assert.equal(schedule.getOrderPreparationDate(order), expected);
    assert.equal(order.deliveryDate, deliveryDate);
  }
  for (const order of orders.slice(1)) assert.equal(schedule.getOrderPreparationDate(order), order.deliveryDate);
  assert.equal(schedule.getOrderPreparationDate({ ...student, deliveryDate: "2026-12-01" }), "2026-12-01");
});

test("le récapitulatif compte les étudiants une seule fois le mercredi, avec les caisses et les paniers du même groupe", async () => {
  const checklistDates = []; const readArguments = [];
  const before = JSON.stringify(orders);
  const run = handler("../pages/api/summary.js", {
    "@/lib/preparation-products": require("../lib/preparation-products"),
    "@/lib/db": { getOrders: async (args) => { readArguments.push(args); return orders; }, getPartners: async () => partners, getProducts: async () => [], getBasketTemplates: async () => [], getPreparationChecks: async (date) => { checklistDates.push(date); return [`checked:${date}`]; } },
    "@/lib/crate-summary": require("../lib/crate-summary"), "@/lib/basket-clients": require("../lib/basket-clients"),
    "@/lib/schedule": schedule, "@/lib/auth": { requireAdmin: () => true }
  });
  const { result, res } = response();
  await run({ method: "GET", query: {} }, res);
  assert.equal(result.status, 200);
  const groups = result.data.groups;
  assert.equal(groups.length, 3);
  const wed = groups.find((group) => group.preparationDate === "2026-12-02");
  const thu = groups.find((group) => group.preparationDate === "2026-12-03");
  const fri = groups.find((group) => group.preparationDate === "2026-12-04");
  assert.equal(wed.orders.length, 2);
  assert.equal(wed.totals[0].quantity, 10);
  assert.equal(wed.crates[0].capacity, 15);
  assert.equal(wed.crates[0].quantity, 10);
  assert.equal(wed.crates[0].type, "pomme");
  assert.equal(wed.baskets[0].quantity, 3);
  assert.equal(wed.orders.find((order) => order.id === "student").deliveryDate, "2026-12-03");
  assert.equal(wed.baskets[0].preparationDate, "2026-12-02");
  assert.equal(wed.baskets[0].deliveryDate, "2026-12-03");
  assert.equal(thu.orders.length, 1);
  assert.equal(thu.totals[0].quantity, 8);
  assert.equal(fri.totals[0].quantity, 15);
  assert.equal(result.data.totals[0].quantity, 33);
  assert.equal(groups.flatMap((group) => group.orders).filter((order) => order.id === "student").length, 1);
  assert.deepEqual(checklistDates, ["2026-12-02", "2026-12-03", "2026-12-04"]);
  assert.equal(readArguments[0].deliveryDate, undefined);
  assert.equal(JSON.stringify(orders), before);
});

async function validate(remaining) {
  const cleared = []; const emails = [];
  const run = handler("../pages/api/orders.js", {
    "@/lib/db": { validateOrder: async () => ({ ...student, status: "validated" }), getOrders: async () => remaining, clearPreparationChecks: async (date) => cleared.push(date), getPartners: async () => partners },
    "@/lib/basket-clients": require("../lib/basket-clients"),
    "@/lib/schedule": schedule, "@/lib/auth": { isAdmin: () => true },
    "@/lib/mailer": { sendOrderConfirmation: async (args) => { emails.push(args); return { sent: true }; }, classifyMailError: () => "smtp" },
    "@/lib/order-comment": require("../lib/order-comment"), "@/lib/order-email-policy": require("../lib/order-email-policy"), "@/lib/order-reply-history": {}
  });
  const { result, res } = response();
  await run({ method: "PATCH", body: { orderId: student.id, partnerId: student.partnerId } }, res);
  return { ...result, cleared, emails };
}

test("valider les étudiants garde les coches du mercredi tant qu’une autre commande reste à préparer", async () => {
  const result = await validate([orders[1], orders[2]]);
  assert.equal(result.status, 200);
  assert.equal(result.cleared.length, 0);
  assert.equal(result.emails[0].order.deliveryDate, "2026-12-03");
});

test("la dernière validation du groupe efface les coches du mercredi, sans toucher celles du jeudi", async () => {
  const result = await validate([orders[2], orders[3]]);
  assert.equal(result.status, 200);
  assert.deepEqual(result.cleared, ["2026-12-02"]);
  assert.equal(result.data.order.deliveryDate, "2026-12-03");
});
