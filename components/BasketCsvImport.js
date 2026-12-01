import { useState } from "react";
const { isBasketPartner } = require("../lib/basket-clients");

export default function BasketCsvImport({ partners, password, onSaved }) {
  const [partnerId, setPartnerId] = useState("");
  const [csv, setCsv] = useState("");
  const [preview, setPreview] = useState(null);
  const [unresolved, setUnresolved] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [mappings, setMappings] = useState({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function request(action) {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/basket-import", { method: "POST", headers: { "Content-Type": "application/json", "x-admin-password": password }, body: JSON.stringify({ action, partnerId, csv, mappings }) });
      const data = await response.json();
      if (action === "import") { setPreview(null); setCsv(""); await onSaved(); }
      if (!response.ok) throw new Error(data.error || "Import non confirmé. Actualisez la liste avant de réessayer.");
      if (action === "preview") {
        setPreview(data.baskets || null);
        setUnresolved(data.unresolved || []);
        setCatalog(data.products || []);
      }
      else { setUnresolved([]); setMappings({}); setMessage(`${data.saved.length} panier(s) enregistré(s).`); }
    } catch (error) { setMessage(error.message); if (action === "import") { setPreview(null); setCsv(""); } }
    finally { setBusy(false); }
  }
  return <details className="basket-import-box">
    <summary>Importer des compositions</summary>
    <div className="admin-entry-fields">
      <label>Client<select disabled={busy} value={partnerId} onChange={(e) => { setPartnerId(e.target.value); setPreview(null); setUnresolved([]); setMappings({}); setCatalog([]); setMessage(""); }}><option value="">Choisir un client</option>{partners.filter((p) => p.active && isBasketPartner(p)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label>Fichier CSV<input type="file" accept=".csv,text/csv" disabled={busy} onChange={async (e) => {
        setPreview(null); setUnresolved([]); setMappings({}); setCatalog([]); setCsv(""); setMessage(""); const file = e.target.files[0];
        if (!file) return;
        if (file.size > 200000) return setMessage("Fichier trop volumineux (200 Ko maximum)");
        try { const text = await file.text(); setCsv(text); } catch { setMessage("Lecture du fichier impossible"); }
      }} /></label>
      <a href="/modeles/compositions-paniers.csv" download>Télécharger le modèle CSV</a>
      <button type="button" className="ghost" disabled={busy || !partnerId || !csv} onClick={() => request("preview")}>Afficher l’aperçu</button>
    </div>
    {unresolved.length > 0 && <fieldset className="admin-entry-box" disabled={busy}>
      <legend>Produits à associer</legend>
      {unresolved.map((row) => <label className="admin-order-line" key={row.key}>
        <span>{row.product} ({row.unit})</span>
        <select aria-label={`Produit du catalogue pour ${row.product} (${row.unit})`} value={mappings[row.key] || ""} onChange={(e) => { setMappings((current) => ({ ...current, [row.key]: e.target.value })); setPreview(null); }}>
          <option value="">Choisir le produit du catalogue</option>
          {catalog.filter((p) => p.unit === row.unit).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>)}
        </select>
      </label>)}
      <button className="ghost" type="button" disabled={unresolved.some((row) => !mappings[row.key])} onClick={() => request("preview")}>Valider les produits et afficher l’aperçu</button>
    </fieldset>}
    {preview && <div className="basket-import-preview">{preview.map((b) => <article key={b.name}><strong>{b.name}</strong><ul>{b.items.map((item) => <li key={item.productId}>{item.productName} : {item.quantity} {item.unit}</li>)}</ul><span>{new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(b.items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0))} / panier</span></article>)}<button type="button" className="primary" disabled={busy} onClick={() => request("import")}>{busy ? "Enregistrement…" : "Enregistrer ces compositions"}</button></div>}
    {message && <p role="status">{message}</p>}
  </details>;
}
