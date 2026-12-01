import { useEffect, useId, useRef, useState } from "react";
const { isBasketPartner } = require("../lib/basket-clients");
const { isFreshProduce } = require("../lib/product-seasons");
const { getBasketSuggestions, normalizeBasketSearch } = require("../lib/basket-search");
const money = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const blankRow = (id) => ({ rowId: id, productId: "", productName: "", quantity: "", unit: "kg", unitPrice: "" });

function ProductSearch({ item, products, disabled, onChange, onSelect, inputRef }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const suggestions = getBasketSuggestions(products, item.productName);
  const selected = Math.min(active, Math.max(0, suggestions.length - 1));
  function choose(product) { onSelect(product); setOpen(false); setActive(0); }
  return <div className="basket-autocomplete">
    <input ref={inputRef} role="combobox" aria-label="Produit" aria-autocomplete="list" aria-expanded={open && suggestions.length > 0} aria-controls={id} aria-activedescendant={open && suggestions.length ? `${id}-${selected}` : undefined} autoComplete="off" placeholder="Ex. patate, salade…" value={item.productName} disabled={disabled}
      onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(0); }} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
      onKeyDown={(e) => {
        if (e.key === "Escape") { setOpen(false); return; }
        if ((e.key === "ArrowDown" || e.key === "ArrowUp") && suggestions.length) { e.preventDefault(); setOpen(true); setActive((current) => (current + (e.key === "ArrowDown" ? 1 : -1) + suggestions.length) % suggestions.length); }
        if (e.key === "Enter") { e.preventDefault(); if (open && suggestions.length) choose(suggestions[selected]); }
      }} />
    {open && suggestions.length > 0 && <ul id={id} role="listbox" className="basket-suggestions">{suggestions.map((product, index) => <li role="option" id={`${id}-${index}`} aria-selected={selected === index} key={product.id} className={selected === index ? "active" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(product)}><span>{product.name}</span><small>{money.format(Number(product.price || 0))} / {product.unit}</small></li>)}</ul>}
  </div>;
}

