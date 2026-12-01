const { requireAdmin } = require("@/lib/auth");
const { getPartners, getProducts, getBasketTemplates, upsertBasketTemplate } = require("@/lib/db");
const { parseBasketCsv, resolveBasketImport, getUnresolvedImportProducts, normalizeUnit } = require("@/lib/basket-import");
const { isBasketPartner } = require("@/lib/basket-clients");

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!requireAdmin(req, res)) return;
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ error: "Méthode non autorisée" }); }
  try {
    const { partnerId, csv, action, mappings = {} } = req.body || {};
    if (!["preview", "import"].includes(action) || typeof csv !== "string") throw new Error("Fichier CSV requis");
    const partner = (await getPartners()).find((p) => p.id === partnerId && p.active && isBasketPartner(p));
    if (!partner) throw new Error("Choisissez Panier étudiant ou Panier Saint-Genix");
    const [products, existing] = await Promise.all([
      getProducts({ includeHidden: true, priceListId: partner.priceListId }),
      getBasketTemplates({ partnerId, includeInactive: true })
    ]);
    const rows = parseBasketCsv(csv);
    const unresolved = getUnresolvedImportProducts(rows, products, mappings);
    if (unresolved.length && action === "preview") return res.status(200).json({
      unresolved,
      products: products.map((p) => ({ id: p.id, name: p.name, unit: normalizeUnit(p.unit) })).sort((a, b) => a.name.localeCompare(b.name, "fr"))
    });
    const baskets = resolveBasketImport(rows, products, existing, mappings);
    if (action === "preview") return res.status(200).json({ baskets: baskets.map((b) => ({ ...b, items: b.items.map((item) => {
      const p = products.find((p) => p.id === item.productId);
      return { ...item, productName: p.name, unit: p.unit, unitPrice: Number(p.price || 0) };
    }) })) });
    const saved = [];
    try {
      for (const basket of baskets) saved.push(await upsertBasketTemplate({ ...basket, partnerId }));
    } catch {
      return res.status(500).json({ saved, error: `${saved.length} panier(s) enregistré(s). Import interrompu : actualisez la liste avant de reprendre.` });
    }
    return res.status(201).json({ saved });
  } catch (error) { return res.status(400).json({ error: error.message || "Import refusé" }); }
}
