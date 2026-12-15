const test = require("node:test");
const assert = require("node:assert/strict");
const { buildCrateSummary, countSaladCratesByType, formatCrateCount } = require("../lib/crate-summary");

test("les abréviations LPA et LS restent reconnues comme des laitues", () => {
  const rows = buildCrateSummary([
    {
      partnerId: "satoriz-chambery",
      partnerName: "Satoriz Chambéry",
      items: [{ productId: "laitue-plein-air-batavia-piece", productName: "LPA Batavia", unit: "piece", quantity: 14 }]
    },
    {
      partnerId: "epicerie-du-coin",
      partnerName: "Épicerie du Coin",
      items: [{ productId: "laitue-serre-rougette-piece", productName: "LS Rougette", unit: "piece", quantity: 25 }]
    }
  ]);

  assert.deepEqual(rows.map(({ name, type, capacity, quantity, fullCrates, remainder }) => (
    { name, type, capacity, quantity, fullCrates, remainder }
  )), [
    { name: "LPA Batavia", type: "rouge", capacity: 6, quantity: 14, fullCrates: 2, remainder: 2 },
    { name: "LS Rougette", type: "verte", capacity: 12, quantity: 25, fullCrates: 2, remainder: 1 }
  ]);
  assert.deepEqual(countSaladCratesByType(rows), { rouge: 3, verte: 3 });
});

test("un changement de nom affiché ne change pas le calcul des caisses", () => {
  const fullName = buildCrateSummary([{
    partnerId: "satoriz-la-ravoire",
    items: [{ productId: "laitue-plein-air-batavia-piece", productName: "Laitue plein air - Batavia", unit: "piece", quantity: 12 }]
  }]);
  const abbreviated = buildCrateSummary([{
    partnerId: "satoriz-la-ravoire",
    items: [{ productId: "laitue-plein-air-batavia-piece", productName: "LPA - Batavia", originalProductName: "Laitue plein air - Batavia", unit: "piece", quantity: 12 }]
  }]);

  assert.equal(fullName[0].fullCrates, 2);
  assert.equal(fullName[0].remainder, 0);
  assert.equal(abbreviated[0].fullCrates, fullName[0].fullCrates);
  assert.equal(abbreviated[0].remainder, fullName[0].remainder);
});

test("les autres conditionnements conservent leurs capacités", () => {
  const rows = buildCrateSummary([{
    partnerId: "client",
    items: [
      { productId: "tomate-ronde", productName: "Tomate ronde", unit: "kg", quantity: 15 },
      { productId: "tomate-ancienne", productName: "Tomate ancienne", unit: "kg", quantity: 17 },
      { productId: "aubergine", productName: "Aubergine", unit: "kg", quantity: 41 },
      { productId: "haricot-vert", productName: "Haricot vert", unit: "kg", quantity: 20 },
      { productId: "courgette", productName: "Courgette", unit: "kg", quantity: 51 }
    ]
  }]);
  const byId = new Map(rows.map((row) => [row.name, row]));

  assert.deepEqual([byId.get("Tomate ronde").capacity, byId.get("Tomate ronde").fullCrates, byId.get("Tomate ronde").remainder], [7, 2, 1]);
  assert.deepEqual([byId.get("Tomate ancienne").capacity, byId.get("Tomate ancienne").fullCrates, byId.get("Tomate ancienne").remainder], [8, 2, 1]);
  assert.deepEqual([byId.get("Aubergine").capacity, byId.get("Aubergine").fullCrates, byId.get("Aubergine").remainder], [20, 2, 1]);
  assert.deepEqual([byId.get("Haricot vert").capacity, byId.get("Haricot vert").fullCrates, byId.get("Haricot vert").remainder], [19, 1, 1]);
  assert.deepEqual([byId.get("Courgette").capacity, byId.get("Courgette").fullCrates, byId.get("Courgette").remainder], [12.5, 4, 1]);
});


test("les contenances confirmées distinguent caisses vertes, rouges, pomme et plateaux", () => {
  const rules = [
    ["Pain de sucre", 19, "verte"], ["Chicorée Trévise", 16, "verte"],
    ["Céleri-rave", 12, "pomme"], ["Oignons", 30, "verte"], ["Navets", 25, "verte"],
    ["Panais", 12, "pomme"], ["Carottes", 15, "pomme"],
    ["Patates douces", 20, "rouge"], ["Poireaux", 10, "plateau"],
    ["Radis noirs", 15, "pomme"], ["Pommes de terre", 20, "plateau"], ["Radis daïkon", 10, "plateau"]
  ];
  const rows = buildCrateSummary([{ items: rules.map(([productName, capacity]) => ({ productName, productId: productName, unit: "kg", quantity: capacity * 2 + 1 })) }]);
  assert.equal(rows.length, rules.length);
  for (const [name, capacity, type] of rules) {
    const row = rows.find((row) => row.name === name);
    assert.equal(row.capacity, capacity, name);
    assert.equal(row.type, type, name);
    assert.equal(row.fullCrates, 2, name);
    assert.equal(row.remainder, 1, name);
  }
  assert.equal(formatCrateCount({ crateEquivalent: 1, type: "plateau" }), "1 plateau");
  assert.equal(formatCrateCount({ crateEquivalent: 2.5, type: "plateau" }), "2,5 plateaux");
  assert.equal(formatCrateCount({ crateEquivalent: 2, type: "verte" }), "2 caisses vertes");
  assert.equal(formatCrateCount({ crateEquivalent: 1, type: "rouge" }), "1 caisse rouge");
  assert.equal(formatCrateCount({ crateEquivalent: 2, type: "pomme" }), "2 caisses pomme");
});

