import { useEffect, useState } from "react";
const { getNextPartnerDelivery, getAdminDelivery } = require("../lib/schedule");
const money = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const dateLabel = (value) => new Date(`${value}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Paris" });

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
  const partner = partners.find((p) => p.id === partnerId);
  useEffect(() => {
    if (!partner) return;
    const controller = new AbortController();
    fetch(`/api/products?includeHidden=true&priceListId=${encodeURIComponent(partner.priceListId)}`, { headers: { "x-admin-password": password }, signal: controller.signal })
      .then(async (response) => { const data = await response.json(); if (!response.ok) throw new Error(data.error || "Catalogue indisponible"); return data; })
      .then((data) => { if (!controller.signal.aborted) { setProducts(data.products || []); setLoading(false); } })
      .catch((error) => { if (!controller.signal.aborted) { setMessage(error.message); setLoading(false); } });
    return () => controller.abort();
  }, [partner, password]);
  const availableBaskets = baskets.filter((b) => b.partnerId === partnerId && b.active !== false);
  const selected = availableBaskets.filter((b) => Number(basketQuantities[b.id]) > 0);
  const items = Object.entries(quantities).filter(([, q]) => Number(q) > 0).map(([productId, quantity]) => ({ productId, quantity: Number(quantity) }));
  let delivery; let dateError = "";
  if (partnerId && deliveryDate) { try { delivery = getAdminDelivery(partnerId, deliveryDate); } catch (error) { dateError = error.message; } }
  const total = items.reduce((sum, item) => sum + item.quantity * Number(products.find((p) => p.id === item.productId)?.price || 0), 0)
    + selected.reduce((sum, b) => sum + Number(basketQuantities[b.id]) * b.items.reduce((amount, item) => amount + item.quantity * Number(products.find((p) => p.id === item.productId)?.price || 0), 0), 0);
  async function submit(event) {
    event.preventDefault();
    if (busy || submitted || dateError || (!items.length && !selected.length)) return;
    const recap = [...selected.map((b) => `${basketQuantities[b.id]} × ${b.name}`), ...items.map((item) => `${item.quantity} ${products.find((p) => p.id === item.productId)?.unit} ${products.find((p) => p.id === item.productId)?.name}`)].join("\n");
    if (!window.confirm(`Enregistrer pour ${partner.name}, livraison ${dateLabel(deliveryDate)} ?\n\n${recap}\n\nTotal estimé : ${money.format(total)}`)) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json", "x-admin-password": password }, body: JSON.stringify({ action: "admin-create", partnerId, deliveryDate, items, basketSelections: selected.map((b) => ({ basketId: b.id, quantity: Number(basketQuantities[b.id]) })), comment, sendEmail }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Commande refusée");
      setSubmitted(true); setQuantities({}); setBasketQuantities({}); setComment("");
      setMessage(`Commande enregistrée pour le ${dateLabel(data.delivery.deliveryDate)}.${sendEmail && !data.email?.sent ? " Le mail n’a pas été envoyé." : ""}`);
      await onSaved();
    } catch (error) { setMessage(`Enregistrement non confirmé : ${error.message}. Vérifiez les commandes avant de recommencer.`); setSubmitted(true); }
    finally { setBusy(false); }
  }
  return <form onSubmit={submit}>
    <h2>Passage de commande</h2>
    <fieldset disabled={busy || submitted} className="admin-order-fieldset">
      <div className="admin-entry-fields">
        <label>Client<select required value={partnerId} onChange={(e) => { const id = e.target.value; setPartnerId(id); setProducts([]); setLoading(Boolean(id)); setQuantities({}); setBasketQuantities({}); setComment(""); setSendEmail(false); setMessage(""); setDeliveryDate(id ? getNextPartnerDelivery(id).deliveryDate : ""); }}><option value="">Choisir un client</option>{partners.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label>Livraison<input type="date" required value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} /></label>
        {partnerId === "panier-etudiant" && delivery && <p>Préparation : {dateLabel(delivery.preparationDate)}</p>}
      </div>
      {dateError && <p role="alert">{dateError}</p>}
      {availableBaskets.length > 0 && <fieldset className="admin-entry-box"><legend>Paniers</legend>{availableBaskets.map((b) => <label className="admin-order-line" key={b.id}><span>{b.name}<small>{b.items.map((item) => `${item.quantity} ${item.unit} ${item.productName}`).join(" · ")}</small></span><input aria-label={`Nombre de ${b.name}`} type="number" min="0" step="1" value={basketQuantities[b.id] || ""} onChange={(e) => setBasketQuantities((current) => ({ ...current, [b.id]: e.target.value }))} /></label>)}</fieldset>}
      {partner && <details className="admin-entry-box"><summary>Produits à l’unité</summary><input aria-label="Rechercher un produit" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Rechercher un produit" />{products.filter((p) => p.name.toLocaleLowerCase("fr").includes(search.toLocaleLowerCase("fr"))).map((p) => <label className="admin-order-line" key={p.id}><span>{p.name} · {money.format(Number(p.price || 0))} / {p.unit}</span><input aria-label={`Quantité de ${p.name}`} type="number" min="0" step={p.unit === "kg" ? "0.01" : "1"} value={quantities[p.id] || ""} onChange={(e) => setQuantities((current) => ({ ...current, [p.id]: e.target.value }))} /></label>)}</details>}
      {partner && <div className="admin-entry-box"><label>Commentaire<textarea maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} /></label><label className="toggle"><input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />Envoyer la confirmation par mail</label></div>}
      <div className="section-heading"><strong>Total estimé : {money.format(total)}</strong><button className="primary" type="submit" disabled={loading || !products.length || !partner || !delivery || Boolean(dateError) || (!items.length && !selected.length)}>{busy ? "Enregistrement…" : "Enregistrer la commande"}</button></div>
    </fieldset>
    {message && <p role="status">{message}</p>}
    {submitted && <button className="ghost" type="button" onClick={() => { setSubmitted(false); setMessage(""); }}>Nouvelle commande</button>}
  </form>;
}
