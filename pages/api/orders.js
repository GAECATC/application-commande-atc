const { getBasketPartnerIds, isBasketForPartner } = require("@/lib/basket-clients");
const { cancelOrder, clearPreparationChecks, createOrder, getBasketTemplates, getOrders, getPartnerByCredentials, getPartners, getProductAllocations, getProducts, updateOrder, validateOrder, validateProductAllocations } = require("@/lib/db");
const { getNextPartnerDelivery, getAdminDelivery, getOrderPreparationDate } = require("@/lib/schedule");
const { isAdmin } = require("@/lib/auth");
const { classifyMailError, sendAdminOrderAlert, sendOrderConfirmation, sendOrderReply } = require("@/lib/mailer");
const { MAX_ORDER_COMMENT_LENGTH, normalizeOrderComment } = require("@/lib/order-comment");
const { shouldSendOrderUpdateEmail } = require("@/lib/order-email-policy");
const { createOrderReply, updateOrderReplyStatus } = require("@/lib/db");
const { sendReplyWithHistory } = require("@/lib/order-reply-history");

async function notifyOrder(partner, order, mode, previousOrder) {
  try {
    return await sendOrderConfirmation({ partner, order, mode, previousOrder });
  } catch (error) {
    console.error("Order email failed", error);
    return { sent: false, skipped: false, reason: classifyMailError(error) };
  }
}

