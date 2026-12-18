const test = require("node:test");
const assert = require("node:assert/strict");
const { getNextDelivery, getNextPartnerDelivery, getAdminDelivery, getOrderPreparationDate } = require("../lib/schedule");

test("the two Christmas deliveries advance by one day and close the previous evening in Paris", () => {
  for (const [at, deliveryDate, cutoffLabel] of [
    ["2026-12-20T22:59:00Z", "2026-12-21", "dimanche soir"],
    ["2026-12-20T23:00:00Z", "2026-12-23", "mardi soir"],
    ["2026-12-22T22:59:00Z", "2026-12-23", "mardi soir"],
    ["2026-12-22T23:00:00Z", "2026-12-29", "dimanche soir"],
    ["2026-12-28T10:00:00Z", "2026-12-31", "mercredi soir"]
  ]) {
    const delivery = getNextDelivery(new Date(at));
    assert.equal(delivery.deliveryDate, deliveryDate);
    assert.equal(delivery.cutoffLabel, cutoffLabel);
    assert.equal(delivery.period, deliveryDate === "2026-12-21" || deliveryDate === "2026-12-23" ? "après-midi" : undefined);
  }
});

test("new student and admin orders use the exceptional dates without changing existing orders", () => {
  const now = new Date("2026-12-18T10:00:00Z");
  const student = "panier-etudiant";
  const studentDelivery = getNextPartnerDelivery(student, now);
  assert.equal(studentDelivery.deliveryDate, "2026-12-23");
  assert.equal(studentDelivery.preparationDate, "2026-12-23");
  assert.equal(getNextPartnerDelivery(student, new Date("2026-12-23T09:00:00Z")).deliveryDate, "2026-12-31");
  assert.equal(getAdminDelivery(student, "2026-12-23", now).preparationDate, "2026-12-23");
  assert.equal(getAdminDelivery("regular", "2026-12-21", now).period, "après-midi");
  assert.throws(() => getAdminDelivery("regular", "2026-12-22", now), /lundi 21/);
  assert.throws(() => getAdminDelivery(student, "2026-12-24", now), /mercredi 23/);
  assert.equal(getOrderPreparationDate({ partnerId: "regular", deliveryDate: "2026-12-22" }), "2026-12-22");
  assert.equal(getNextPartnerDelivery("lixterrax", now).deliveryDate, "2026-12-23");
  assert.equal(getNextPartnerDelivery("panier-saint-genix", now).deliveryDate, "2026-12-25");
});
