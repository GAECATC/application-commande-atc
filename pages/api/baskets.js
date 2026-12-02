const { randomUUID } = require("node:crypto");
const { isBasketPartner, getBasketPartnerIds, isBasketForPartner } = require("@/lib/basket-clients");
const {
  deleteBasketTemplate,
  getBasketTemplates,
  getPartnerByCredentials,
  getPartners,
  getProducts,
  saveFileBasketTemplates,
  upsertBasketTemplate
} = require("@/lib/db");
const { isAdmin, requireAdmin } = require("@/lib/auth");

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  if (req.method === "GET") {
    try {
      if (isAdmin(req)) {
        const baskets = await getBasketTemplates({ includeInactive: true });
        const partners = await getPartners();
        const partnerById = new Map(partners.map((partner) => [partner.id, partner]));
        const catalogs = new Map();
        await Promise.all(partners.map(async (partner) => {
          if (!catalogs.has(partner.priceListId)) catalogs.set(partner.priceListId, await getProducts({ includeHidden: true, priceListId: partner.priceListId }));
        }));
        return res.status(200).json({ baskets: baskets.map((basket) => {
          const partner = partnerById.get(basket.partnerId);
          const productById = new Map((catalogs.get(partner?.priceListId) || []).map((product) => [product.id, product]));
          if (basket.source === "file") return basket;
          return { ...basket, items: basket.items.map((item) => {
            const product = productById.get(item.productId);
            return { ...item, productName: product?.name || item.productId, unit: product?.unit || inferUnitFromProductId(item.productId), unitPrice: Number(product?.price || 0) };
          }) };
        }) });
      }
      const partner = await getPartnerByCredentials(req.query.partnerId, req.headers["x-partner-code"] || req.query.code);
      if (!partner) return res.status(401).json({ error: "Connexion partenaire requise" });
      const partners = await getPartners();
      const lists = await Promise.all(getBasketPartnerIds(partner, partners).map((partnerId) => getBasketTemplates({ partnerId })));
      const baskets = [...new Map(lists.flat().filter((basket) => isBasketForPartner(basket, partner, partners) && basket.active !== false).map((basket) => [basket.id, basket])).values()];
      const products = await getProducts({ includeHidden: true, priceListId: partner.priceListId });
      const productById = new Map(products.map((product) => [product.id, product]));
      return res.status(200).json({ baskets: baskets.map((basket) => ({
        ...basket,
        items: basket.source === "file" ? basket.items : basket.items.map((item) => {
          const product = productById.get(item.productId);
          return {
            ...item,
            productName: product?.name || item.productId,
            unit: product?.unit || inferUnitFromProductId(item.productId),
            unitPrice: Number(product?.price || 0)
          };
        })
      })) });
    } catch (error) {
      console.error("Basket loading failed", error);
      return res.status(500).json({ error: "Chargement des paniers indisponible" });
    }
  }

  if (!requireAdmin(req, res)) return;

  if (req.method === "POST") {
    try {
      const body = req.body || {};
      if (body.action === "save-composition") {
        const partner = (await getPartners()).find((p) => p.id === body.partnerId && p.active && isBasketPartner(p));
        if (!partner) throw new Error("Choisissez Panier étudiant ou Panier Saint-Genix");
      }
      if (body.source === "file") {
        const existing = body.id ? (await getBasketTemplates({ partnerId: body.partnerId, includeInactive: true })).find((b) => b.id === body.id && b.source === "file") : null;
        if (body.id && !existing) throw new Error("Panier enregistré introuvable");
        if (!body.id && body.action !== "save-composition") throw new Error("Panier enregistré introuvable");
        const sourceKey = existing?.sourceKey || `editor:${randomUUID()}`;
        const [basket] = await saveFileBasketTemplates({ partnerId: body.partnerId, baskets: [{ ...body, sourceKey }], expected: { [sourceKey]: existing ? body.revision : 0 } });
        return res.status(200).json({ basket });
      }
      const existing = await getBasketTemplates({ includeInactive: true });
      if (body.id && existing.some((b) => b.id === body.id && b.source === "file")) throw new Error("Utilisez l’éditeur de composition enregistrée");
      if (body.action === "save-composition") {
        if (body.id && !existing.some((b) => b.id === body.id && b.partnerId === body.partnerId)) throw new Error("Panier introuvable pour ce client");
        if (existing.some((b) => b.id !== body.id && b.partnerId === body.partnerId && b.name.trim().toLowerCase() === String(body.name || "").trim().toLowerCase())) throw new Error("Un panier porte déjà ce nom pour ce client");
        const partner = (await getPartners()).find((p) => p.id === body.partnerId);
        const products = await getProducts({ includeHidden: true, priceListId: partner.priceListId });
        const ids = new Set();
        if (!Array.isArray(body.items) || !body.items.length) throw new Error("Ajoutez au moins un produit");
        for (const item of body.items) {
          const product = item && products.find((p) => p.id === item.productId);
          const quantity = Number(item?.quantity);
          if (!product || !Number.isFinite(quantity) || quantity <= 0 || quantity > 999999 || (product.unit !== "kg" && !Number.isInteger(quantity)) || Math.abs(quantity * 100 - Math.round(quantity * 100)) > 0.000001) throw new Error("Produit ou quantité invalide");
          if (ids.has(product.id)) throw new Error("Un produit est présent deux fois dans le panier");
          ids.add(product.id);
        }
      }
      const basket = await upsertBasketTemplate(body);
      return res.status(200).json({ basket });
    } catch (error) {
      return res.status(400).json({ error: error.message || "Panier refusé" });
    }
  }

  if (req.method === "DELETE") {
    const { id } = req.body || {};
    if (!id) return res.status(400).json({ error: "Panier requis" });
    const basket = await deleteBasketTemplate(id);
    return res.status(200).json({ basket });
  }

  res.setHeader("Allow", "GET, POST, DELETE");
  return res.status(405).json({ error: "Méthode non autorisée" });
}

function inferUnitFromProductId(productId) {
  if (String(productId).endsWith("-kg")) return "kg";
  if (String(productId).endsWith("-piece")) return "piece";
  return "";
}