export default function BasketComposer({ basket, partners, password, onSaved, onClose, onDirtyChange }) {
  const [draft, setDraft] = useState(() => basket ? { ...basket, items: basket.items.map((item, index) => ({ ...item, rowId: `r${index}` })) } : { name: "", partnerId: "", active: true, source: "catalog", items: [blankRow("r0")] });
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [dirty, setDirty] = useState(false);
  const counter = useRef(draft.items.length);
  const productInputs = useRef({});
  const quantityInputs = useRef({});
  const partner = partners.find((p) => p.id === draft.partnerId);
  const priceListId = partner?.priceListId;
  const sourceFile = draft.source === "file";
  const mark = () => { setDirty(true); onDirtyChange(true); setMessage(""); };
  const patch = (id, fields) => { mark(); setDraft((current) => ({ ...current, items: current.items.map((item) => item.rowId === id ? { ...item, ...fields } : item) })); };
  useEffect(() => {
    if (!priceListId) return;
    const controller = new AbortController();
    queueMicrotask(() => { if (!controller.signal.aborted) { setLoading(true); setProducts([]); } });
    fetch(`/api/products?includeHidden=true&priceListId=${encodeURIComponent(priceListId)}`, { headers: { "x-admin-password": password }, signal: controller.signal })
      .then(async (response) => { const data = await response.json(); if (!response.ok) throw new Error(data.error || "Catalogue indisponible"); return data.products || []; })
      .then((catalog) => {
        if (controller.signal.aborted) return;
        setProducts(catalog.filter(isFreshProduce));
        setDraft((current) => current.source === "file" ? current : { ...current, items: current.items.map((item) => { const p = catalog.find((p) => p.id === item.productId); return p ? { ...item, productName: p.name, unit: p.unit, unitPrice: Number(p.price || 0) } : item; }) });
      }).catch((error) => { if (!controller.signal.aborted) setMessage(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [priceListId, password]);
  useEffect(() => {
    const warn = (event) => { if (dirty) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const total = draft.items.reduce((sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0), 0);
  const add = () => {
    const id = `r${counter.current++}`; mark();
    setDraft((current) => ({ ...current, items: [...current.items, blankRow(id)] }));
    requestAnimationFrame(() => productInputs.current[id]?.focus());
  };
  async function refreshPrices() {
    setLoading(true); setMessage("");
    try {
      const response = await fetch(`/api/products?includeHidden=true&priceListId=${encodeURIComponent(priceListId)}`, { headers: { "x-admin-password": password } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Tarifs indisponibles");
      const catalog = (data.products || []).filter(isFreshProduce);
      let missing = 0;
      const items = draft.items.map((item) => {
        const byId = catalog.find((p) => p.id === item.productId);
        const matches = byId ? [byId] : catalog.filter((p) => normalizeBasketSearch(p.name) === normalizeBasketSearch(item.productName) && p.unit === item.unit);
        if (matches.length !== 1) { if (item.productName) missing++; return item; }
        const exact = matches[0];
        return { ...item, productName: exact.name, unit: exact.unit, unitPrice: Number(exact.price || 0) };
      });
      mark(); setProducts(catalog); setDraft((current) => ({ ...current, items }));
      if (missing) setMessage(`${missing} produit(s) conservé(s) avec leur tarif enregistré : aucune correspondance exacte dans le catalogue.`);
    } catch (error) { setMessage(error.message); }
    finally { setLoading(false); }
  }
  async function save(event) {
    event.preventDefault(); if (busy) return;
    const items = draft.items.filter((item) => item.productName.trim() || item.quantity !== "" || item.unitPrice !== "");
    if (!draft.name.trim() || !draft.partnerId || !items.length) return setMessage("Choisissez un client, un nom et au moins un produit.");
    for (const item of items) {
      if (!item.productName.trim() || (!sourceFile && !products.some((p) => p.id === item.productId)) || !Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0 || (item.unit !== "kg" && !Number.isInteger(Number(item.quantity))) || item.unitPrice === "" || !Number.isFinite(Number(item.unitPrice)) || Number(item.unitPrice) < 0) return setMessage("Complétez chaque ligne : produit, quantité et prix.");
    }
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/baskets", { method: "POST", headers: { "Content-Type": "application/json", "x-admin-password": password }, body: JSON.stringify({ ...draft, items, action: "save-composition" }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Enregistrement refusé");
      setDirty(false); onDirtyChange(false); await onSaved(data.basket);
    } catch (error) { setMessage(error instanceof TypeError ? "Enregistrement non confirmé. Vérifiez la bibliothèque avant de réessayer." : error.message); }
    finally { setBusy(false); }
  }
  return <form className="basket-composer" onSubmit={save}>
    <fieldset disabled={busy || loading}>
      <div className="admin-entry-fields">
        <label>Client<select required disabled={Boolean(draft.id)} value={draft.partnerId} onChange={(e) => { mark(); setProducts([]); setDraft((current) => ({ ...current, partnerId: e.target.value, items: [blankRow(`r${counter.current++}`)] })); }}><option value="">Choisir un client</option>{partners.filter((p) => p.active && isBasketPartner(p)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label>Nom du panier<input required maxLength={255} value={draft.name} onChange={(e) => { mark(); setDraft((current) => ({ ...current, name: e.target.value })); }} placeholder="Ex. Étudiant Poireaux S50" /></label>
        <label className="toggle"><input type="checkbox" checked={draft.active} onChange={(e) => { mark(); setDraft((current) => ({ ...current, active: e.target.checked })); }} />Proposer à la commande</label>
      </div>
      <div className="basket-composer-heading" aria-hidden="true"><span>Produit</span><span>Quantité</span><span>Unité</span><span>Prix unitaire</span><span>Montant</span><span /></div>
      {draft.items.map((item) => <div className="basket-composer-row" key={item.rowId}>
        <ProductSearch item={item} products={products} disabled={!partner || loading} inputRef={(el) => { productInputs.current[item.rowId] = el; }} onChange={(value) => patch(item.rowId, { productName: value, productId: "" })} onSelect={(p) => { patch(item.rowId, { productId: p.id, productName: p.name, unit: p.unit, unitPrice: Number(p.price || 0) }); quantityInputs.current[item.rowId]?.focus(); }} />
        <input ref={(el) => { quantityInputs.current[item.rowId] = el; }} aria-label={`Quantité de ${item.productName || "la ligne"}`} type="number" min={item.unit === "kg" ? "0.01" : "1"} step={item.unit === "kg" ? "0.01" : "1"} value={item.quantity} onChange={(e) => patch(item.rowId, { quantity: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        {sourceFile ? <select aria-label={`Unité de ${item.productName || "la ligne"}`} value={item.unit} onChange={(e) => patch(item.rowId, { unit: e.target.value })}><option value="kg">kg</option><option value="piece">pièce</option></select> : <span>{item.unit === "piece" ? "pièce" : item.unit}</span>}
        {sourceFile ? <input aria-label={`Prix unitaire de ${item.productName || "la ligne"}`} type="number" min="0" step="0.0001" value={item.unitPrice} onChange={(e) => patch(item.rowId, { unitPrice: e.target.value })} /> : <span>{item.unitPrice === "" ? "—" : money.format(Number(item.unitPrice))}</span>}
        <strong>{money.format((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0))}</strong>
        <button type="button" className="ghost" aria-label={`Retirer ${item.productName || "la ligne"}`} onClick={() => { mark(); setDraft((current) => ({ ...current, items: current.items.filter((row) => row.rowId !== item.rowId) })); }}>Retirer</button>
      </div>)}
      {loading && <p role="status">Chargement des tarifs…</p>}
      <div className="basket-composer-footer"><div className="actions"><button className="ghost" type="button" disabled={!partner || loading} onClick={add}>Ajouter un produit</button>{partner && <button className="ghost" type="button" disabled={loading} onClick={refreshPrices}>Actualiser les tarifs</button>}</div><strong>Total du panier : {money.format(total)}</strong></div>
      <div className="actions"><button className="primary" type="submit" disabled={loading || !partner}>{busy ? "Enregistrement…" : draft.id ? "Enregistrer les modifications" : "Enregistrer le panier"}</button>{basket && <button type="button" className="ghost" onClick={onClose}>Fermer</button>}</div>
    </fieldset>
    {message && <p role="status">{message}</p>}
  </form>;
}
