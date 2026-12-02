const STUDENT_PARTNER_IDS = ["panier-etudiant", "panier-etudiant-chambery", "panier-etudiant-la-motte-servolex"];
const BASKET_PARTNER_IDS = [...STUDENT_PARTNER_IDS, "panier-saint-genix"];
function normalized(value) { return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
function isStudentPartner(partner) {
  const id = typeof partner === "string" ? partner : partner?.id;
  return STUDENT_PARTNER_IDS.includes(id) || /^paniers? etudiants?(?: |$)/.test(normalized(id)) || /^paniers? etudiants?(?: |$)/.test(normalized(partner?.name));
}
function isBasketPartner(partner) { return isStudentPartner(partner) || BASKET_PARTNER_IDS.includes(partner.id); }
function getBasketPartnerIds(partner, partners = []) {
  const id = typeof partner === "string" ? partner : partner?.id;
  const selected = typeof partner === "string" ? partners.find((p) => p.id === id) || partner : partner;
  return isStudentPartner(selected) ? [...new Set([...STUDENT_PARTNER_IDS, id, ...partners.filter(isStudentPartner).map((p) => p.id)])] : [id];
}
function isBasketForPartner(basket, partner, partners = []) { return getBasketPartnerIds(partner, partners).includes(basket.partnerId); }
module.exports = { STUDENT_PARTNER_IDS, BASKET_PARTNER_IDS, isStudentPartner, isBasketPartner, getBasketPartnerIds, isBasketForPartner };
