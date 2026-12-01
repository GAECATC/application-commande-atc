const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const mysql = require("mysql2/promise");
const { loadEnvConfig } = require("@next/env");
loadEnvConfig(process.cwd());
async function main() {
  const apply = process.argv.includes("--apply");
  const rollback = process.argv.includes("--rollback-empty");
  if (apply === rollback) throw new Error("Choisissez --apply ou --rollback-empty après validation humaine.");
  for (const key of ["MYSQL_HOST", "MYSQL_DATABASE", "MYSQL_USER", "MYSQL_PASSWORD"]) if (!process.env[key]) throw new Error("Configuration MySQL incomplète");
  const db = await mysql.createConnection({ host: process.env.MYSQL_HOST, port: Number(process.env.MYSQL_PORT || 3306), database: process.env.MYSQL_DATABASE, user: process.env.MYSQL_USER, password: process.env.MYSQL_PASSWORD, dateStrings: true });
  try {
    const [columns] = await db.execute("select column_name from information_schema.columns where table_schema = database() and table_name = 'basket_templates' and column_name in ('file_key', 'file_composition', 'revision')");
    const [indexes] = await db.execute("select index_name from information_schema.statistics where table_schema = database() and table_name = 'basket_templates' and index_name = 'basket_file_reference'");
    if (apply && columns.length === 3 && indexes.length) { console.log("Stockage déjà installé. Aucune modification."); return; }
    if (rollback && !columns.length) { console.log("Aucune migration à retirer."); return; }
    if (columns.length && columns.length !== 3) throw new Error("Schéma partiel : arrêt avant modification");
    if (rollback) {
      const [[count]] = await db.query("select count(*) as count from basket_templates where file_composition is not null or file_key is not null");
      if (Number(count.count)) throw new Error("Retour arrière refusé : des compositions importées existent. Conservez le schéma et faites examiner la sauvegarde.");
    }
    await db.query("set transaction isolation level repeatable read");
    await db.query("start transaction with consistent snapshot");
    const snapshot = { savedAt: new Date().toISOString(), tables: {} };
    for (const table of ["basket_templates", "basket_template_items", "orders", "order_items"]) {
      const [rows] = await db.query(`select * from ${table}`);
      snapshot.tables[table] = rows;
    }
    await db.commit();
    const dir = path.resolve("data", "backups");
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const backup = path.join(dir, `avant-compositions-fichier-${Date.now()}.json`);
    const content = JSON.stringify(snapshot);
    await fs.writeFile(backup, content, { flag: "wx", mode: 0o600 });
    const reread = await fs.readFile(backup, "utf8");
    const hash = (value) => createHash("sha256").update(value).digest("hex");
    if (hash(content) !== hash(reread)) throw new Error("Sauvegarde non vérifiée");
    const parsed = JSON.parse(reread);
    for (const [table, rows] of Object.entries(snapshot.tables)) if (parsed.tables[table].length !== rows.length) throw new Error("Sauvegarde incomplète");
    console.log(`Sauvegarde vérifiée : ${backup}`);
    if (rollback) {
      await db.query(`alter table basket_templates ${indexes.length ? "drop index basket_file_reference, " : ""}drop column file_key, drop column file_composition, drop column revision`);
      console.log("Colonnes retirées ; aucun panier importé n’existait.");
    } else {
      if (!columns.length) await db.query(await fs.readFile(path.resolve("database/mysql/basket-file-compositions.sql"), "utf8"));
      else if (!indexes.length) await db.query("alter table basket_templates add unique key basket_file_reference (partner_id, file_key)");
      console.log("Stockage installé. Aucun nom, prix ou commande existante remplacé.");
    }
  } finally { await db.end(); }
}
main().catch((error) => { console.error(error.message && !error.code ? error.message : "Migration interrompue : vérifier la connexion, les droits et la sauvegarde."); process.exitCode = 1; });
