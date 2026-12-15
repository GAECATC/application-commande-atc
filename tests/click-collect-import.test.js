const test = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { importKey, importVersionDecision, normalizeClickCollectOrder, verifyImportSignature } = require("../lib/click-collect-import");

const order = {
  source: "prestashop", shop: "farm.invalid", externalId: "123", updatedAt: "2026-11-17T10:00:00Z",
  paid: true, cancelled: false, fulfilled: false, totalPaid: "9.90",
  pickup: { storeId: 1, date: "2026-11-19", time: "16:30:00" },
  items: [{ productId: 18, variantId: 88, name: "Chou — 500 g", quantity: 3, unitPrice: "3.30", isVegetable: true }]
};
const config = {
  mappings: [{ sourceKey: "18:88", productId: "chou", unit: "kg", quantityFactor: 0.5, approved: true }],
  products: [{ id: "chou", name: "Chou", unit: "kg" }]
};

test("trois sachets de 500 g donnent 1,5 kg sans recalculer le montant payé", () => {
  const result = normalizeClickCollectOrder(order, config);
  assert.equal(result.state, "ready");
  assert.equal(result.items[0].quantity, 1.5);
  assert.equal(result.items[0].sourceQuantity, 3);
  assert.equal(result.items[0].sourceUnitPrice, "3.30");
  assert.equal(result.totalPaid, "9.90");
  assert.equal(result.deliveryDate, "2026-11-19");
});

test("les retraits exceptionnels, le matin et aux autres points sont préparés à leur date de retrait", () => {
  for (const pickup of [
    { storeId: 9, date: "2026-11-19", time: "15:00" },
    { storeId: 1, date: "2026-12-23", time: "15:00" },
    { storeId: 1, date: "2026-11-19", time: "09:00" }
  ]) {
    const result = normalizeClickCollectOrder({ ...order, pickup }, config);
    assert.equal(result.state, "ready");
    assert.equal(result.deliveryDate, pickup.date);
  }
  assert.equal(normalizeClickCollectOrder({ ...order, pickup: { storeId: 1, date: "2026-11-23", time: "15:00" } }, config).state, "ready");
});

test("les commandes non payées, déjà remises ou annulées sont écartées", () => {
  for (const patch of [{ paid: false }, { fulfilled: true }]) {
    assert.equal(normalizeClickCollectOrder({ ...order, ...patch }, config).state, "excluded");
  }
  assert.equal(normalizeClickCollectOrder({ ...order, cancelled: true }, config).state, "cancelled");
});

test("un produit inconnu ou une correspondance non approuvée ne produit aucun total partiel", () => {
  const result = normalizeClickCollectOrder({ ...order, items: [...order.items, { ...order.items[0], productId: 99 }] }, config);
  assert.equal(result.state, "review");
  assert.equal(result.items.length, 0);
  assert.equal(normalizeClickCollectOrder(order, { ...config, mappings: [{ ...config.mappings[0], approved: false }] }).state, "review");
  assert.equal(normalizeClickCollectOrder(order, { ...config, products: [{ ...config.products[0], unit: "piece" }] }).state, "review");
});

test("les produits hors légumes sont exclus explicitement, une catégorie inconnue bloque", () => {
  const nonVegetable = { ...order.items[0], isVegetable: false };
  const result = normalizeClickCollectOrder({ ...order, items: [...order.items, nonVegetable] }, config);
  assert.equal(result.state, "ready");
  assert.equal(result.excludedLines, 1);
  assert.equal(result.items[0].quantity, 1.5);
  assert.equal(normalizeClickCollectOrder({ ...order, items: [nonVegetable] }, config).state, "excluded");
  assert.equal(normalizeClickCollectOrder({ ...order, items: [{ ...order.items[0], isVegetable: undefined }] }, config).state, "review");
});

test("une date impossible et un créneau absent ne sont jamais remplacés par la livraison professionnelle", () => {
  for (const pickup of [{ ...order.pickup, date: "2026-02-30" }, { ...order.pickup, time: "" }]) {
    assert.equal(normalizeClickCollectOrder({ ...order, pickup }, config).state, "review");
  }
});

test("une ancienne notification ne remplace pas une annulation plus récente", () => {
  const cancelled = { ...order, cancelled: true, updatedAt: "2026-11-17T11:00:00Z" };
  assert.equal(importVersionDecision(order, cancelled), "update");
  assert.equal(importVersionDecision(cancelled, order), "ignore-stale");
  assert.equal(importVersionDecision(order, structuredClone(order)), "ignore-duplicate");
  assert.equal(importVersionDecision(order, { ...order, paid: false }), "review-conflict");
  assert.notEqual(importKey(order), importKey({ ...order, source: "shopify" }));
});

test("une signature invalide, un corps altéré ou une notification trop ancienne sont refusés", () => {
  const secret = "test-secret-only";
  const rawBody = Buffer.from(JSON.stringify(order));
  const timestamp = "1794910000";
  const signature = createHmac("sha256", secret).update(`${timestamp}.`).update(rawBody).digest("hex");
  const args = { secret, rawBody, timestamp, signature, now: Number(timestamp) * 1000 };
  assert.equal(verifyImportSignature(args), true);
  assert.equal(verifyImportSignature({ ...args, rawBody: Buffer.from("changed") }), false);
  assert.equal(verifyImportSignature({ ...args, signature: "a".repeat(64) }), false);
  assert.equal(verifyImportSignature({ ...args, now: args.now + 301000 }), false);
  assert.equal(verifyImportSignature({ ...args, secret: "" }), false);
});
