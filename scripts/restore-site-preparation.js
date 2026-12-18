// Réaffichage dans ATC uniquement. Les requêtes sur PrestaShop restent en lecture.
require("@next/env").loadEnvConfig(process.cwd());
const fs = require("node:fs/promises");
const path = require("node:path");
const mysql = require("mysql2/promise");
const { getSiteOrders } = require("../lib/prestashop-site-orders");

async function restore() {
  const [date, sourceDate, ...ids] = process.argv.slice(2);
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date());
  if (date !== today || !/^\d{4}-\d{2}-\d{2}$/.test(sourceDate || "")
    || !ids.length || ids.some((id) => !/^[1-9]\d*$/.test(id)) || new Set(ids).size !== ids.length) {
    throw new Error("Indiquer la date du jour, la date de retrait d’origine et les numéros distincts des commandes.");
  }
  const privateConfig = JSON.parse(await fs.readFile(path.join("data", ".atc-presta-private.json"), "utf8"));
  const host = process.env.ATC_PRESTASHOP_HOST || privateConfig.host;
  const database = process.env.ATC_PRESTASHOP_DATABASE || privateConfig.database;
  const user = process.env.ATC_PRESTASHOP_USER || privateConfig.user;
  const password = process.env.ATC_PRESTASHOP_PASSWORD || privateConfig.password;
  const prefix = process.env.ATC_PRESTASHOP_PREFIX ?? privateConfig.prefix;
  if (!/^[a-zA-Z0-9_]*$/.test(prefix)) throw new Error("Préfixe de tables invalide.");
  const db = await mysql.createConnection({ host, database, user, password, dateStrings: true,
    ssl: process.env.ATC_PRESTASHOP_TLS === "true" ? { minVersion: "TLSv1.2" } : undefined });
  let rows;
  try {
    [rows] = await db.execute(`SELECT o.id_order, o.reference, o.current_state, o.total_paid_real,
      c.day, c.id_store FROM ${prefix}orders o
      JOIN ${prefix}prestatill_drive_creneau c ON c.id_order=o.id_order
      WHERE o.id_order IN (${ids.map(() => "?").join(",")})`, ids);
  } finally {
    await db.end();
  }
  const paidStates = (process.env.ATC_PRESTASHOP_PAID_STATES || "2").split(",").map(Number);
  if (rows.length !== ids.length || new Set(rows.map((row) => String(row.id_order))).size !== ids.length
    || rows.some((row) => row.day !== sourceDate || !paidStates.includes(Number(row.current_state)) || Number(row.id_store) <= 0)) {
    throw new Error("La sélection ne correspond plus aux commandes payées et à la date de retrait attendues.");
  }

  const target = path.join("data", "site-preparation-restorations.json");
  let original = Buffer.from("{}");
  try { original = await fs.readFile(target); } catch (error) { if (error.code !== "ENOENT") throw error; }
  const previous = JSON.parse(original.toString("utf8"));
  if (!previous || typeof previous !== "object" || Array.isArray(previous)) throw new Error("Configuration de réaffichage invalide.");
  const next = { ...previous, ...Object.fromEntries(ids.map((id) => [id, date])) };
  const backupDirectory = path.join("data", "backups");
  await fs.mkdir(backupDirectory, { recursive: true, mode: 0o700 });
  const backup = path.join(backupDirectory, `site-restoration-${Date.now()}.json`);
  await fs.writeFile(backup, original, { flag: "wx", mode: 0o600 });
  if (!(await fs.readFile(backup)).equals(original)) throw new Error("Sauvegarde non vérifiée.");

  const staging = backup + ".new";
  await fs.writeFile(staging, JSON.stringify(next, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  await fs.rename(staging, target);
  try {
    const snapshot = await getSiteOrders();
    const group = snapshot.groups.find((entry) => entry.preparationDate === date);
    const references = new Set(rows.map((row) => row.reference));
    if (!group || group.count < ids.length || snapshot.reviews.some((entry) => references.has(entry.reference))) {
      throw new Error("Les commandes ne sont pas toutes prêtes à afficher.");
    }
    const total = rows.reduce((sum, row) => sum + Math.round(Number(row.total_paid_real) * 100), 0) / 100;
    console.log(`${ids.length} commandes réaffichées au ${date}, pour ${total.toFixed(2)} EUR.`);
    console.log("Tableau par client, récapitulatif et caisses disponibles après redémarrage.");
    console.log(`Sauvegarde vérifiée dans ${backup}.`);
  } catch (error) {
    await fs.writeFile(staging, original, { flag: "wx", mode: 0o600 });
    await fs.rename(staging, target);
    throw error;
  }
}

restore().then(() => process.exit(0)).catch((error) => {
  console.error(error instanceof SyntaxError ? "Configuration JSON invalide." : error.code ? `Opération interrompue (${error.code}).` : error.message);
  process.exit(1);
});
