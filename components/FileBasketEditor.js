import { useState } from "react";

export default function FileBasketEditor({ basket, password, onSaved, onClose }) {
  const [draft, setDraft] = useState(() => ({ ...basket, items: basket.items.map((item) => ({ ...item })) }));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const patch = (index, field, value) => setDraft((current) => ({ ...current, items: current.items.map((item, i) => i === index ? { ...item, [field]: value } : item) }));
  async function save() {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/baskets", { method: "POST", headers: { "Content-Type": "application/json", "x-admin-password": password }, body: JSON.stringify(draft) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Enregistrement non confirmé");
      await onSaved(); onClose();
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  return <fieldset className="admin-entry-box" disabled={busy}>
    <legend>Modifier la composition importée</legend>
    <label>Nom du panier<input value={draft.name} onChange={(e) => setDraft((current) => ({ ...current, name: e.target.value }))} /></label>
    <label className="toggle"><input type="checkbox" checked={draft.active} onChange={(e) => setDraft((current) => ({ ...current, active: e.target.checked }))} />Actif</label>
    {draft.items.map((item, i) => <div className="file-basket-edit-row" key={i}>
      <label>Produit<input value={item.productName} onChange={(e) => patch(i, "productName", e.target.value)} /></label>
      <label>Quantité<input type="number" min="0.01" step={item.unit === "kg" ? "0.01" : "1"} value={item.quantity} onChange={(e) => patch(i, "quantity", e.target.value)} /></label>
      <label>Unité<select value={item.unit} onChange={(e) => patch(i, "unit", e.target.value)}><option value="kg">kg</option><option value="piece">pièce</option></select></label>
      <label>Prix unitaire (€)<input type="number" min="0" step="0.0001" value={item.unitPrice} onChange={(e) => patch(i, "unitPrice", e.target.value)} /></label>
      <button className="ghost" type="button" onClick={() => setDraft((current) => ({ ...current, items: current.items.filter((_, n) => n !== i) }))}>Retirer</button>
    </div>)}
    <div className="actions"><button className="ghost" type="button" onClick={() => setDraft((current) => ({ ...current, items: [...current.items, { productName: "", quantity: "", unit: "kg", unitPrice: "" }] }))}>Ajouter un produit</button><button className="primary" type="button" onClick={save}>{busy ? "Enregistrement…" : "Enregistrer la composition"}</button><button className="ghost" type="button" onClick={onClose}>Fermer</button></div>
    {message && <p role="alert">{message}</p>}
  </fieldset>;
}
