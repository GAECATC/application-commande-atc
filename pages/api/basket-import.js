const { requireAdmin } = require("@/lib/auth");
const { getPartners, getBasketTemplates, saveFileBasketTemplates } = require("@/lib/db");
const { parseFileBasketCsv } = require("@/lib/basket-import");
const { isBasketPartner } = require("@/lib/basket-clients");

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!requireAdmin(req, res)) return;
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ error: "Méthode non autorisée" }); }
  try {
    const { partnerId, csv, action, expected = {} } = req.body || {};
    if (!["preview", "import"].includes(action) || typeof csv !== "string") throw new Error("Fichier CSV requis");
    const partner = (await getPartners()).find((p) => p.id === partnerId && p.active && isBasketPartner(p));
    if (!partner) throw new Error("Choisissez Panier étudiant ou Panier Saint-Genix");
    const existing = await getBasketTemplates({ partnerId, includeInactive: true });
    const baskets = parseFileBasketCsv(csv).map((basket) => {
      const old = existing.find((b) => b.source === "file" && b.sourceKey === basket.sourceKey);
      if (existing.some((b) => b.id !== old?.id && b.name.trim().toLowerCase() === basket.name.toLowerCase())) throw new Error(`Panier déjà enregistré : ${basket.name}`);
      return { ...basket, partnerId, ...(old ? { id: old.id, active: old.active, revision: old.revision } : {}), operation: old ? "update" : "create" };
    });
    const revisions = Object.fromEntries(baskets.map((b) => [b.sourceKey, Number(b.revision || 0)]));
    if (action === "preview") return res.status(200).json({ baskets, expected: revisions });
    if (!expected || typeof expected !== "object" || Array.isArray(expected)) throw new Error("Affichez l’aperçu avant d’enregistrer");
    for (const [key, revision] of Object.entries(revisions)) if (expected[key] !== revision) throw new Error("Composition modifiée depuis l’aperçu. Rechargez l’aperçu avant d’enregistrer.");
    const saved = await saveFileBasketTemplates({ partnerId, baskets, expected });
    return res.status(201).json({ saved });
  } catch (error) { return res.status(400).json({ error: error.message || "Import refusé" }); }
}
