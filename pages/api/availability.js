const {
  DEFAULT_AVAILABILITY_DATE,
  getOrders,
  getAvailabilityMessage,
  getPartners,
  getPartnerByCredentials,
  getProductAllocations,
  replaceProductAllocations,
  saveAvailabilityMessage
} = require("@/lib/db");
const { classifyMailError, sendAvailabilityNotice } = require("@/lib/mailer");
const { isAdmin } = require("@/lib/auth");
const { getNextPartnerDelivery } = require("@/lib/schedule");
const { resolveAvailabilitySource } = require("@/lib/availability-scope");
const { selectPartnerEmails } = require("@/lib/partner-emails");

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  const partnerId = req.query.partnerId || req.body?.partnerId;
  if (!partnerId) return res.status(400).json({ error: "Client requis" });
  const requestedDate = req.query.deliveryDate || req.body?.deliveryDate;
  const calendarPartner = !requestedDate && isAdmin(req) ? (await getPartners()).find((p) => p.id === partnerId) || partnerId : partnerId;
  const deliveryDate = requestedDate || getNextPartnerDelivery(calendarPartner).deliveryDate;

  if (req.method === "GET") {
    if (!isAdmin(req)) {
      const partner = await getPartnerByCredentials(partnerId, req.headers["x-partner-code"] || req.query.code);
      if (!partner) return res.status(401).json({ error: "Connexion partenaire requise" });
    }
    const currentAllocations = await getProductAllocations({ partnerId, deliveryDate });
    const habitualAllocations = await getProductAllocations({ partnerId, deliveryDate: DEFAULT_AVAILABILITY_DATE });
    const previousAllocations = currentAllocations.length || habitualAllocations.length
      ? []
      : await getProductAllocations({ partnerId, deliveryDate, inheritPrevious: true });
    const { allocations, source } = resolveAvailabilitySource(currentAllocations, habitualAllocations, previousAllocations);
    const orders = await getOrders({ partnerId, deliveryDate });
    const message = await getAvailabilityMessage({ partnerId, deliveryDate });
    const orderedByProduct = {};
    for (const order of orders) {
      for (const item of order.items) {
        orderedByProduct[item.productId] = (orderedByProduct[item.productId] || 0) + Number(item.quantity);
      }
    }
    return res.status(200).json({
      deliveryDate,
      configured: currentAllocations.length > 0,
      habitualConfigured: habitualAllocations.length > 0,
      inherited: currentAllocations.length === 0 && allocations.length > 0,
      source,
      allocations,
      message,
      orderedByProduct
    });
  }

  if (req.method === "POST") {
    if (!isAdmin(req)) return res.status(401).json({ error: "Accès admin refusé" });
    if (req.body?.action === "send-email") {
      const partner = (await getPartners()).find((item) => item.id === partnerId);
      if (!partner) return res.status(404).json({ error: "Client introuvable" });
      let recipients;
      try { recipients = selectPartnerEmails(partner, req.body.recipients); }
      catch (error) { return res.status(400).json({ error: error.message }); }
      if (!recipients.length) return res.status(400).json({ error: "Adresse email du client manquante" });
      try {
        const message = await getAvailabilityMessage({ partnerId, deliveryDate });
        const email = await sendAvailabilityNotice({ partner, deliveryDate, message, recipients });
        if (!email.sent) {
          const reason = email.reason === "recipient-rejected"
            ? `Envoi partiel ou refusé : ${email.acceptedCount} adresse(s) acceptée(s), ${email.rejectedCount} refusée(s). Vérifiez avant de renvoyer pour éviter les doublons.`
            : email.reason === "missing-recipient"
            ? "Adresse email du client manquante"
            : "Configuration d’envoi des emails indisponible";
          return res.status(400).json({ error: reason, email });
        }
        return res.status(200).json({ email });
      } catch (error) {
        const type = classifyMailError(error);
        const errors = {
          "smtp-timeout": "Le serveur de messagerie n’a pas répondu dans le délai prévu",
          "smtp-authentication": "L’authentification auprès du serveur de messagerie a été refusée",
          "smtp-dns": "L’adresse du serveur de messagerie est introuvable",
          "recipient-rejected": "L’adresse email du client a été refusée",
          "smtp-connection": "La connexion au serveur de messagerie a échoué",
          "smtp-unknown": "Le serveur de messagerie a retourné une erreur non identifiée"
        };
        return res.status(400).json({ error: errors[type], type });
      }
    }
    const rawAllocations = Array.isArray(req.body?.allocations) ? req.body.allocations : [];
    const allocations = rawAllocations
      .filter((item) => item.productId && Number.isFinite(Number(item.quantity)) && Number(item.quantity) >= 0)
      .map((item) => ({
        productId: item.productId,
        quantity: Number(item.quantity),
        visible: item.visible !== false
      }));
    try {
      const scope = "habitual";
      const saved = await replaceProductAllocations({
        partnerId,
        deliveryDate: DEFAULT_AVAILABILITY_DATE,
        allocations
      });
      const message = String(req.body?.message || "").trim().slice(0, 2000);
      await saveAvailabilityMessage({ partnerId, deliveryDate, message });
      const partner = (await getPartners()).find((item) => item.id === partnerId);
      let email = { sent: false, skipped: true };
      if (req.body?.sendEmail !== false) {
        try {
          email = await sendAvailabilityNotice({ partner, deliveryDate, message });
        } catch (mailError) {
          email = { sent: false, skipped: false, error: mailError.message || "Envoi du mail impossible" };
        }
      }
      return res.status(200).json({ allocations: saved, message, email, scope });
    } catch (error) {
      const missingTable = error.code === "ER_NO_SUCH_TABLE";
      return res.status(400).json({ error: missingTable ? "Table des disponibilités non installée" : error.message });
    }
  }

  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ error: "Méthode non autorisée" });
}
