// Par défaut : audit SELECT uniquement. --apply nécessite la validation humaine
// du plan. Aucun changement de schéma, aucun mail, aucun recalcul de prix.
const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const mysql = require("mysql2/promise");
const { loadEnvConfig } = require("@next/env");
const { TABLE_KEYS, planCatalogDeduplication } = require("../lib/catalog-deduplication");

const hash = (value) => createHash("sha256").update(value).digest("hex");
const identifier = (value) => {
  if (!/^[a-z_]+$/.test(value)) throw new Error("Identifiant SQL refusé");
  return `\`${value}\``;
};

function fingerprint(tables) {
  const stable = Object.fromEntries(Object.keys(tables).sort().map((table) => [table,
    tables[table].map((row) => Object.fromEntries(Object.entries(row).sort(([a], [b]) => a.localeCompare(b))))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  ]));
  return hash(JSON.stringify(stable));
}

function expectedTables(tables, operations) {
  const result = structuredClone(tables);
  for (const { table, before, after } of operations) {
    const key = (row) => JSON.stringify(TABLE_KEYS[table].map((col) => row[col]));
    result[table] = result[table].filter((row) => key(row) !== key(before || after));
    if (after) result[table].push(after);
  }
  return result;
}

async function readTables(connection, lock = false) {
  const tables = {};
  for (const table of Object.keys(TABLE_KEYS)) {
    [tables[table]] = await connection.query(`SELECT * FROM ${identifier(table)} ORDER BY ${TABLE_KEYS[table].map(identifier).join(",")} ${lock ? "FOR UPDATE" : ""}`);
  }
  for (const [table, columns] of [["orders", "id,status"], ["partners", "id,price_list_id"], ["basket_templates", "id,file_composition"]]) {
    [tables[table]] = await connection.query(`SELECT ${columns} FROM ${table} ORDER BY id ${lock ? "FOR UPDATE" : ""}`);
  }
  return tables;
}

async function writeOperations(connection, operations) {
  // Restaurer/créer les parents avant les enfants ; supprimer dans l'ordre inverse.
  const order = Object.keys(TABLE_KEYS);
  const sorted = [
    ...operations.filter((op) => op.after).sort((a, b) => order.indexOf(a.table) - order.indexOf(b.table)),
    ...operations.filter((op) => !op.after).sort((a, b) => order.indexOf(b.table) - order.indexOf(a.table))
  ];
  for (const { table, before, after } of sorted) {
    if (!Object.hasOwn(TABLE_KEYS, table)) throw new Error("Table refusée");
    const keys = TABLE_KEYS[table];
    if (!before) {
      const columns = Object.keys(after);
      await connection.execute(`INSERT INTO ${identifier(table)} (${columns.map(identifier).join(",")}) VALUES (${columns.map(() => "?").join(",")})`, columns.map((col) => after[col]));
    } else {
      const where = keys.map((col) => `${identifier(col)} = ?`).join(" AND ");
      const columns = after ? Object.keys(after).filter((col) => !keys.includes(col)) : [];
      const sql = after ? `UPDATE ${identifier(table)} SET ${columns.map((col) => `${identifier(col)} = ?`).join(",")} WHERE ${where}` : `DELETE FROM ${identifier(table)} WHERE ${where}`;
      const [result] = await connection.execute(sql, [...columns.map((col) => after[col]), ...keys.map((col) => before[col])]);
      if (result.affectedRows !== 1) throw new Error("Une ligne attendue a changé : opération annulée");
    }
  }
}

async function saveVerifiedBackup(operations, expectedFingerprint) {
  const dir = path.resolve("data", "backups");
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `avant-fusion-catalogue-${Date.now()}.json`);
  const serialized = JSON.stringify({ version: 1, createdAt: new Date().toISOString(), operations, expectedFingerprint });
  const envelope = JSON.stringify({ checksum: hash(serialized), payload: serialized });
  await fs.writeFile(file, envelope, { flag: "wx", mode: 0o600 });
  const read = JSON.parse(await fs.readFile(file, "utf8"));
  if (read.payload !== serialized || read.checksum !== hash(read.payload)) throw new Error("Sauvegarde non vérifiée : aucune modification");
  return file;
}

