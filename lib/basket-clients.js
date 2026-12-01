const BASKET_PARTNER_IDS = ["panier-etudiant", "panier-saint-genix"];
function isBasketPartner(partner) { return BASKET_PARTNER_IDS.includes(partner.id); }
module.exports = { BASKET_PARTNER_IDS, isBasketPartner };