async function notifyAdmin(partner, order, mode, previousOrder) {
  try {
    return await sendAdminOrderAlert({ partner, order, mode, previousOrder });
  } catch (error) {
    console.error("Admin order email failed", error);
    return { sent: false, skipped: false, reason: classifyMailError(error) };
  }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  if (req.method === "GET") {
    const includeInactive = req.query.history === "true";

    if (isAdmin(req)) {
      const orders = await getOrders({ deliveryDate: req.query.deliveryDate, includeInactive, includeReplies: true });
      const partners = await getPartners();
      const partnerById = new Map(partners.map((partner) => [partner.id, partner.name]));
      return res.status(200).json({
        orders: orders.map((order) => ({ ...order, partnerName: partnerById.get(order.partnerId) || order.partnerId }))
      });
    }

    const partner = await getPartnerByCredentials(req.query.partnerId, req.headers["x-partner-code"] || req.query.code);
    if (!partner) return res.status(401).json({ error: "Connexion partenaire requise" });

    const orders = await getOrders({ deliveryDate: req.query.deliveryDate, partnerId: partner.id, includeInactive });
    return res.status(200).json({ orders });
  }

  if (req.method === "POST") {
    if (req.body?.action === "reply-comment") {
      if (!isAdmin(req)) return res.status(401).json({ error: "Accès admin refusé" });
      const { orderId, partnerId, message } = req.body;
      if (!orderId || !partnerId) return res.status(400).json({ error: "Commande et client requis" });
      if (typeof message !== "string" || !message.trim() || message.length > MAX_ORDER_COMMENT_LENGTH) {
        return res.status(400).json({ error: `Une réponse de 1 à ${MAX_ORDER_COMMENT_LENGTH} caractères est requise` });
      }
      try {
        const [orders, partners] = await Promise.all([getOrders({ partnerId }), getPartners()]);
        const order = orders.find((item) => item.id === orderId);
        const partner = partners.find((item) => item.id === partnerId);
        if (!order || !partner) return res.status(404).json({ error: "Commande ou client introuvable" });
        if (!order.comment?.trim()) return res.status(400).json({ error: "Cette commande ne contient pas de commentaire" });
        const { status, ...result } = await sendReplyWithHistory({
          partner, order, message: message.trim(), createReply: createOrderReply,
          updateStatus: updateOrderReplyStatus, sendMail: sendOrderReply
        });
        return res.status(status).json(result);
      } catch (error) {
        return res.status(502).json({ error: "L’envoi n’a pas été confirmé. Vérifiez la messagerie avant de réessayer pour éviter un doublon.", email: { sent: false, reason: classifyMailError(error) } });
      }
    }
    if (req.body?.action === "send-update-email" || req.body?.action === "resend-validation-email") {
      if (!isAdmin(req)) return res.status(401).json({ error: "Accès admin refusé" });
      const { orderId, partnerId } = req.body;
      if (!orderId || !partnerId) return res.status(400).json({ error: "Commande et client requis" });
      const validationEmail = req.body.action === "resend-validation-email";
      try {
        const [orders, partners] = await Promise.all([
          getOrders({ partnerId, includeInactive: validationEmail }),
          getPartners()
        ]);
        const order = orders.find((item) => item.id === orderId && item.status === (validationEmail ? "validated" : "active"));
        const partner = partners.find((item) => item.id === partnerId);
        if (!order || !partner) return res.status(404).json({ error: "Commande ou client introuvable" });
        const suppliedPreviousOrder = req.body.previousOrder;
        const previousOrder = !validationEmail && suppliedPreviousOrder?.id === order.id && suppliedPreviousOrder?.partnerId === partnerId && Array.isArray(suppliedPreviousOrder.items)
          ? suppliedPreviousOrder : undefined;
        const email = await notifyOrder(partner, order, validationEmail ? "validated" : "updated", previousOrder);
        return res.status(email.sent ? 200 : 502).json({ email, error: email.sent ? undefined : "Le mail n’a pas pu être envoyé" });
      } catch {
        return res.status(500).json({ error: "L’envoi du mail est momentanément indisponible" });
      }
    }
    try {
      const { partnerId, code, items, comment, basketSelections } = req.body || {};
      if (String(comment || "").length > MAX_ORDER_COMMENT_LENGTH) return res.status(400).json({ error: "Commentaire trop long" });
      const adminCreate = req.body?.action === "admin-create";
      if (adminCreate && !isAdmin(req)) return res.status(401).json({ error: "Accès admin refusé" });
      const partner = adminCreate
        ? (await getPartners()).find((entry) => entry.id === partnerId && entry.active)
        : await getPartnerByCredentials(partnerId, code);
      if (!partner) return res.status(401).json({ error: "Connexion partenaire requise" });

      const delivery = adminCreate ? getAdminDelivery(partner, req.body.deliveryDate) : getNextPartnerDelivery(partner);
      let cleanItems = (Array.isArray(items) ? items : []).filter((item) => !String(item?.productId).startsWith("file-item:"));
      const basketSnapshots = await buildBasketSnapshots(partner, basketSelections);
      if (adminCreate) {
        if (req.body.availabilityOnly === true) await validateProductAllocations({ partnerId: partner.id, deliveryDate: delivery.deliveryDate, items: cleanItems });
        const catalog = await getProducts({ includeHidden: true, priceListId: partner.priceListId });
        const productById = new Map(catalog.map((p) => [p.id, p]));
        const totals = new Map();
        for (const item of cleanItems) {
          const product = item && productById.get(item.productId);
          if (!product || !Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0 || (product.unit !== "kg" && !Number.isSafeInteger(Number(item.quantity)))) throw new Error("Produit ou quantité invalide");
          totals.set(item.productId, (totals.get(item.productId) || 0) + Number(item.quantity));
        }
        for (const basket of basketSnapshots) for (const item of basket.items) totals.set(item.productId, (totals.get(item.productId) || 0) + item.quantity * basket.quantity);
        cleanItems = [...totals].map(([productId, quantity]) => ({ productId, quantity: Math.round(quantity * 1000000) / 1000000 }));
        if (!cleanItems.length) throw new Error("Sélectionnez au moins un panier ou un produit");
      } else {
        const totals = new Map(cleanItems.map((item) => [item.productId, Number(item.quantity)]));
        for (const basket of basketSnapshots) if (basket.source === "file") for (const item of basket.items) totals.set(item.productId, (totals.get(item.productId) || 0) + item.quantity * basket.quantity);
        cleanItems = [...totals].map(([productId, quantity]) => ({ productId, quantity: Math.round(quantity * 1000000) / 1000000 }));
      }
      const allocations = await getProductAllocations({ partnerId: partner.id, deliveryDate: delivery.deliveryDate, inheritPrevious: true });
      const allowedProductIds = adminCreate ? cleanItems.map((item) => item.productId) : allocations.filter((item) => item.visible !== false).map((item) => item.productId);
      if (!adminCreate) await validateProductAllocations({ partnerId: partner.id, deliveryDate: delivery.deliveryDate, items: cleanItems.filter((item) => !String(item.productId).startsWith("file-item:")) });
      const order = await createOrder({ partnerId: partner.id, deliveryDate: delivery.deliveryDate, harvestDay: delivery.harvestDay, items: cleanItems, comment: normalizeOrderComment(comment), basketSnapshots, allowedProductIds });
      const [email, adminEmail] = adminCreate && req.body.sendEmail !== true
        ? [{ sent: false, skipped: true }, { sent: false, skipped: true }]
        : await Promise.all([notifyOrder(partner, order, "created"), notifyAdmin(partner, order, "created")]);
      return res.status(201).json({ order, delivery, email, adminEmail });
    } catch (error) {
      console.error("Order creation failed", error);
      return res.status(400).json({ error: error.message || "Commande impossible à enregistrer" });
    }
  }

  if (req.method === "PUT") {
      const { orderId, partnerId, code, items, comment, sendEmail } = req.body || {};
    if (comment !== undefined && String(comment || "").length > MAX_ORDER_COMMENT_LENGTH) return res.status(400).json({ error: "Commentaire trop long" });
    let nextPartnerId = partnerId;
    let partnerForEmail = null;
    const adminRequest = isAdmin(req);

    if (!adminRequest) {
      const partner = await getPartnerByCredentials(partnerId, code);
      if (!partner) return res.status(401).json({ error: "Connexion partenaire requise" });
      nextPartnerId = partner.id;
      partnerForEmail = partner;
    } else if (!partnerId) {
      return res.status(400).json({ error: "Partenaire requis" });
    }

    if (!orderId) return res.status(400).json({ error: "Commande requise" });

    try {
      const previousOrders = await getOrders({ partnerId: nextPartnerId });
      const previousOrder = previousOrders.find((order) => order.id === orderId);
      if (!previousOrder) return res.status(404).json({ error: "Commande introuvable" });
      const cleanItems = Array.isArray(items) ? items : [];
      const allocations = await getProductAllocations({ partnerId: nextPartnerId, deliveryDate: previousOrder.deliveryDate, inheritPrevious: true });
      const allowedProductIds = adminRequest
        ? cleanItems.map((item) => item.productId).filter(Boolean)
        : allocations.filter((item) => item.visible !== false).map((item) => item.productId);
      if (!adminRequest) {
        await validateProductAllocations({
          partnerId: nextPartnerId,
          deliveryDate: previousOrder.deliveryDate,
          items: cleanItems.filter((item) => !String(item.productId).startsWith("file-item:")),
          excludeOrderId: orderId
        });
      }
      const order = await updateOrder({
        orderId,
        partnerId: nextPartnerId,
        items: cleanItems,
        comment: comment === undefined ? undefined : normalizeOrderComment(comment),
        allowedProductIds
      });
      const shouldSendEmail = shouldSendOrderUpdateEmail({ adminRequest, sendEmail });
      if (shouldSendEmail && !partnerForEmail) {
        const partners = await getPartners();
        partnerForEmail = partners.find((partner) => partner.id === nextPartnerId);
      }
      const [email, adminEmail] = shouldSendEmail
        ? await Promise.all([
          notifyOrder(partnerForEmail, order, adminRequest ? "updated" : "updated-by-client", previousOrder),
          adminRequest ? Promise.resolve(null) : notifyAdmin(partnerForEmail, order, "updated-by-client", previousOrder)
        ])
        : [{ sent: false, skipped: true, reason: "not-requested" }, null];
      return res.status(200).json({ order, email, adminEmail });
    } catch (error) {
      const status = error.message === "Commande introuvable" ? 404 : 400;
      return res.status(status).json({ error: error.message || "Modification refusee" });
    }
  }

  if (req.method === "DELETE") {
    const { orderId, partnerId, code } = req.body || {};
    let nextPartnerId = partnerId;
    let partnerForEmail = null;
    const adminRequest = isAdmin(req);

    if (!adminRequest) {
      const partner = await getPartnerByCredentials(partnerId, code);
      if (!partner) return res.status(401).json({ error: "Connexion partenaire requise" });
      nextPartnerId = partner.id;
      partnerForEmail = partner;
    } else if (!partnerId) {
      return res.status(400).json({ error: "Partenaire requis" });
    }

    if (!orderId) return res.status(400).json({ error: "Commande requise" });

    try {
      const order = await cancelOrder({ orderId, partnerId: nextPartnerId });
      if (!adminRequest && !partnerForEmail) {
        const partners = await getPartners();
        partnerForEmail = partners.find((partner) => partner.id === nextPartnerId);
      }
      const mode = adminRequest ? "cancelled" : "cancelled-by-client";
      const email = adminRequest
        ? { sent: false, skipped: true, reason: "not-requested" }
        : await notifyOrder(partnerForEmail, order, mode);
      const adminEmail = adminRequest ? null : await notifyAdmin(partnerForEmail, order, mode);
      return res.status(200).json({ order, email, adminEmail });
    } catch (error) {
      const status = error.message === "Commande introuvable" ? 404 : 400;
      return res.status(status).json({ error: error.message || "Suppression refusee" });
    }
  }

  if (req.method === "PATCH") {
    if (!isAdmin(req)) return res.status(401).json({ error: "Acces admin refuse" });
    const { orderId, partnerId } = req.body || {};
    if (!orderId) return res.status(400).json({ error: "Commande requise" });
    if (!partnerId) return res.status(400).json({ error: "Partenaire requis" });

    try {
      const order = await validateOrder({ orderId, partnerId });
      const partners = await getPartners();
      const preparationDateFor = (entry) => getOrderPreparationDate({ ...entry, partnerName: partners.find((p) => p.id === entry.partnerId)?.name });
      const preparationDate = preparationDateFor(order);
      const remainingOrders = await getOrders();
      if (!remainingOrders.some((remaining) => preparationDateFor(remaining) === preparationDate)) await clearPreparationChecks(preparationDate);
      const partnerForEmail = partners.find((partner) => partner.id === partnerId);
      const email = await notifyOrder(partnerForEmail, order, "validated");
      return res.status(200).json({ order, email });
    } catch (error) {
      const status = error.message === "Commande introuvable" ? 404 : 400;
      return res.status(status).json({ error: error.message || "Validation refusee" });
    }
  }

  res.setHeader("Allow", "GET, POST, PUT, DELETE, PATCH");
  return res.status(405).json({ error: "Methode non autorisee" });
};

