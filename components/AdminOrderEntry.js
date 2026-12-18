const { isStudentPartner, isBasketForPartner } = require("../lib/basket-clients");
import { useEffect, useState } from "react";
const { getAvailabilityLimit, getAvailableOrderItems } = require("../lib/admin-order-availability");
const { normalizeBasketSearch } = require("../lib/basket-search");
const { getBasketUnitPrice } = require("../lib/basket-pricing");
const { getNextPartnerDelivery, getAdminDelivery } = require("../lib/schedule");
const money = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const dateLabel = (value, period) => {
  const date = new Date(`${value}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Paris" });
  return period ? `${date} ${period}` : date;
};

export default function AdminOrderEntry({ partners, baskets, password, onSaved }) {
  const [partnerId, setPartnerId] = useState("");
  const [deliveryDate, setDeliveryDate] = useState("");
  const [products, setProducts] = useState([]);
  const [quantities, setQuantities] = useState({});
  const [basketQuantities, setBasketQuantities] = useState({});
  const [comment, setComment] = useState("");
  const [sendEmail, setSendEmail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [availabilityMessage, setAvailabilityMessage] = useState("");
  const partner = partners.find((p) => p.id === partnerId);
  useEffect(() => {
    if (!partner || !deliveryDate) return;
    const controller = new AbortController();
    queueMicrotask(() => { if (!controller.signal.aborted) { setLoading(true); setProducts([]); setAvailabilityMessage(""); } });
    fetch(`/api/products?partnerId=${encodeURIComponent(partner.id)}&deliveryDate=${encodeURIComponent(deliveryDate)}`, { headers: { "x-admin-password": password }, signal: controller.signal })
      .then(async (response) => { const data = await response.json(); if (!response.ok) throw new Error(data.error || "Catalogue indisponible"); return data; })
      .then((data) => { if (!controller.signal.aborted) { setProducts(data.products || []); setAvailabilityMessage(data.availabilityMessage || ""); setLoading(false); } })
      .catch((error) => { if (!controller.signal.aborted) { setMessage(error.message); setLoading(false); } });
    return () => controller.abort();
  }, [partner, password, deliveryDate]);
  const availableBaskets = baskets.filter((b) => isBasketForPartner(b, partner || partnerId, partners) && b.active !== false);
  const selected = availableBaskets.filter((b) => Number(basketQuantities[b.id]) > 0);
  const { items, unavailable } = getAvailableOrderItems(products, quantities);
  const categories = [...new Set(products.map((p) => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr"));
  const shownProducts = products.filter((p) => (!category || p.category === category) && normalizeBasketSearch(p.name).includes(normalizeBasketSearch(search)));
  let delivery; let dateError = "";
  if (partnerId && deliveryDate) { try { delivery = getAdminDelivery(partner || partnerId, deliveryDate); } catch (error) { dateError = error.message; } }
  const total = items.reduce((sum, item) => sum + item.quantity * Number(products.find((p) => p.id === item.productId)?.price || 0), 0)
    + selected.reduce((sum, b) => sum + Number(basketQuantities[b.id]) * getBasketUnitPrice(b, products), 0);
  async function submit(event) {
    event.preventDefault();
    if (busy || submitted || loading || unavailable.length || dateError || (!items.length && !selected.length)) return;
    const recap = [...selected.map((b) => `${basketQuantities[b.id]} × ${b.name}`), ...items.map((item) => `${item.quantity} ${products.find((p) => p.id === item.productId)?.unit} ${products.find((p) => p.id === item.productId)?.name}`)].join("\n");
    if (!window.confirm(`Enregistrer pour ${partner.name}, livraison ${dateLabel(deliveryDate, delivery.period)} ?\n\n${recap}\n\nTotal estimé : ${money.format(total)}`)) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json", "x-admin-password": password }, body: JSON.stringify({ action: "admin-create", availabilityOnly: true, partnerId, deliveryDate, items, basketSelections: selected.map((b) => ({ basketId: b.id, quantity: Number(basketQuantities[b.id]) })), comment, sendEmail }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Commande refusée");
      setSubmitted(true); setQuantities({}); setBasketQuantities({}); setComment("");
      setMessage(`Commande enregistrée pour le ${dateLabel(data.delivery.deliveryDate, data.delivery.period)}.${sendEmail && !data.email?.sent ? " Le mail n’a pas été envoyé." : ""}`);
      await onSaved();
    } catch (error) { setMessage(`Enregistrement non confirmé : ${error.message}. Vérifiez les commandes avant de recommencer.`); setSubmitted(true); }
    finally { setBusy(false); }
  }
  return <form onSubmit={submit}>
    <h2>Passage de commande</h2>
    <fieldset disabled={busy || submitted} className="admin-order-fieldset">
      <div className="admin-entry-fields">
        <label>Client<select required value={partnerId} onChange={(e) => { const id = e.target.value; setPartnerId(id); setProducts([]); setLoading(Boolean(id)); setQuantities({}); setBasketQuantities({}); setComment(""); setSendEmail(false); setMessage(""); setSearch(""); setCategory(""); setAvailabilityMessage(""); setDeliveryDate(id ? getNextPartnerDelivery(partners.find((p) => p.id === id) || id).deliveryDate : ""); }}><option value="">Choisir un client</option>{partners.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label>Livraison<input type="date" required value={deliveryDate} onChange={(e) => { setDeliveryDate(e.target.value); setQuantities({}); setProducts([]); setAvailabilityMessage(""); setCategory(""); setSearch(""); setMessage(""); setLoading(Boolean(partnerId && e.target.value)); }} /></label>
        {delivery?.period && <p>Livraison {delivery.period}</p>}
        {isStudentPartner(partner || partnerId) && delivery && <p>Préparation : {dateLabel(delivery.preparationDate)}</p>}
      </div>
      {dateError && <p role="alert">{dateError}</p>}
      {availableBaskets.length > 0 && <fieldset className="admin-entry-box"><legend>Paniers</legend>{availableBaskets.map((b) => <label className="admin-order-line" key={b.id}><span>{b.name}<small>{b.items.map((item) => `${item.quantity} ${item.unit} ${item.productName}`).join(" · ")}</small></span><input aria-label={`Nombre de ${b.name}`} type="number" min="0" step="1" value={basketQuantities[b.id] || ""} onChange={(e) => setBasketQuantities((current) => ({ ...current, [b.id]: e.target.value }))} /></label>)}</fieldset>}
      {partner && <details className="admin-entry-box" open={availableBaskets.length === 0}>
        <summary>Disponibilités</summary>
        {availabilityMessage && <p>{availabilityMessage}</p>}
        <div className="admin-entry-fields"><input aria-label="Rechercher un produit disponible" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Rechercher un produit" /><select aria-label="Catégorie des disponibilités" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">Toutes les catégories</option>{categories.map((name) => <option key={name}>{name}</option>)}</select></div>
        {loading ? <p role="status">Chargement des disponibilités…</p> : shownProducts.length ? shownProducts.map((p) => <label className="admin-order-line" key={p.id}><span>{p.name} · {money.format(Number(p.price || 0))} / {p.unit}{getAvailabilityLimit(p) !== undefined && <small>Disponible : {getAvailabilityLimit(p)} {p.unit}</small>}</span><input aria-label={`Quantité de ${p.name}`} type="number" min="0" max={getAvailabilityLimit(p)} step={p.unit === "kg" ? "0.01" : "1"} value={quantities[p.id] || ""} onChange={(e) => setQuantities((current) => ({ ...current, [p.id]: e.target.value }))} /></label>) : <p>Aucun produit disponible pour cette sélection.</p>}
      </details>}
      {!loading && unavailable.length > 0 && <p role="alert">Des produits saisis ne sont plus disponibles. <button className="ghost" type="button" onClick={() => setQuantities(Object.fromEntries(items.map((item) => [item.productId, item.quantity])))}>Retirer ces produits</button></p>}

      {partner && <div className="admin-entry-box"><label>Commentaire<textarea maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} /></label><label className="toggle"><input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />Envoyer la confirmation par mail</label></div>}
      <div className="section-heading"><strong>Total estimé : {money.format(total)}</strong><button className="primary" type="submit" disabled={loading || unavailable.length > 0 || (!products.length && !selected.length) || !partner || !delivery || Boolean(dateError) || (!items.length && !selected.length)}>{busy ? "Enregistrement…" : "Enregistrer la commande"}</button></div>
    </fieldset>
    {message && <p role="status">{message}</p>}
    {submitted && <button className="ghost" type="button" onClick={() => { setSubmitted(false); setMessage(""); }}>Nouvelle commande</button>}
  </form>;
}
