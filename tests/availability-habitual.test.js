const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const habitualDate = "1900-01-01";
const deliveryDate = "2026-12-03";
const old = [{ productId: "carotte", quantity: 3, visible: false }];
const fresh = [{ productId: "carotte", quantity: 12, visible: true }];

function loadModule(relative, overrides = {}) {
  const file = require.resolve(relative);
  const localRequire = createRequire(file);
  const context = vm.createContext({ module: { exports: {} }, process: { env: {}, cwd: () => "/test" }, require: (name) => Object.hasOwn(overrides, name) ? overrides[name] : localRequire(name) });
  vm.runInContext(fs.readFileSync(file, "utf8"), context);
  return context.module.exports;
}

for (const backend of ["JSON", "MySQL"]) {
  test(`${backend} : la commande utilise la liste habituelle, la lecture historique reste exacte`, async () => {
    const byDate = { [habitualDate]: fresh, [deliveryDate]: old };
    let db;
    if (backend === "JSON") {
      db = loadModule("../lib/db", {
        "./mysql-db": { hasMySql: () => false },
        "fs/promises": {
          readFile: async (file) => JSON.stringify(String(file).endsWith("seed.json")
            ? { partners: [], products: [], productPrices: [] }
            : { partners: [], products: [], productPrices: [], productAllocations: Object.entries(byDate).flatMap(([date, rows]) => rows.map((row) => ({ ...row, partnerId: "p1", deliveryDate: date }))) }),
          mkdir: async () => {}, writeFile: async () => {}, rename: async () => {}
        }
      });
    } else {
      db = loadModule("../lib/mysql-db", { "mysql2/promise": { createPool: () => ({ execute: async (sql, params) => {
        assert.match(sql.trim(), /^select/i);
        return [(byDate[params[1]] || []).map((row) => ({ product_id: row.productId, quantity: row.quantity, visible: row.visible ? 1 : 0 }))];
      } }) } });
    }
    const current = await db.getProductAllocations({ partnerId: "p1", deliveryDate, inheritPrevious: true });
    assert.equal(current[0].quantity, 12);
    assert.equal(current[0].visible, true);
    const historical = await db.getProductAllocations({ partnerId: "p1", deliveryDate });
    assert.equal(historical[0].quantity, 3);
    assert.equal(historical[0].visible, false);
    delete byDate[habitualDate];
    const legacy = await db.getProductAllocations({ partnerId: "p1", deliveryDate, inheritPrevious: true });
    assert.equal(legacy[0].quantity, 3);
  });
}

async function apiFixture() {
  const records = new Map([[`p1:${deliveryDate}`, structuredClone(old)], [`p2:${deliveryDate}`, structuredClone(old)]]);
  const writes = [];
  const mocks = {
    "@/lib/db": {
      DEFAULT_AVAILABILITY_DATE: habitualDate,
      getOrders: async () => [], getAvailabilityMessage: async () => "",
      getPartners: async () => [], saveAvailabilityMessage: async () => {},
      getProductAllocations: async ({ partnerId, deliveryDate }) => records.get(`${partnerId}:${deliveryDate}`) || [],
      replaceProductAllocations: async ({ partnerId, deliveryDate, allocations }) => { writes.push({ partnerId, deliveryDate }); records.set(`${partnerId}:${deliveryDate}`, allocations); return allocations; }
    },
    "@/lib/auth": { isAdmin: () => true },
    "@/lib/mailer": { sendAvailabilityNotice: async () => { throw new Error("Un mail ne doit pas partir"); } },
    "@/lib/schedule": {},
    "@/lib/availability-scope": require("../lib/availability-scope"),
    "@/lib/partner-emails": {}
  };
  const context = vm.createContext({ require: (name) => { assert.ok(mocks[name], name); return mocks[name]; } });
  const source = fs.readFileSync(require.resolve("../pages/api/availability.js"), "utf8").replace("export default async function handler", "async function handler");
  vm.runInContext(source + "\nthis.handler = handler;", context);
  async function request(method, partnerId, date = deliveryDate, scope) {
    const result = {};
    const res = { setHeader() {}, status(code) { result.status = code; return this; }, json(data) { result.data = data; } };
    await context.handler({ method, query: { partnerId, deliveryDate: date }, body: { partnerId, deliveryDate: date, allocations: fresh, sendEmail: false, scope } }, res);
    return result;
  }
  return { request, writes, records };
}

test("l'API enregistre toujours la liste habituelle, même pour un ancien écran resté ouvert", async () => {
  const { request, writes, records } = await apiFixture();
  for (const [partnerId, scope] of [["p1", "delivery"], ["p2", undefined]]) {
    const saved = await request("POST", partnerId, deliveryDate, scope);
    assert.equal(saved.status, 200);
    assert.equal(saved.data.scope, "habitual");
    assert.equal(saved.data.email.sent, false);
    for (const date of [deliveryDate, "2026-12-10"]) {
      const loaded = await request("GET", partnerId, date);
      assert.equal(loaded.data.source, "habitual");
      assert.equal(loaded.data.allocations[0].quantity, 12);
    }
    assert.equal(records.get(`${partnerId}:${deliveryDate}`)[0].quantity, 3);
  }
  assert.equal(writes.length, 2);
  assert.ok(writes.every((write) => write.deliveryDate === habitualDate));
});