async function buildBasketSnapshots(partner, selections) {
  if (selections !== undefined && !Array.isArray(selections)) throw new Error("Sélection de paniers invalide");
  const ids = new Set();
  for (const selection of selections || []) {
    if (!selection || !selection.basketId || !Number.isSafeInteger(Number(selection.quantity)) || Number(selection.quantity) <= 0 || ids.has(selection.basketId)) throw new Error("Nombre de paniers invalide ou panier en double");
    ids.add(selection.basketId);
  }
  const requested = (Array.isArray(selections) ? selections : [])
    .map((selection) => ({ basketId: String(selection.basketId || ""), quantity: Math.floor(Number(selection.quantity || 0)) }))
    .filter((selection) => selection.basketId && selection.quantity > 0);
  if (!requested.length) return [];
  const partners = await getPartners();
  const [templates, products] = await Promise.all([
    Promise.all(getBasketPartnerIds(partner, partners).map((partnerId) => getBasketTemplates({ partnerId }))).then((lists) => lists.flat().filter((basket) => isBasketForPartner(basket, partner, partners) && basket.active !== false)),
    getProducts({ includeHidden: true, priceListId: partner.priceListId })
  ]);
  const templateById = new Map(templates.map((template) => [template.id, template]));
  const productById = new Map(products.map((product) => [product.id, product]));
  return requested.map((selection) => {
    const template = templateById.get(selection.basketId);
    if (!template) throw new Error("Panier introuvable ou indisponible");
    const items = template.items.map((item) => {
      if (template.source === "file") return { ...item };
      const product = productById.get(item.productId);
      if (!product) throw new Error(`Produit du panier introuvable : ${item.productId}`);
      return { productId: product.id, productName: product.name, unit: product.unit, quantity: Number(item.quantity), unitPrice: Number(product.price || 0) };
    });
    return {
      basketId: template.id, name: template.name, ...(template.source === "file" ? { source: "file" } : {}), quantity: selection.quantity, items,
      unitPrice: items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0)
    };
  });
}