test("les abréviations, identifiants historiques et noms importés utilisent les mêmes contenances", () => {
  const rows = buildCrateSummary([{ items: [
    { productId: "pdt-conservation-kg", productName: "Ancienne référence renommée", unit: "kg", quantity: 41 },
    { productId: "file-item:test", productName: "Pomme de terre", unit: "kg", quantity: 95.9 },
    { productId: "celeri-rave-kg", productName: "Céleri", unit: "kg", quantity: 13 },
    { productId: "pds", productName: "PDS", unit: "kg", quantity: 20 },
    { productId: "renomme", productName: "Référence renommée", originalProductName: "Poireau", unit: "kg", quantity: 45.5 }
  ] }]);
  assert.equal(rows.find((row) => row.name === "Ancienne référence renommée").capacity, 20);
  assert.equal(rows.find((row) => row.name === "Pomme de terre").type, "plateau");
  assert.equal(rows.find((row) => row.name === "Céleri").type, "pomme");
  assert.equal(rows.find((row) => row.name === "PDS").capacity, 19);
  assert.equal(rows.find((row) => row.name === "Référence renommée").crateEquivalent, 4.55);
});

test("aucun poids n’est déduit pour les pièces, produits voisins ou quantités non valides", () => {
  const rows = buildCrateSummary([{ items: [
    { productName: "Céleri branche", unit: "kg", quantity: 12 },
    { productName: "Radis botte", unit: "kg", quantity: 15 },
    { productName: "Pain de sucre", unit: "piece", quantity: 19 },
    { productName: "Poireaux", unit: "kg", quantity: 0 },
    { productName: "Oignons", unit: "kg", quantity: -2 },
    { productName: "Carottes", unit: "kg", quantity: Infinity },
    { productName: "Navets", unit: "kg", quantity: "invalide" }
  ] }]);
  assert.equal(rows.length, 0);
});

test("les poids de plusieurs commandes sont cumulés avant le calcul des contenants", () => {
  const rows = buildCrateSummary([
    { partnerId: "a", items: [{ productId: "poireaux", productName: "Poireaux", unit: "kg", quantity: 6 }] },
    { partnerId: "b", items: [{ productId: "poireaux", productName: "Poireaux", unit: "kg", quantity: 9 }] }
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].quantity, 15);
  assert.equal(rows[0].capacity, 10);
  assert.equal(formatCrateCount(rows[0]), "1,5 plateaux");
});


test("daïkon et daïcon restent des plateaux de 10 kg, distincts des radis noirs", () => {
  for (const productName of ["Radis Daïkon", "Radis daïcons", "Radidaïcons"]) {
    const [row] = buildCrateSummary([{ items: [{ productName, unit: "kg", quantity: 25 }] }]);
    assert.equal(row.capacity, 10);
    assert.equal(row.type, "plateau");
    assert.equal(formatCrateCount(row), "2,5 plateaux");
  }
});

test("les quantités du site sont additionnées aux commandes professionnelles avant le calcul des caisses", () => {
  const pro = [{ partnerId: "pro", items: [
    { productId: "carotte", productName: "Carotte", unit: "kg", quantity: 12 },
    { productId: "mache", productName: "Mâche", unit: "kg", quantity: 2.6 }
  ] }];
  const site = [
    { productId: "autre-carotte", productName: "Carotte", unit: "kg", quantity: 3 },
    { productId: "mache-mesclum-kg", productName: "Mâche", unit: "kg", quantity: 0.7 },
    { productId: "laitue", productName: "Laitue batavia verte", unit: "piece", quantity: 12 }
  ];
  const rows = buildCrateSummary(pro, site);
  const carrot = rows.find((row) => row.name === "Carotte");
  assert.equal(carrot.quantity, 15);
  assert.equal(carrot.fullCrates, 1);
  const mache = rows.find((row) => row.name === "Mâche");
  assert.equal(mache.quantity, 3.3);
  assert.equal(mache.capacity, 1.1);
  assert.equal(mache.fullCrates, 3);
  assert.equal(mache.remainder, 0);
  assert.equal(formatCrateCount(mache), "3 caisses");
  assert.equal(rows.find((row) => row.isSalad).type, "verte");
  assert.equal(pro[0].items[1].quantity, 2.6);
  assert.equal(buildCrateSummary([], site).find((row) => row.name === "Mâche").quantity, 0.7);
});