async function main(args = process.argv.slice(2)) {
  const rollback = args[0] === "--rollback" && args.length === 2 ? args[1] : null;
  if (!rollback && args.some((arg) => arg !== "--apply")) throw new Error("Usage : node scripts/deduplicate-catalog.js [--apply | --rollback sauvegarde.json]");
  const apply = args.includes("--apply");
  loadEnvConfig(process.cwd());
  for (const name of ["MYSQL_HOST", "MYSQL_DATABASE", "MYSQL_USER", "MYSQL_PASSWORD"]) if (!process.env[name]) throw new Error("Configuration MySQL incomplète");
  const connection = await mysql.createConnection({ host: process.env.MYSQL_HOST, port: Number(process.env.MYSQL_PORT || 3306), user: process.env.MYSQL_USER, password: process.env.MYSQL_PASSWORD, database: process.env.MYSQL_DATABASE, dateStrings: true });
  try {
    if (apply || rollback) {
      const [engines] = await connection.query("SELECT TABLE_NAME AS table_name, ENGINE AS engine FROM information_schema.tables WHERE table_schema = DATABASE()");
      if (Object.keys(TABLE_KEYS).some((table) => !engines.some((row) => row.table_name === table && row.engine === "InnoDB"))) throw new Error("Stockage transactionnel requis : aucune modification");
      const [foreignKeys] = await connection.query("SELECT TABLE_NAME AS table_name FROM information_schema.key_column_usage WHERE referenced_table_schema = DATABASE() AND referenced_table_name = 'products'");
      if (foreignKeys.some((row) => !["product_prices", "product_allocations", "basket_template_items"].includes(row.table_name))) throw new Error("Dépendance produit inconnue : arrêt avant modification");
    }
    await connection.query(apply || rollback ? "START TRANSACTION" : "START TRANSACTION READ ONLY");
    const before = await readTables(connection, apply || Boolean(rollback));
    if (rollback) {
      const file = path.resolve(rollback);
      const relative = path.relative(path.resolve("data", "backups"), file);
      if (relative.startsWith("..") || path.isAbsolute(relative) || !relative) throw new Error("Sauvegarde attendue dans data/backups");
      const envelope = JSON.parse(await fs.readFile(file, "utf8"));
      if (hash(envelope.payload) !== envelope.checksum) throw new Error("Sauvegarde altérée : arrêt");
      const backup = JSON.parse(envelope.payload);
      if (backup.version !== 1 || !backup.expectedFingerprint || fingerprint(before) !== backup.expectedFingerprint) throw new Error("Des données ont changé depuis la fusion : retour arrière automatique refusé pour les préserver");
      const reverse = backup.operations.map((op) => ({ ...op, before: op.after, after: op.before }));
      await writeOperations(connection, reverse);
      if (fingerprint(await readTables(connection)) !== fingerprint(expectedTables(before, reverse))) throw new Error("Contrôle du retour arrière échoué : transaction annulée");
      await connection.commit();
      console.log("État antérieur restauré et vérifié.");
      return;
    }
    const plan = planCatalogDeduplication(before);
    console.log(JSON.stringify({ mode: apply ? "fusion" : "audit sans écriture", merges: plan.merges, conflicts: plan.conflicts, changedRows: plan.operations.length }, null, 2));
    if (plan.conflicts.length) throw new Error("Conflits à examiner : aucune fusion effectuée");
    if (!apply || !plan.operations.length) { await connection.rollback(); return; }
    const backup = await saveVerifiedBackup(plan.operations, fingerprint(expectedTables(before, plan.operations)));
    await writeOperations(connection, plan.operations);
    const after = await readTables(connection);
    // Vérification complète des tables modifiées avant le COMMIT.
    for (const table of Object.keys(TABLE_KEYS)) {
      const expected = new Map(before[table].map((row) => [JSON.stringify(TABLE_KEYS[table].map((key) => row[key])), row]));
      for (const operation of plan.operations.filter((op) => op.table === table)) {
        const row = operation.after || operation.before;
        const key = JSON.stringify(TABLE_KEYS[table].map((col) => row[col]));
        if (operation.after) expected.set(key, operation.after); else expected.delete(key);
      }
      const stable = (rows) => JSON.stringify(rows.map((row) => Object.fromEntries(Object.entries(row).sort(([a], [b]) => a.localeCompare(b)))).sort((a, b) => JSON.stringify(TABLE_KEYS[table].map((col) => a[col])).localeCompare(JSON.stringify(TABLE_KEYS[table].map((col) => b[col])))));
      // MySQL renvoie les DECIMAL sous forme de chaînes : le plan conserve ce format.
      if (stable([...expected.values()]) !== stable(after[table])) throw new Error("Contrôle après fusion échoué : transaction annulée");
    }
    await connection.commit();
    console.log(`Fusion vérifiée. Sauvegarde : ${backup}`);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { await connection.end(); }
}

if (require.main === module) main().catch((error) => { console.error(error.code ? "Opération interrompue : vérifier la connexion et les droits. Aucune confirmation de fusion." : error.message); process.exitCode = 1; });
module.exports = { readTables, writeOperations, saveVerifiedBackup, fingerprint, expectedTables, main };
