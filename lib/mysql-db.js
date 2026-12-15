const { normalizeFileBasket, fileProductsFromItems, fileProductsFromSnapshots } = require("./file-baskets");
const mysql = require("mysql2/promise");
const { randomUUID } = require("crypto");
const { resolveProductCategory } = require("./product-categories");
const { normalizeOrderComment } = require("./order-comment");
const { buildBasketEditMetadataItem, buildBasketMetadataItems, isBasketMetadataItem, splitBasketMetadata } = require("./order-baskets");

let pool;
let orderCommentColumnReady;
let basketTablesReady;
let clientGroupTablesReady;
let availabilityMessageTableReady;
let preparationChecklistTableReady;
const DEFAULT_AVAILABILITY_DATE = "1900-01-01";

function hasMySql() {
  return Boolean(
    process.env.MYSQL_HOST &&
    process.env.MYSQL_DATABASE &&
    process.env.MYSQL_USER &&
    process.env.MYSQL_PASSWORD
  );
}

function getPool() {
  if (!pool) {
    pool = mysql.createPool({
      host: process.env.MYSQL_HOST,
      port: Number(process.env.MYSQL_PORT || 3306),
      database: process.env.MYSQL_DATABASE,
      user: process.env.MYSQL_USER,
      password: process.env.MYSQL_PASSWORD,
      waitForConnections: true,
      connectionLimit: Number(process.env.MYSQL_CONNECTION_LIMIT || 5),
      charset: "utf8mb4",
      dateStrings: true
    });
  }
  return pool;
}

function normalizePartner(row) {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    email: row.email || "",
    billingName: row.billing_name || "",
    billingAddress: row.billing_address || "",
    siret: row.siret || "",
    vatNumber: row.vat_number || "",
    active: Boolean(row.active),
    priceListId: row.price_list_id
  };
}

function normalizeProduct(row) {
  return {
    id: row.id,
    name: row.name,
    category: resolveProductCategory(row),
    unit: row.unit,
    stock: Number(row.stock),
    active: Boolean(row.listed) || (row.active !== 0 && row.active !== false),
    sortOrder: Number(row.sort_order || 0),
    price: Number(row.price || 0),
    listed: row.listed === undefined ? undefined : Boolean(row.listed)
  };
}

function normalizeOrder(row, items) {
  const split = splitBasketMetadata(items);
  return {
    id: row.id,
    partnerId: row.partner_id,
    deliveryDate: row.delivery_date,
    harvestDay: row.harvest_day,
    status: row.status,
    createdAt: fromMySqlDateTime(row.created_at),
    total: Number(row.total),
    comment: row.customer_comment || "",
    items: split.items,
    baskets: split.baskets,
    basketCompositionEdited: split.basketCompositionEdited
  };
}

async function ensureOrderCommentColumn() {
  if (!orderCommentColumnReady) {
    orderCommentColumnReady = (async () => {
      const rows = await query(
        `select 1 from information_schema.columns
         where table_schema = database() and table_name = 'orders' and column_name = 'customer_comment'
         limit 1`
      );
      if (!rows.length) await getPool().execute("alter table orders add column customer_comment text null after total");
    })().catch((error) => {
      orderCommentColumnReady = null;
      throw error;
    });
  }
  return orderCommentColumnReady;
}

async function ensureBasketTables() {
  if (!basketTablesReady) {
    basketTablesReady = (async () => {
      const existingTables = await query(
        `select table_name from information_schema.tables
         where table_schema = database() and table_name in ('basket_templates', 'basket_template_items')`
      );
      if (existingTables.length === 2) return;
      await query(`create table if not exists basket_templates (
        id varchar(191) primary key,
        name varchar(255) not null,
        partner_id varchar(191) not null,
        active tinyint(1) not null default 1,
        constraint basket_templates_partner_fk foreign key (partner_id) references partners(id) on delete cascade
      ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci`);
      await query(`create table if not exists basket_template_items (
        basket_id varchar(191) not null,
        product_id varchar(191) not null,
        quantity decimal(10, 2) not null,
        sort_order int not null default 0,
        primary key (basket_id, product_id),
        constraint basket_template_items_basket_fk foreign key (basket_id) references basket_templates(id) on delete cascade,
        constraint basket_template_items_product_fk foreign key (product_id) references products(id) on delete cascade
      ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci`);
    })().catch((error) => {
      basketTablesReady = null;
      throw error;
    });
  }
  return basketTablesReady;
}

