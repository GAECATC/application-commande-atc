const { preparationProductKey, preparationProductName } = require("./preparation-products");

function normalize(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

const SATORIZ_IDS = new Set(["satoriz-la-ravoire", "satoriz-chambery"]);

function buildCrateSummary(orders, siteTotals = []) {
  const groups = new Map();
  const preparationOrders = siteTotals.length ? [...orders, { items: siteTotals }] : orders;
  for (const order of preparationOrders) for (const item of order.items || []) {
    // Le nom affiché peut être renommé ou abrégé dans le catalogue. Les règles de
    // conditionnement s'appuient donc aussi sur le nom mémorisé et l'identifiant stable.
    const name = normalize([item.productName, item.originalProductName, item.productId].filter(Boolean).join(" "));
    const unit = normalize(item.unit);
    let capacity;
    let type = "standard";
    const isSalad = /\b(laitue|laitues|salade|salades|batavia|batavias|iceberg|scarole|scaroles|frisee|lpa|ls)\b/.test(name) && /^(piece|pieces)$/.test(unit);
    if (isSalad) {
      const isSatoriz = SATORIZ_IDS.has(order.partnerId) || /\bsatoriz\b/.test(normalize(order.partnerName));
      type = isSatoriz ? "rouge" : "verte";
      capacity = type === "rouge" ? 6 : 12;
    } else if (unit === "kg") {
      const product = name.replace(/[-_’']/g, " ").replace(/\s+/g, " ");
      if (/\bmache\b/.test(product)) capacity = 1.1;
      else if (/\bpatates? douces?\b/.test(product)) { capacity = 20; type = "rouge"; }
      else if (/\bpoireaux?\b/.test(product)) { capacity = 10; type = "plateau"; }
      else if (/\bpdt\b|\bpommes? de terre\b/.test(product)) { capacity = 20; type = "plateau"; }
      else if (/\bpains? de sucre\b|\bpds\b/.test(product)) { capacity = 19; type = "verte"; }
      else if (/\btrevise\b/.test(product)) { capacity = 16; type = "verte"; }
      else if (/\bceleris? raves?\b/.test(product)) { capacity = 12; type = "pomme"; }
      else if (/\boignons?\b/.test(product)) { capacity = 30; type = "verte"; }
      else if (/\bnavets?\b/.test(product)) { capacity = 25; type = "verte"; }
      else if (/\bpanais\b/.test(product)) { capacity = 12; type = "pomme"; }
      else if (/\bcarottes?\b/.test(product)) { capacity = 15; type = "pomme"; }
      else if (/\b(daikons?|daicons?|radidaikons?|radidaicons?)\b/.test(product)) { capacity = 10; type = "plateau"; }
      else if (/\bradis noirs?\b/.test(product)) { capacity = 15; type = "pomme"; }
      else if (/\btomates? rondes?\b/.test(product)) capacity = 7;
      else if (/\btomates? anciennes?\b/.test(product)) capacity = 8;
      else if (/\baubergines?\b/.test(product)) capacity = 20;
      else if (/\bharicots?\b/.test(product)) capacity = 19;
      else if (/\bcourgettes?\b/.test(product)) capacity = 12.5;
    }
    const quantity = Number(item.quantity);
    if (!capacity || !Number.isFinite(quantity) || quantity <= 0) continue;
    const key = JSON.stringify([preparationProductKey(item), unit, type, capacity]);
    const row = groups.get(key) || { id: key, name: preparationProductName(item), unit: item.unit, type, capacity, isSalad, quantity: 0 };
    row.quantity += quantity;
    groups.set(key, row);
  }
  return Array.from(groups.values()).map((row) => {
    const quantity = Math.round(row.quantity * 1000000) / 1000000;
    // Comparer des valeurs entières évite qu'un poids de 3,3 kg soit interprété
    // comme deux caisses de 1,1 kg à cause des arrondis décimaux.
    const fullCrates = Math.floor(Math.round(quantity * 1000000) / Math.round(row.capacity * 1000000));
    const remainder = Math.max(0, Math.round((quantity - fullCrates * row.capacity) * 1000000) / 1000000);
    return { ...row, quantity, fullCrates, remainder, crateEquivalent: Math.round((quantity / row.capacity) * 100) / 100 };
  }).sort((a, b) => Number(b.isSalad) - Number(a.isSalad) || a.name.localeCompare(b.name, "fr") || a.type.localeCompare(b.type));
}

function countSaladCratesByType(rows) {
  return ["rouge", "verte"].reduce((counts, type) => {
    counts[type] = rows
      .filter((item) => item.isSalad && item.type === type)
      .reduce((sum, item) => sum + Math.ceil(item.quantity / item.capacity), 0);
    return counts;
  }, { rouge: 0, verte: 0 });
}

function formatCrateCount(row) {
  const count = row.crateEquivalent;
  const plural = count !== 1;
  const quantity = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(count);
  if (row.type === "plateau") return `${quantity} plateau${plural ? "x" : ""}`;
  const container = `caisse${plural ? "s" : ""}`;
  const type = row.type === "pomme" ? " pomme" : ["verte", "rouge"].includes(row.type) ? ` ${row.type}${plural ? "s" : ""}` : "";
  return `${quantity} ${container}${type}`;
}

module.exports = { buildCrateSummary, countSaladCratesByType, formatCrateCount };
