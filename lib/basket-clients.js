const STUDENT_PARTNER_IDS = ["panier-etudiant", "panier-etudiant-chambery", "panier-etudiant-la-motte-servolex"];
const BASKET_PARTNER_IDS = [...STUDENT_PARTNER_IDS, "panier-saint-genix"];
function isStudentPartner(partner) { return STUDENT_PARTNER_IDS.includes(typeof partner === "string" ? partner : partner?.id); }
function isBasketPartner(partner) { return BASKET_PARTNER_IDS.includes(partner.id); }
function getBasketPartnerIds(partnerId) { return isStudentPartner(partnerId) ? [...STUDENT_PARTNER_IDS] : [partnerId]; }
function isBasketForPartner(basket, partnerId) { return getBasketPartnerIds(partnerId).includes(basket.partnerId); }
module.exports = { STUDENT_PARTNER_IDS, BASKET_PARTNER_IDS, isStudentPartner, isBasketPartner, getBasketPartnerIds, isBasketForPartner };