async function ensureClientGroupTables() {
  if (!clientGroupTablesReady) {
    clientGroupTablesReady = (async () => {
      await query(`create table if not exists client_groups (
        id varchar(191) primary key,
        name varchar(255) not null
      ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci`);
      await query(`create table if not exists client_group_members (
        group_id varchar(191) not null,
        partner_id varchar(191) not null,
        primary key (group_id, partner_id),
        constraint client_group_members_group_fk foreign key (group_id) references client_groups(id) on delete cascade,
        constraint client_group_members_partner_fk foreign key (partner_id) references partners(id) on delete cascade
      ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci`);
    })().catch((error) => { clientGroupTablesReady = null; throw error; });
  }
  return clientGroupTablesReady;
}

async function ensureAvailabilityMessageTable() {
  if (!availabilityMessageTableReady) availabilityMessageTableReady = query(`create table if not exists availability_messages (
    delivery_date date not null, partner_id varchar(191) not null, message text not null,
    primary key (delivery_date, partner_id),
    constraint availability_messages_partner_fk foreign key (partner_id) references partners(id) on delete cascade
  ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci`).catch((error) => { availabilityMessageTableReady = null; throw error; });
  return availabilityMessageTableReady;
}

async function ensurePreparationChecklistTable() {
  if (!preparationChecklistTableReady) preparationChecklistTableReady = (async () => {
    const existing = await query(
      `select 1 from information_schema.tables
       where table_schema = database() and table_name = 'preparation_checklist'
       limit 1`
    );
    if (existing.length) return;
    await query(`create table preparation_checklist (
      delivery_date date not null, item_key varchar(512) not null,
      primary key (delivery_date, item_key)
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci`);
  })().catch((error) => { preparationChecklistTableReady = null; throw error; });
  return preparationChecklistTableReady;
}

async function getPreparationChecks(deliveryDate) {
  await ensurePreparationChecklistTable();
  const rows = await query("select item_key from preparation_checklist where delivery_date = ?", [deliveryDate]);
  return rows.map((row) => row.item_key);
}

async function setPreparationCheck({ deliveryDate, itemKey, checked }) {
  await ensurePreparationChecklistTable();
  if (checked) await getPool().execute("insert ignore into preparation_checklist (delivery_date, item_key) values (?, ?)", [deliveryDate, itemKey]);
  else await getPool().execute("delete from preparation_checklist where delivery_date = ? and item_key = ?", [deliveryDate, itemKey]);
  return { deliveryDate, itemKey, checked: Boolean(checked) };
}

async function clearPreparationChecks(deliveryDate) {
  await ensurePreparationChecklistTable();
  await getPool().execute("delete from preparation_checklist where delivery_date = ? and item_key not like 'site:%'", [deliveryDate]);
}

function toMySqlDateTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toISOString().replace("T", " ").replace("Z", "");
}

function fromMySqlDateTime(value) {
  if (!value || typeof value !== "string") return value;
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(value)) return value;
  return `${value.replace(" ", "T")}Z`;
}

function normalizeOrderItem(row) {
  return {
    id: row.id,
    orderId: row.order_id,
    productId: row.product_id,
    productName: row.product_name,
    category: row.category,
    unit: row.unit,
    quantity: Number(row.quantity),
    unitPrice: Number(row.unit_price)
  };
}

async function query(sql, params = []) {
  const [rows] = await getPool().execute(sql, params);
  return rows;
}

async function getPartners() {
  const rows = await query("select * from partners order by name asc");
  return rows.map(normalizePartner);
}

