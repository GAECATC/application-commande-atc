const { isStudentPartner } = require("./basket-clients");
const TIME_ZONE = "Europe/Paris";
const CHRISTMAS_MONDAY = "2026-12-21";
const CHRISTMAS_WEDNESDAY = "2026-12-23";
const CHRISTMAS_AFTERNOON = "après-midi";

function parisParts(date = new Date()) {
  const formatter = new Intl.DateTimeFormat("fr-FR", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "long"
  });

  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((part) => [part.type, part.value])
  );

  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: parts.weekday
  };
}

function utcDateFromParisParts(parts) {
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12, 0, 0));
}

function addDaysIso(parts, days) {
  const date = utcDateFromParisParts(parts);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function getNextDelivery(date = new Date()) {
  const parts = parisParts(date);
  const weekdayIndex = {
    lundi: 1,
    mardi: 2,
    mercredi: 3,
    jeudi: 4,
    vendredi: 5,
    samedi: 6,
    dimanche: 0
  }[parts.weekday.toLowerCase()];

  const daysUntilThursday = (4 - weekdayIndex + 7) % 7;
  const daysUntilMonday = (1 - weekdayIndex + 7) % 7;
  const today = addDaysIso(parts, 0);
  const targetIsThursday = weekdayIndex >= 1 && weekdayIndex <= 3 && today !== CHRISTMAS_WEDNESDAY;
  const daysToAdd = targetIsThursday ? daysUntilThursday : daysUntilMonday || 7;
  const harvestDay = targetIsThursday ? "jeudi" : "lundi";
  const cutoffDay = targetIsThursday ? "mercredi soir" : "dimanche soir";
  const deliveryOffset = targetIsThursday ? 0 : 1;
  const deliveryDate = addDaysIso(parts, daysToAdd + deliveryOffset);

  if (deliveryDate === "2026-12-22") {
    return christmasDelivery(CHRISTMAS_MONDAY, "lundi", "dimanche soir");
  }
  if (deliveryDate === "2026-12-24") {
    return christmasDelivery(CHRISTMAS_WEDNESDAY, "mercredi", "mardi soir");
  }

  return {
    deliveryDate,
    harvestDay,
    cutoffLabel: cutoffDay,
    label: `Commande pour la récolte du ${harvestDay}`,
    timezone: TIME_ZONE
  };
}

function christmasDelivery(deliveryDate, day, cutoffLabel) {
  return {
    deliveryDate,
    harvestDay: day,
    preparationDate: deliveryDate,
    period: CHRISTMAS_AFTERNOON,
    cutoffLabel,
    label: `Commande pour la livraison du ${day}`,
    timezone: TIME_ZONE
  };
}

const WEDNESDAY_AND_FRIDAY_PARTNERS = new Set(["lixterrax", "halles-de-chartreuse"]);
const FRIDAY_ONLY_PARTNERS = new Set(["panier-saint-genix"]);

function getNextPartnerDelivery(partner, date = new Date()) {
  const partnerId = typeof partner === "string" ? partner : partner.id;
  const student = isStudentPartner(partner);
  if (!WEDNESDAY_AND_FRIDAY_PARTNERS.has(partnerId) && !FRIDAY_ONLY_PARTNERS.has(partnerId) && !student) {
    return getNextDelivery(date);
  }

  const parts = parisParts(date);
  const weekdayIndex = {
    lundi: 1,
    mardi: 2,
    mercredi: 3,
    jeudi: 4,
    vendredi: 5,
    samedi: 6,
    dimanche: 0
  }[parts.weekday.toLowerCase()];

  let daysToAdd;
  let deliveryDay;
  let cutoffLabel;

  if (student) {
    daysToAdd = weekdayIndex === 4 ? 7 : (4 - weekdayIndex + 7) % 7;
    if (addDaysIso(parts, daysToAdd) === "2026-12-24") {
      if (addDaysIso(parts, 0) < CHRISTMAS_WEDNESDAY) {
        return christmasDelivery(CHRISTMAS_WEDNESDAY, "mercredi", "mardi soir");
      }
      daysToAdd += 7;
    }
    deliveryDay = "jeudi";
    cutoffLabel = "mercredi soir";
  } else if (FRIDAY_ONLY_PARTNERS.has(partnerId)) {
    daysToAdd = weekdayIndex === 5 ? 7 : (5 - weekdayIndex + 7) % 7;
    deliveryDay = "vendredi";
    cutoffLabel = "jeudi soir";
  } else if (weekdayIndex === 3 || weekdayIndex === 4) {
    daysToAdd = (5 - weekdayIndex + 7) % 7;
    deliveryDay = "vendredi";
    cutoffLabel = "jeudi soir";
  } else {
    daysToAdd = (3 - weekdayIndex + 7) % 7;
    if (daysToAdd === 0) daysToAdd = 7;
    deliveryDay = "mercredi";
    cutoffLabel = "mardi soir";
  }

  return {
    deliveryDate: addDaysIso(parts, daysToAdd),
    harvestDay: student ? "mercredi" : deliveryDay,
    ...(student ? { preparationDate: addDaysIso(parts, daysToAdd - 1) } : {}),
    cutoffLabel,
    label: `Commande pour la livraison du ${deliveryDay}`,
    timezone: TIME_ZONE
  };
}

function getAdminDelivery(partner, deliveryDate, now = new Date()) {
  const partnerId = typeof partner === "string" ? partner : partner.id;
  const student = isStudentPartner(partner);
  const parsed = new Date(`${deliveryDate}T12:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate || "") || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== deliveryDate) throw new Error("Date de livraison invalide");
  if (deliveryDate < addDaysIso(parisParts(now), 0)) throw new Error("Choisissez une livraison à venir");
  if (deliveryDate === "2026-12-22") throw new Error("La livraison du 22 décembre est avancée au lundi 21 après-midi.");
  if (deliveryDate === "2026-12-24") throw new Error("La livraison du 24 décembre est avancée au mercredi 23 après-midi.");
  const day = parsed.getUTCDay();
  if (student && day !== 4 && deliveryDate !== CHRISTMAS_WEDNESDAY) throw new Error("Les paniers étudiants sont livrés le jeudi");
  if (FRIDAY_ONLY_PARTNERS.has(partnerId) && day !== 5) throw new Error("Les paniers Saint-Genix sont livrés le vendredi");
  const preparation = new Date(parsed);
  if (student && day === 4) preparation.setUTCDate(preparation.getUTCDate() - 1);
  const isChristmasDelivery = deliveryDate === CHRISTMAS_MONDAY || deliveryDate === CHRISTMAS_WEDNESDAY;
  return {
    deliveryDate,
    harvestDay: student ? "mercredi" : ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"][day],
    preparationDate: preparation.toISOString().slice(0, 10),
    ...(isChristmasDelivery ? { period: CHRISTMAS_AFTERNOON } : {}),
    timezone: TIME_ZONE
  };
}

function getOrderPreparationDate(order) {
  const deliveryDate = order.deliveryDate;
  if (!isStudentPartner({ id: order.partnerId, name: order.partnerName }) || !/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate || "")) return deliveryDate;
  const date = new Date(`${deliveryDate}T12:00:00Z`);
  // Seules les livraisons étudiantes du jeudi passent dans la récolte du mercredi.
  // Les anciennes commandes ayant une autre date ne sont pas réinterprétées.
  if (!Number.isFinite(date.getTime()) || date.getUTCDay() !== 4) return deliveryDate;
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

module.exports = { getNextDelivery, getNextPartnerDelivery, getAdminDelivery, getOrderPreparationDate, TIME_ZONE };
