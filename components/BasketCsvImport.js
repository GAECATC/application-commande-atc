import { useState } from "react";
const { isBasketPartner } = require("../lib/basket-clients");
const money = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });

export default function BasketCsvImport({ partners, password, onSaved }) {
  const [partnerId, setPartnerId] = useState("");
  const [csv, setCsv] = useState("");
  const [preview, setPreview] = useState(null);
  const [expected, setExpected] = useState({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function request(action, text = csv, client = partnerId) {
    setBusy(true); setMessage("");
    if (action === "preview") setPreview(null);
    try {
      const response = await fetch("/api/basket-import", { method: "POST", headers: { "Content-Type": "application/json", "x-admin-password": password }, body: JSON.stringify({ action, partnerId: client, csv: text, expected }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Import non confirmé. Actualisez la liste avant de réessayer.");
      if (action === "preview") { setPreview(data.baskets); setExpected(data.expected); }
      else { setPreview(null); setCsv(""); setExpected({}); setMessage(`${data.saved.length} panier(s) enregistré(s).`); await onSaved(); }
    } catch (error) {
      setMessage(error.message);
      if (action === "import") { setPreview(null); await onSaved(); }
    } finally { setBusy(false); }
  }
  return <details className="basket-import-box">
    <summary>Importer des compositions</summary>
    <div className="admin-entry-fields">
      <label>Client<select disabled={busy} value={partnerId} onChange={(e) => { const client = e.target.value; setPartnerId(client); setPreview(null); setExpected({}); setMessage(""); if (client && csv) request("preview", csv, client); }}><option value="">Choisir un client</option>{partners.filter((p) => p.active && isBasketPartner(p)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label>Fichier CSV<input type="file" accept=".csv,text/csv" disabled={busy} onChange={async (e) => {
        setPreview(null); setExpected({}); setCsv(""); setMessage(""); const file = e.target.files[0];
        if (!file) return;
        if (file.size > 200000) return setMessage("Fichier trop volumineux (200 Ko maximum)");
        try { const text = await file.text(); setCsv(text); if (partnerId) await request("preview", text); } catch { setMessage("Lecture du fichier impossible"); }
      }} /></label>
      <a href="/modeles/compositions-paniers.csv" download>Télécharger le modèle CSV</a>
      <button type="button" className="ghost" disabled={busy || !partnerId || !csv} onClick={() => request("preview")}>Actualiser l’aperçu</button>
    </div>
    {preview && <div className="basket-import-preview">{preview.map((b) => <article key={b.sourceKey}>
      <strong>{b.name}</strong>{b.operation === "update" && <p>Remplace la composition enregistrée. Les commandes existantes sont conservées.</p>}
      <ul>{b.items.map((item) => <li key={item.productId}>{item.productName} : {item.quantity} {item.unit} à {money.format(item.unitPrice)} / {item.unit}</li>)}</ul>
      <span>{money.format(b.items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0))} / panier</span>
    </article>)}<button type="button" className="primary" disabled={busy} onClick={() => request("import")}>{busy ? "Enregistrement…" : "Enregistrer ces compositions"}</button></div>}
    {message && <p role="status">{message}</p>}
  </details>;
}
