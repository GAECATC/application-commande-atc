const { requireAdmin } = require("@/lib/auth");
const { getSiteOrders } = require("@/lib/prestashop-site-orders");
const { getPreparationChecks } = require("@/lib/db");

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Méthode non autorisée" });
  }
  if (!requireAdmin(req, res)) return;
  try {
    const snapshot = await getSiteOrders();
    snapshot.groups = await Promise.all(snapshot.groups.map(async (group) => ({
      ...group, checkedKeys: (await getPreparationChecks(group.preparationDate)).filter((key) => key.startsWith("site:"))
    })));
    return res.status(200).json(snapshot);
  } catch {
    return res.status(503).json({ error: "La lecture des commandes du site est momentanément indisponible." });
  }
}
