const mysql = require("mysql2/promise");
const fs = require("node:fs/promises");
const path = require("node:path");
const { normalizeClickCollectOrder } = require("./click-collect-import");
const { getProducts } = require("./db");
const { buildOrderMatrix, groupPreparationTotals } = require("./preparation-products");
const { TIME_ZONE } = require("./schedule");
const defaultMappings = require("../data/prestashop-product-map.json");

let pool;
const parisDate = new Intl.DateTimeFormat("sv-SE", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

async function readConnection() {
  if (process.env.ATC_PRESTASHOP_HOST) {
    return {
      host: process.env.ATC_PRESTASHOP_HOST,
      database: process.env.ATC_PRESTASHOP_DATABASE,
      user: process.env.ATC_PRESTASHOP_USER,
      password: process.env.ATC_PRESTASHOP_PASSWORD,
      prefix: process.env.ATC_PRESTASHOP_PREFIX
    };
  }
  try {
    const file = path.join(process.cwd(), "data", ".atc-presta-private.json");
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function getSiteOrders() {
  const connection = await readConnection();
  if (!connection) return { status: "disabled", groups: [], reviews: [] };
  const { host, database, user, password, prefix } = connection;
  const { ATC_PRESTASHOP_PAID_STATES: paidStates = "2", ATC_PRESTASHOP_PRODUCT_MAP: productMap, ATC_PRESTASHOP_TLS: tls } = process.env;
  if (!host) throw new Error("Hôte PrestaShop absent");
  if (!database || !user || !password || !/^[a-zA-Z0-9_]*$/.test(prefix ?? "-") || !/^[1-9]\d*(,[1-9]\d*)*$/.test(paidStates || "")) {
    throw new Error("Configuration PrestaShop incomplète");
  }
  const mappings = parseMappings(productMap || JSON.stringify(defaultMappings));
  pool ||= mysql.createPool({ host, database, user, password, dateStrings: true,
    connectTimeout: 5000, connectionLimit: 2, queueLimit: 4, ssl: tls === "true" ? { minVersion: "TLSv1.2" } : undefined });
  const today = parisDate.format(new Date());
  const preparationOverrides = await readPreparationOverrides(today);
  const restoredIds = Object.keys(preparationOverrides);
  const states = paidStates.split(",").map(Number);
  // Les statuts sont configurés pour cette boutique. Une seule lecture capture
  // ensemble le créneau, l’état de la commande et ses lignes historiques.
  const sql = `
    SELECT o.id_order AS orderId, o.reference, o.date_upd AS updatedAt, o.total_paid_real AS amount,
      currency.iso_code AS currencyCode, o.id_customer AS customerId,
      CONCAT_WS(' ', customer.firstname, customer.lastname) AS customerName,
      slot.id_store AS storeId, CAST(slot.day AS CHAR) AS pickupDate, CAST(slot.hour AS CHAR) AS pickupTime,
      detail.id_order_detail AS lineId, detail.product_id AS productId, detail.product_attribute_id AS variantId,
      detail.product_name AS name, detail.product_quantity AS quantity,
      detail.product_quantity_refunded AS refunded, detail.product_quantity_return AS returned
    FROM ${prefix}orders o
    JOIN ${prefix}prestatill_drive_creneau slot ON slot.id_order = o.id_order AND slot.id_store > 0
    LEFT JOIN ${prefix}customer customer ON customer.id_customer = o.id_customer
    LEFT JOIN ${prefix}currency currency ON currency.id_currency = o.id_currency
    LEFT JOIN ${prefix}order_detail detail ON detail.id_order = o.id_order
    WHERE o.current_state IN (${states.map(() => "?").join(",")})
      AND (slot.day >= ?${restoredIds.length ? ` OR o.id_order IN (${restoredIds.map(() => "?").join(",")})` : ""})
    ORDER BY o.id_order, detail.id_order_detail`;
  const [[rows], catalogProducts] = await Promise.all([
    pool.query({ sql, timeout: 8000, values: [...states, today, ...restoredIds] }),
    getProducts({ includeHidden: true })
  ]);
  const products = [...catalogProducts, ...[...mappings.values()].filter((mapping) => mapping?.productName).map((mapping) => ({
    id: mapping.productId, name: mapping.productName, unit: mapping.unit, category: "Légumes feuilles"
  }))];
  return buildSiteOrders(rows, { mappings, products, today, preparationOverrides });
}

async function readPreparationOverrides(today) {
  let overrides;
  try {
    overrides = JSON.parse(await fs.readFile(path.join(process.cwd(), "data", "site-preparation-restorations.json"), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) throw new Error("Dates de préparation invalides");
  return Object.fromEntries(Object.entries(overrides).filter(([id, date]) => {
    if (!/^[1-9]\d*$/.test(id) || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)
      || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
      throw new Error("Date de préparation invalide");
    }
    return date >= today;
  }));
}

function parseMappings(value) {
  const parsed = JSON.parse(value || "{}");
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Correspondances PrestaShop invalides");
  return new Map(Object.entries(parsed).map(([sourceKey, item]) => {
    if (!/^\d+:\d+$/.test(sourceKey)) throw new Error("Référence de déclinaison PrestaShop invalide");
    if (item === null) return [sourceKey, null];
    if (!item || typeof item.productId !== "string" || typeof item.unit !== "string"
      || !Number.isFinite(item.quantityFactor) || item.quantityFactor <= 0) throw new Error("Correspondance PrestaShop invalide");
    return [sourceKey, { sourceKey, productId: item.productId, unit: item.unit, quantityFactor: item.quantityFactor,
      productName: item.productId === `prestashop:${sourceKey}` ? item.productName : undefined,
      excluded: item.excluded === true, approved: true }];
  }));
}

function buildSiteOrders(rows, { mappings, products, today, preparationOverrides = {} }) {
  const sources = new Map();
  for (const row of rows) {
    if ((preparationOverrides[row.orderId] || row.pickupDate) < today) continue;
    if (!sources.has(row.orderId)) sources.set(row.orderId, { header: row, slots: new Map(), lines: new Map() });
    const source = sources.get(row.orderId);
    const pickup = { storeId: row.storeId, date: row.pickupDate, time: row.pickupTime };
    source.slots.set(JSON.stringify(pickup), pickup);
    if (row.lineId != null) {
      const sourceKey = `${row.productId}:${row.variantId ?? 0}`;
      // Une correspondance nulle est une exclusion explicite. Une référence
      // absente passe par le contrôle des correspondances du normaliseur.
      source.lines.set(row.lineId, { ...row, sourceKey,
        isVegetable: mappings.get(sourceKey) !== null && mappings.get(sourceKey)?.excluded !== true });
    }
  }

  const result = { status: "connected", groups: [], reviews: [] };
  const byDate = new Map();
  const productById = new Map(products.map((product) => [product.id, product]));
  const config = { mappings: [...mappings.values()].filter(Boolean), products };
  for (const { header, slots, lines } of sources.values()) {
    const [pickup] = slots.values();
    const preparationDate = preparationOverrides[header.orderId] || pickup.date;
    const reference = header.reference || String(header.orderId);
    const items = [...lines.values()];
    if (slots.size !== 1) {
      result.reviews.push({ reference, issues: ["Plusieurs créneaux de retrait pour cette commande"] });
      continue;
    }
    const order = normalizeClickCollectOrder({ source: "prestashop", shop: "atc", externalId: header.orderId,
      updatedAt: header.updatedAt, paid: true, pickup, items, reference, customerName: header.customerName?.trim()
    }, config);
    if (order.state === "review") result.reviews.push({ reference, issues: [...new Set(order.issues)] });
    if (!order.deliveryDate) continue;
    const cents = Math.round(Number(header.amount) * 100);
    if (header.currencyCode !== "EUR" || !/^\d+(\.\d+)?$/.test(String(header.amount)) || !Number.isSafeInteger(cents)
      || items.some((item) => Number(item.refunded) > 0 || Number(item.returned) > 0)) {
      result.reviews.push({ reference, issues: ["Montant, remboursement ou retour à vérifier"] });
      continue;
    }
    const group = byDate.get(preparationDate) || { orders: [], preparedItems: [], totalCents: 0 };
    group.totalCents += cents;
    group.orders.push({
      partnerId: header.customerId ? String(header.customerId) : `order:${header.orderId}`,
      partnerName: header.customerName?.trim() || "Client Click & Collect",
      items: items.map((item) => {
        const mapping = mappings.get(item.sourceKey);
        const product = productById.get(mapping?.productId);
        const grams = product?.unit === "kg" && mapping.quantityFactor < 1;
        const factor = product ? mapping.quantityFactor * (grams ? 1000 : 1) : 1;
        return {
          productId: item.sourceKey, productName: item.name,
          unit: grams ? "g" : product?.unit || "unite",
          quantity: Math.round(Number(item.quantity) * factor * 1000000) / 1000000,
          category: product?.category
        };
      })
    });
    if (order.state === "ready") group.preparedItems.push(...order.items.map((item) => ({
      ...item, category: productById.get(item.productId).category
    })));
    byDate.set(preparationDate, group);
  }
  result.groups = [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([preparationDate, group]) => ({
    preparationDate, count: group.orders.length, total: group.totalCents / 100,
    totals: groupPreparationTotals(group.preparedItems),
    orderedTotals: groupPreparationTotals(group.orders.flatMap((order) => order.items)),
    matrix: buildOrderMatrix(group.orders)
  }));
  return result;
}

module.exports = { getSiteOrders, buildSiteOrders, parseMappings };