async function upsertPartner(partner) {
  const record = {
    id: partner.id,
    name: partner.name,
    code: partner.code,
    email: partner.email || "",
    billingName: partner.billingName || "",
    billingAddress: partner.billingAddress || "",
    siret: partner.siret || "",
    vatNumber: partner.vatNumber || "",
    active: partner.active !== false,
    priceListId: partner.priceListId,
    originalId: partner.originalId || partner.id
  };
  if (!record.id || !record.name || !record.code || !record.priceListId) throw new Error("Client incomplet");

  if (record.originalId !== record.id) {
    const connection = await getPool().getConnection();
    try {
      await connection.beginTransaction();
      const [existing] = await connection.execute("select id from partners where id = ? limit 1", [record.id]);
      if (existing.length) throw new Error("Cet identifiant client existe déjà");
      const [source] = await connection.execute("select id from partners where id = ? limit 1", [record.originalId]);
      if (!source.length) throw new Error("Client introuvable");

      await connection.execute(
        `insert into partners
          (id, name, code, email, billing_name, billing_address, siret, vat_number, active, price_list_id)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          record.id,
          record.name,
          record.code,
          record.email,
          record.billingName,
          record.billingAddress,
          record.siret,
          record.vatNumber,
          record.active ? 1 : 0,
          record.priceListId
        ]
      );
      await connection.execute("update orders set partner_id = ? where partner_id = ?", [record.id, record.originalId]);
      await connection.execute("update product_allocations set partner_id = ? where partner_id = ?", [record.id, record.originalId]);
      await connection.execute("delete from partners where id = ?", [record.originalId]);
      await connection.commit();
      return { ...record, originalId: undefined };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  await query(
    `insert into partners
      (id, name, code, email, billing_name, billing_address, siret, vat_number, active, price_list_id)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     on duplicate key update
      name = values(name),
      code = values(code),
      email = values(email),
      billing_name = values(billing_name),
      billing_address = values(billing_address),
      siret = values(siret),
      vat_number = values(vat_number),
      active = values(active),
      price_list_id = values(price_list_id)`,
    [
      record.id,
      record.name,
      record.code,
      record.email,
      record.billingName,
      record.billingAddress,
      record.siret,
      record.vatNumber,
      record.active ? 1 : 0,
      record.priceListId
    ]
  );
  return record;
}

async function deletePartner(partnerId) {
  const orderRows = await query("select count(*) as count from orders where partner_id = ?", [partnerId]);
  if (Number(orderRows[0]?.count || 0) > 0) {
    const error = new Error("Ce client possède des commandes. Désactivez-le pour conserver son historique.");
    error.code = "CLIENT_HAS_ORDERS";
    throw error;
  }
  const [result] = await getPool().execute("delete from partners where id = ?", [partnerId]);
  if (!result.affectedRows) throw new Error("Client introuvable");
  return { id: partnerId };
}

async function getPartnerByCredentials(id, code) {
  const rows = await query("select * from partners where id = ? and binary code = binary ? and active = 1 limit 1", [id, code]);
  return rows[0] ? normalizePartner(rows[0]) : undefined;
}

async function getPriceLists() {
  return query("select id, name from price_lists order by name asc");
}

async function createPriceList({ id, name }) {
  await query("insert into price_lists (id, name) values (?, ?)", [id, name]);
  return { id, name };
}

async function renamePriceList({ id, name }) {
  const result = await query("update price_lists set name = ? where id = ?", [name, id]);
  if (!result.affectedRows) throw new Error("Grille tarifaire introuvable");
  return { id, name };
}

async function deletePriceList(id) {
  const result = await query("delete from price_lists where id = ?", [id]);
  if (!result.affectedRows) throw new Error("Grille tarifaire introuvable");
  return { id };
}

async function renameProductCategory({ currentName, nextName }) {
  const result = await query("update products set category = ? where category = ?", [nextName, currentName]);
  return { currentName, nextName, updatedProducts: result.affectedRows };
}

async function deleteProductCategory(name) {
  const result = await query("update products set category = 'Autres' where category = ?", [name]);
  return { name, updatedProducts: result.affectedRows };
}

async function getProductPrices(priceListId) {
  const rows = await query("select * from product_prices where price_list_id = ?", [priceListId]);
  return rows.map((row) => ({
    priceListId: row.price_list_id,
    productId: row.product_id,
    price: Number(row.price),
    listed: Boolean(row.listed)
  }));
}

async function getProductAllocations({ partnerId, deliveryDate, inheritPrevious = false }) {
  try {
    let rows = await query(
      `select product_id, quantity, visible from product_allocations
       where partner_id = ? and delivery_date = ?`,
      [partnerId, inheritPrevious ? DEFAULT_AVAILABILITY_DATE : deliveryDate]
    );
    if (!rows.length && inheritPrevious) {
      rows = await query(
        `select product_id, quantity, visible from product_allocations
         where partner_id = ? and delivery_date = ?`,
        [partnerId, deliveryDate]
      );
    }
    if (!rows.length && inheritPrevious) {
      const previousDates = await query(
        `select delivery_date from product_allocations
         where partner_id = ? and delivery_date > ? and delivery_date < ?
         group by delivery_date order by delivery_date desc limit 1`,
        [partnerId, DEFAULT_AVAILABILITY_DATE, deliveryDate]
      );
      if (previousDates[0]?.delivery_date) {
        rows = await query(
          `select product_id, quantity, visible from product_allocations
           where partner_id = ? and delivery_date = ?`,
          [partnerId, previousDates[0].delivery_date]
        );
      }
    }
    return rows.map((row) => ({
      productId: row.product_id,
      quantity: Number(row.quantity),
      visible: Boolean(row.visible)
    }));
  } catch (error) {
    if (error.code === "ER_NO_SUCH_TABLE") return [];
    throw error;
  }
}

async function getAvailabilityMessage({ partnerId, deliveryDate }) {
  await ensureAvailabilityMessageTable();
  const rows = await query("select message from availability_messages where partner_id = ? and delivery_date = ?", [partnerId, deliveryDate]);
  return rows[0]?.message || "";
}

async function saveAvailabilityMessage({ partnerId, deliveryDate, message }) {
  await ensureAvailabilityMessageTable();
  await getPool().execute(`insert into availability_messages (delivery_date, partner_id, message) values (?, ?, ?)
    on duplicate key update message = values(message)`, [deliveryDate, partnerId, String(message || "").trim()]);
  return String(message || "").trim();
}

async function getBasketTemplates({ partnerId, includeInactive = false } = {}) {
  try {
    await ensureBasketTables();
    const params = [];
    const filters = [];
    if (partnerId) { filters.push("bt.partner_id = ?"); params.push(partnerId); }
    if (!includeInactive) filters.push("bt.active = 1");
    const templates = await query(
      `select bt.* from basket_templates bt${filters.length ? ` where ${filters.join(" and ")}` : ""} order by bt.name asc`,
      params
    );
    if (!templates.length) return [];
    const placeholders = templates.map(() => "?").join(",");
    const items = await query(
      `select * from basket_template_items where basket_id in (${placeholders}) order by sort_order asc`,
      templates.map((item) => item.id)
    );
    return templates.map((template) => template.file_composition ? {
      ...normalizeFileBasket({ id: template.id, name: template.name, partnerId: template.partner_id, sourceKey: template.file_key, active: Boolean(template.active), revision: template.revision, items: typeof template.file_composition === "string" ? JSON.parse(template.file_composition) : template.file_composition })
    } : ({
      id: template.id,
      name: template.name,
      partnerId: template.partner_id,
      active: Boolean(template.active),
      items: items.filter((item) => item.basket_id === template.id).map((item) => ({
        productId: item.product_id,
        quantity: Number(item.quantity),
        sortOrder: Number(item.sort_order || 0)
      }))
    }));
  } catch (error) {
    if (error.code === "ER_NO_SUCH_TABLE") return [];
    throw error;
  }
}

async function upsertBasketTemplate(template) {
  await ensureBasketTables();
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(
      `insert into basket_templates (id, name, partner_id, active) values (?, ?, ?, ?)
       on duplicate key update name = values(name), partner_id = values(partner_id), active = values(active)`,
      [template.id, template.name, template.partnerId, template.active ? 1 : 0]
    );
    await connection.execute("delete from basket_template_items where basket_id = ?", [template.id]);
    for (const item of template.items) {
      await connection.execute(
        "insert into basket_template_items (basket_id, product_id, quantity, sort_order) values (?, ?, ?, ?)",
        [template.id, item.productId, item.quantity, item.sortOrder]
      );
    }
    await connection.commit();
    return template;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function saveFileBasketTemplates({ partnerId, baskets, expected }) {
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const [existing] = await connection.execute("select * from basket_templates where partner_id = ? for update", [partnerId]);
    const saved = [];
    for (const basket of baskets) {
      const old = existing.find((b) => b.file_key === basket.sourceKey);
      if (Number(expected[basket.sourceKey]) !== Number(old?.revision || 0)) throw new Error("Composition modifiée depuis l’aperçu. Rechargez l’aperçu avant d’enregistrer.");
      if (basket.id && basket.id !== old?.id) throw new Error("Panier importé introuvable");
      if (existing.some((b) => b.id !== old?.id && b.name.trim().toLowerCase() === basket.name.toLowerCase())) throw new Error(`Panier déjà enregistré : ${basket.name}`);
      const record = { ...basket, id: old?.id || randomUUID(), active: basket.active, revision: Number(old?.revision || 0) + 1 };
      if (old) await connection.execute("update basket_templates set name = ?, active = ?, file_composition = ?, revision = ? where id = ?", [record.name, record.active ? 1 : 0, JSON.stringify(record.items), record.revision, record.id]);
      else await connection.execute("insert into basket_templates (id, name, partner_id, active, file_key, file_composition, revision) values (?, ?, ?, ?, ?, ?, ?)", [record.id, record.name, partnerId, record.active ? 1 : 0, record.sourceKey, JSON.stringify(record.items), record.revision]);
      saved.push(record);
    }
    await connection.commit();
    return saved;
  } catch (error) {
    await connection.rollback();
    if (["ER_BAD_FIELD_ERROR", "ER_NO_SUCH_TABLE"].includes(error.code)) throw new Error("Stockage des compositions importées non installé. Migration à effectuer après sauvegarde.");
    throw error;
  } finally { connection.release(); }
}

async function deleteBasketTemplate(id) {
  await ensureBasketTables();
  await query("delete from basket_templates where id = ?", [id]);
  return { id };
}

async function getClientGroups() {
  await ensureClientGroupTables();
  const [groups, members] = await Promise.all([
    query("select id, name from client_groups order by name asc"),
    query("select group_id, partner_id from client_group_members order by partner_id asc")
  ]);
  return groups.map((group) => ({
    id: group.id,
    name: group.name,
    memberIds: members.filter((member) => member.group_id === group.id).map((member) => member.partner_id)
  }));
}

async function upsertClientGroup(group) {
  await ensureClientGroupTables();
  const record = {
    id: String(group.id || randomUUID()),
    name: String(group.name || "").trim(),
    memberIds: Array.from(new Set((group.memberIds || []).map(String).filter(Boolean)))
  };
  if (!record.name || !record.memberIds.length) throw new Error("Nom du groupe et au moins un client requis");
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(
      "insert into client_groups (id, name) values (?, ?) on duplicate key update name = values(name)",
      [record.id, record.name]
    );
    await connection.execute("delete from client_group_members where group_id = ?", [record.id]);
    for (const partnerId of record.memberIds) {
      await connection.execute("insert into client_group_members (group_id, partner_id) values (?, ?)", [record.id, partnerId]);
    }
    await connection.commit();
    return record;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function deleteClientGroup(id) {
  await ensureClientGroupTables();
  const [result] = await getPool().execute("delete from client_groups where id = ?", [id]);
  if (!result.affectedRows) throw new Error("Groupe introuvable");
  return { id };
}

async function replaceProductAllocations({ partnerId, deliveryDate, allocations }) {
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(
      "delete from product_allocations where partner_id = ? and delivery_date = ?",
      [partnerId, deliveryDate]
    );
    for (const allocation of allocations) {
      await connection.execute(
        `insert into product_allocations (delivery_date, partner_id, product_id, quantity, visible)
         values (?, ?, ?, ?, ?)`,
        [deliveryDate, partnerId, allocation.productId, Number(allocation.quantity), allocation.visible !== false ? 1 : 0]
      );
    }
    await connection.commit();
    return getProductAllocations({ partnerId, deliveryDate });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

function buildProductsQuery({ includeHidden = false, priceListId } = {}) {
  const params = [];
  let sql = "select p.*";
  if (priceListId) sql += ", pp.price, coalesce(pp.listed, 0) as listed";
  sql += " from products p";
  if (priceListId) {
    sql += includeHidden
      ? " left join product_prices pp on pp.product_id = p.id and pp.price_list_id = ?"
      : " inner join product_prices pp on pp.product_id = p.id and pp.price_list_id = ? and pp.listed = 1";
    params.push(priceListId);
  }
  if (!includeHidden && !priceListId) sql += " where p.active = 1";
  sql += " order by p.sort_order asc";
  return { sql, params };
}

async function getProducts(options = {}) {
  const { sql, params } = buildProductsQuery(options);
  const rows = await query(sql, params);
  return rows.map(normalizeProduct);
}

async function upsertProduct(product) {
  const existingRows = await query("select active from products where id = ? limit 1", [product.id]);
  const active = Object.hasOwn(product, "active") ? Boolean(product.active) : existingRows[0]?.active !== 0;
  const record = {
    id: product.id,
    name: product.name,
    category: product.category,
    unit: product.unit,
    stock: Number(product.stock || 0),
    active,
    sortOrder: Number(product.sortOrder || 100)
  };

  await query(
    `insert into products (id, name, category, unit, stock, active, sort_order)
     values (?, ?, ?, ?, ?, ?, ?)
     on duplicate key update
      name = values(name),
      category = values(category),
      unit = values(unit),
      stock = values(stock),
      active = values(active),
      sort_order = values(sort_order)`,
    [record.id, record.name, record.category, record.unit, record.stock, record.active ? 1 : 0, record.sortOrder]
  );
  if (product.priceListId) await upsertProductPrice(product.priceListId, record.id, Number(product.price || 0));
  return { ...record, price: Number(product.price || 0) };
}

async function upsertProductPrice(priceListId, productId, price) {
  await query(
    `insert into product_prices (price_list_id, product_id, price, listed)
     values (?, ?, ?, 1)
     on duplicate key update price = values(price), listed = 1`,
    [priceListId, productId, Number(price)]
  );
}

async function deleteProductPrice(priceListId, productId) {
  if (!priceListId || !productId) throw new Error("Grille tarifaire et produit requis");
  await query("update product_prices set listed = 0 where price_list_id = ? and product_id = ?", [priceListId, productId]);
  return { priceListId, productId };
}

async function deleteProduct(productId) {
  if (!productId) throw new Error("Produit requis");
  const [result] = await getPool().execute("delete from products where id = ?", [productId]);
  if (result.affectedRows === 0) throw new Error("Produit introuvable");
  return { id: productId };
}

async function buildOrderItemsForPartner(partnerId, items, allowedBasketProductIds = new Set(), fileProducts = []) {
  const partnerRows = await query("select * from partners where id = ? and active = 1 limit 1", [partnerId]);
  const partner = partnerRows[0] ? normalizePartner(partnerRows[0]) : null;
  if (!partner) throw new Error("Partenaire inconnu");

  const products = await getProducts({ includeHidden: true, priceListId: partner.priceListId });
  const productById = new Map([...products, ...fileProducts].map((product) => [product.id, product]));
  const cleanItems = items
    .map((item) => ({ product: productById.get(item.productId), quantity: Number(item.quantity) }))
    .filter((item) => item.product && (item.product.active || allowedBasketProductIds.has(item.product.id)) && item.quantity > 0);

  if (cleanItems.length === 0) throw new Error("Commande vide");

  return cleanItems.map((item) => ({
    id: randomUUID(),
    productId: item.product.id,
    productName: item.product.name,
    category: item.product.category,
    unit: item.product.unit,
    quantity: item.quantity,
    unitPrice: item.product.price
  }));
}

function calculateOrderTotal(items) {
  return items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
}

async function insertOrderItems(connection, orderItems) {
  for (const item of orderItems) {
    await connection.execute(
      `insert into order_items
        (id, order_id, product_id, product_name, category, unit, quantity, unit_price)
       values (?, ?, ?, ?, ?, ?, ?, ?)`,
      [item.id, item.orderId, item.productId, item.productName, item.category, item.unit, item.quantity, item.unitPrice]
    );
  }
}

async function createOrder({ partnerId, deliveryDate, harvestDay, items, comment, basketSnapshots = [], allowedProductIds = [] }) {
  await ensureOrderCommentColumn();
  const allowedBasketProductIds = new Set([...allowedProductIds, ...basketSnapshots.flatMap((basket) => basket.items || []).map((item) => item.productId)]);
  const cleanItems = await buildOrderItemsForPartner(partnerId, items, allowedBasketProductIds, fileProductsFromSnapshots(basketSnapshots));
  const order = {
    id: randomUUID(),
    partnerId,
    deliveryDate,
    harvestDay,
    status: "active",
    createdAt: new Date().toISOString(),
    total: calculateOrderTotal(cleanItems),
    comment: normalizeOrderComment(comment)
  };
  const orderItems = cleanItems.map((item) => ({ ...item, orderId: order.id }));
  const metadataItems = buildBasketMetadataItems(order.id, basketSnapshots);

  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(
      `insert into orders (id, partner_id, delivery_date, harvest_day, status, created_at, total, customer_comment)
       values (?, ?, ?, ?, ?, ?, ?, ?)`,
      [order.id, order.partnerId, order.deliveryDate, order.harvestDay, order.status, toMySqlDateTime(order.createdAt), order.total, order.comment]
    );
    await insertOrderItems(connection, [...orderItems, ...metadataItems]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return { ...order, items: orderItems, baskets: basketSnapshots };
}

async function updateOrder({ orderId, partnerId, items, comment, allowedProductIds = [] }) {
  await ensureOrderCommentColumn();
  const previous = (await getOrders({ partnerId })).find((order) => order.id === orderId);
  if (!previous) throw new Error("Commande introuvable");
  const cleanItems = await buildOrderItemsForPartner(partnerId, items, new Set(allowedProductIds), fileProductsFromItems(previous.items));
  const total = calculateOrderTotal(cleanItems);
  const orderItems = cleanItems.map((item) => ({ ...item, orderId }));

  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const [orders] = await connection.execute(
      "select * from orders where id = ? and partner_id = ? and status = 'active' limit 1",
      [orderId, partnerId]
    );
    if (!orders[0]) throw new Error("Commande introuvable");
    const [existingItemRows] = await connection.execute("select * from order_items where order_id = ?", [orderId]);
    const basketMetadataItems = existingItemRows.map(normalizeOrderItem).filter(isBasketMetadataItem);
    if (basketMetadataItems.length && !basketMetadataItems.some((item) => item.category === "__basket_edit__")) {
      basketMetadataItems.push(buildBasketEditMetadataItem(orderId));
    }
    if (comment === undefined) {
      await connection.execute("update orders set total = ? where id = ?", [total, orderId]);
    } else {
      await connection.execute("update orders set total = ?, customer_comment = ? where id = ?", [total, normalizeOrderComment(comment), orderId]);
    }
    await connection.execute("delete from order_items where order_id = ?", [orderId]);
    await insertOrderItems(connection, [...orderItems, ...basketMetadataItems]);
    await connection.commit();
    return { ...normalizeOrder(orders[0], [...orderItems, ...basketMetadataItems]), total };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function changeOrderStatus({ orderId, partnerId, status }) {
  await ensureOrderCommentColumn();
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const [orders] = await connection.execute(
      "select * from orders where id = ? and partner_id = ? and status = 'active' limit 1",
      [orderId, partnerId]
    );
    if (!orders[0]) throw new Error("Commande introuvable");
    const [items] = await connection.execute("select * from order_items where order_id = ?", [orderId]);
    await connection.execute("update orders set status = ? where id = ?", [status, orderId]);
    await connection.commit();
    return normalizeOrder({ ...orders[0], status }, items.map(normalizeOrderItem));
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function cancelOrder({ orderId, partnerId }) {
  return changeOrderStatus({ orderId, partnerId, status: "cancelled" });
}

async function validateOrder({ orderId, partnerId }) {
  return changeOrderStatus({ orderId, partnerId, status: "validated" });
}

async function createOrderReply({ orderId, partnerId, reply }) {
  const result = await query(
    `insert into order_comment_replies (id, order_id, message, customer_comment, recipient, created_at, email_status)
     select ?, id, ?, ?, ?, ?, ? from orders where id = ? and partner_id = ? and status = 'active'`,
    [reply.id, reply.message, reply.comment, reply.recipient, reply.createdAt, reply.emailStatus, orderId, partnerId]
  );
  if (!result.affectedRows) throw new Error("Commande introuvable");
}

async function updateOrderReplyStatus({ orderId, replyId, emailStatus }) {
  const result = await query("update order_comment_replies set email_status = ? where id = ? and order_id = ?", [emailStatus, replyId, orderId]);
  if (!result.affectedRows) throw new Error("Réponse introuvable");
}

async function getOrders({ deliveryDate, partnerId, includeInactive = false, includeReplies = false } = {}) {
  await ensureOrderCommentColumn();
  const filters = [];
  const params = [];
  if (!includeInactive) filters.push("status = 'active'");
  if (deliveryDate) {
    filters.push("delivery_date = ?");
    params.push(deliveryDate);
  }
  if (partnerId) {
    filters.push("partner_id = ?");
    params.push(partnerId);
  }
  const where = filters.length ? ` where ${filters.join(" and ")}` : "";
  const orders = await query(`select * from orders${where} order by created_at desc`, params);
  if (orders.length === 0) return [];

  const placeholders = orders.map(() => "?").join(",");
  const items = await query(`select * from order_items where order_id in (${placeholders})`, orders.map((order) => order.id));
  const itemsByOrderId = new Map();
  for (const item of items.map(normalizeOrderItem)) {
    const list = itemsByOrderId.get(item.orderId) || [];
    list.push(item);
    itemsByOrderId.set(item.orderId, list);
  }
  const repliesByOrderId = new Map();
  if (includeReplies) {
    let replies;
    try {
      replies = await query(`select * from order_comment_replies where order_id in (${placeholders}) order by created_at, id`, orders.map((order) => order.id));
    } catch (error) {
      // Lecture compatible avant la migration explicite ; aucun changement de schéma automatique.
      if (error.code !== "ER_NO_SUCH_TABLE") throw error;
      replies = [];
    }
    for (const reply of replies) {
      const list = repliesByOrderId.get(reply.order_id) || [];
      list.push({ id: reply.id, message: reply.message, comment: reply.customer_comment, recipient: reply.recipient, createdAt: reply.created_at, emailStatus: reply.email_status });
      repliesByOrderId.set(reply.order_id, list);
    }
  }
  return orders.map((order) => ({
    ...normalizeOrder(order, itemsByOrderId.get(order.id) || []),
    ...(includeReplies ? { replies: repliesByOrderId.get(order.id) || [] } : {})
  }));
}

module.exports = {
  saveFileBasketTemplates,
  createOrderReply,
  updateOrderReplyStatus,
  buildProductsQuery,
  normalizeProduct,
  clearPreparationChecks,
  cancelOrder,
  createPriceList,
  createOrder,
  deletePriceList,
  deleteClientGroup,
  deletePartner,
  deleteProductCategory,
  deleteProductPrice,
  deleteProduct,
  getOrders,
  getBasketTemplates,
  getAvailabilityMessage,
  getClientGroups,
  getPartnerByCredentials,
  getPartners,
  getPriceLists,
  getProductAllocations,
  getProductPrices,
  getProducts,
  getPreparationChecks,
  hasMySql,
  replaceProductAllocations,
  saveAvailabilityMessage,
  setPreparationCheck,
  upsertBasketTemplate,
  upsertClientGroup,
  deleteBasketTemplate,
  renamePriceList,
  renameProductCategory,
  updateOrder,
  upsertPartner,
  validateOrder,
  upsertProduct,
  upsertProductPrice
};
