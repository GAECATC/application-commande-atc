import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import styles from "@/styles/client-portal.module.css";
const { PRODUCT_CATEGORIES } = require("@/lib/product-categories");
const { MAX_ORDER_COMMENT_LENGTH } = require("@/lib/order-comment");

const currency = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });

function emailResultMessage(email) {
  if (!email || email.sent) return "";
  const messages = {
    "missing-recipient": " Aucune confirmation par courriel n’a été envoyée : aucune adresse n’est renseignée pour ce compte.",
    "missing-smtp-config": " La commande est enregistrée, mais l’envoi des courriels n’est pas configuré sur l’application.",
    "smtp-timeout": " La commande est enregistrée, mais le serveur de messagerie n’a pas répondu dans le délai prévu. L’origine exacte du ralentissement ne peut pas être déterminée.",
    "smtp-authentication": " La commande est enregistrée, mais le serveur de messagerie de la ferme a refusé l’authentification.",
    "smtp-dns": " La commande est enregistrée, mais l’adresse du serveur de messagerie n’a pas pu être résolue.",
    "recipient-rejected": " La commande est enregistrée, mais le serveur destinataire a refusé l’adresse de courriel.",
    "smtp-connection": " La commande est enregistrée, mais la connexion au serveur de messagerie a échoué.",
    "smtp-unknown": " La commande est enregistrée, mais le courriel n’a pas pu être envoyé. Le serveur n’a pas fourni de cause exploitable."
  };
  return messages[email.reason] || " La commande est enregistrée, mais aucun détail fiable n’est disponible sur l’échec du courriel.";
}

export default function ClientPortal({ initialSession }) {
  const [session, setSession] = useState(initialSession);
  const [products, setProducts] = useState([]);
  const [baskets, setBaskets] = useState([]);
  const [basketQuantities, setBasketQuantities] = useState({});
  const [partnerId, setPartnerId] = useState("");
  const [code, setCode] = useState("");
  const [partner, setPartner] = useState(null);
  const [quantities, setQuantities] = useState({});
  const [orders, setOrders] = useState([]);
  const [editingOrder, setEditingOrder] = useState(null);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [comment, setComment] = useState("");
  const [commentOpen, setCommentOpen] = useState(false);
  const [availabilityMessage, setAvailabilityMessage] = useState("");
  const [viewMode, setViewMode] = useState("list");
  const catalogRef = useRef(null);
  const recapRef = useRef(null);

  useEffect(() => {
    if (!partner || !recapRef.current) return;
    const recap = recapRef.current;
    const mobile = window.matchMedia("(max-width: 760px)");
    const adaptRecap = () => { recap.open = !mobile.matches; };
    adaptRecap();
    mobile.addEventListener("change", adaptRecap);
    return () => mobile.removeEventListener("change", adaptRecap);
  }, [partner]);

  useEffect(() => {
    if (initialSession) return;
    async function load() {
      const sessionRes = await fetch("/api/session");
      const sessionData = await sessionRes.json();
      setSession(sessionData);
    }
    load().catch(() => setErrorMessage("Impossible de charger le catalogue."));
  }, [initialSession]);

  const grouped = useMemo(() => {
    const groups = products.reduce((acc, product) => {
      acc[product.category] = acc[product.category] || [];
      acc[product.category].push(product);
      return acc;
    }, {});
    for (const categoryProducts of Object.values(groups)) {
      categoryProducts.sort((productA, productB) =>
        productA.name.localeCompare(productB.name, "fr", { sensitivity: "base", numeric: true })
      );
    }
    return Object.fromEntries(
      Object.entries(groups).sort(([categoryA], [categoryB]) => {
        const indexA = PRODUCT_CATEGORIES.indexOf(categoryA);
        const indexB = PRODUCT_CATEGORIES.indexOf(categoryB);
        if (indexA === -1 && indexB === -1) return categoryA.localeCompare(categoryB, "fr");
        if (indexA === -1) return 1;
        if (indexB === -1) return -1;
        return indexA - indexB;
      })
    );
  }, [products]);

  const basketTotal = baskets.reduce((sum, basket) => {
    const count = Number(basketQuantities[basket.id] || 0);
    return sum + count * basket.items.reduce((basketSum, item) => {
      const product = products.find((entry) => entry.id === item.productId);
      return basketSum + Number(item.quantity) * Number(item.unitPrice ?? product?.price ?? 0);
    }, 0);
  }, 0);
  const total = products.reduce((sum, product) => sum + (Number(quantities[product.id]) || 0) * product.price, 0) + basketTotal;
  const selectedItems = products
    .map((product) => ({ ...product, quantity: Number(quantities[product.id]) || 0 }))
    .filter((product) => product.quantity > 0);
  const selectedBaskets = baskets
    .map((basket) => ({
      ...basket,
      quantity: Number(basketQuantities[basket.id]) || 0,
      unitTotal: basket.items.reduce((sum, item) => {
        const product = products.find((entry) => entry.id === item.productId);
        return sum + Number(item.quantity) * Number(item.unitPrice ?? product?.price ?? 0);
      }, 0)
    }))
    .filter((basket) => basket.quantity > 0);
  const selectionCount = selectedItems.length + selectedBaskets.length;

  async function loadProducts(nextPartnerId, nextCode) {
    const response = await fetch(`/api/products?partnerId=${encodeURIComponent(nextPartnerId)}`, { headers: { "x-partner-code": nextCode } });
    const data = await response.json();
    if (!response.ok) {
      setProducts([]);
      setErrorMessage(data.error || "Impossible de charger le catalogue.");
      return;
    }
    setProducts(data.products || []);
    setAvailabilityMessage(data.availabilityMessage || "");
    if (data.delivery) {
      setSession((current) => ({ ...(current || {}), delivery: data.delivery }));
    }
  }

  function refreshPage() {
    if (loading) return;
    const hasDraft = Boolean(editingOrder || comment.trim())
      || Object.values(quantities).some((quantity) => Number(quantity) > 0)
      || Object.values(basketQuantities).some((quantity) => Number(quantity) > 0);
    if (hasDraft && !window.confirm("Actualiser toute la page ? Les quantités et le commentaire non enregistrés seront effacés. Les commandes déjà enregistrées seront conservées.")) return;
    window.location.reload();
  }

  async function loadOrders(nextPartnerId, nextCode) {
    const response = await fetch(`/api/orders?partnerId=${encodeURIComponent(nextPartnerId)}`, { headers: { "x-partner-code": nextCode } });
    const data = await response.json();
    if (!response.ok) {
      setOrders([]);
      setErrorMessage(data.error || "Impossible de charger les commandes.");
      return;
    }
    setOrders(data.orders || []);
  }

  async function loadBaskets(nextPartnerId, nextCode) {
    try {
      const response = await fetch(`/api/baskets?partnerId=${encodeURIComponent(nextPartnerId)}`, { headers: { "x-partner-code": nextCode } });
      const data = await response.json();
      setBaskets(response.ok ? (data.baskets || []) : []);
    } catch {
      setBaskets([]);
    }
  }

  async function login(event) {
    event.preventDefault();
    setMessage("");
    setErrorMessage("");
    const response = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "partner", partnerId, code })
    });
    const data = await response.json();
    if (!response.ok) return setErrorMessage(data.error || "Connexion refusée.");
    setPartner(data.partner);
    localStorage.setItem("atc-partner", JSON.stringify({ partnerId, code, partner: data.partner }));
    await Promise.all([loadProducts(partnerId, code), loadOrders(partnerId, code), loadBaskets(partnerId, code)]);
  }

  useEffect(() => {
    const saved = localStorage.getItem("atc-partner");
    if (!saved) return;
    try {
      const parsed = JSON.parse(saved);
      queueMicrotask(() => {
        setPartnerId(parsed.partnerId);
        setCode(parsed.code);
        setPartner(parsed.partner);
        loadProducts(parsed.partnerId, parsed.code);
        loadOrders(parsed.partnerId, parsed.code);
        loadBaskets(parsed.partnerId, parsed.code);
      });
    } catch {
      localStorage.removeItem("atc-partner");
    }
  }, []);

  async function submitOrder() {
    if (loading) return;
    setLoading(true);
    setMessage("");
    setErrorMessage("");
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 25000);
    try {
      const mergedQuantities = Object.fromEntries(Object.entries(quantities).map(([productId, quantity]) => [productId, Number(quantity) || 0]));
      for (const basket of baskets) {
        const count = Number(basketQuantities[basket.id] || 0);
        if (count <= 0) continue;
        for (const item of basket.items) {
          mergedQuantities[item.productId] = (mergedQuantities[item.productId] || 0) + Number(item.quantity) * count;
        }
      }
      const items = Object.entries(mergedQuantities).map(([productId, quantity]) => ({ productId, quantity }));
      const basketSelections = baskets
        .map((basket) => ({ basketId: basket.id, quantity: Number(basketQuantities[basket.id] || 0) }))
        .filter((basket) => basket.quantity > 0);
      const isEditing = Boolean(editingOrder);
      const response = await fetch("/api/orders", {
        method: isEditing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: editingOrder?.id, partnerId, code, items, comment, basketSelections }),
        signal: controller.signal
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return setErrorMessage(data.error || "La commande n’a pas pu être enregistrée.");
      setQuantities({});
      setBasketQuantities({});
      setComment("");
      setCommentOpen(false);
      setEditingOrder(null);
      await loadOrders(partnerId, code);
      const deliveryDate = data.delivery?.deliveryDate || data.order?.deliveryDate;
      const period = data.delivery?.period;
      setMessage(`${isEditing ? "Commande modifiée" : "Commande enregistrée"} pour le ${formatDate(deliveryDate)}${period ? ` ${period}` : ""}.${emailResultMessage(data.email)}`);
    } catch (error) {
      setErrorMessage(navigator.onLine === false
        ? "La connexion internet de cet appareil est interrompue. Actualisez toute la page lorsque la connexion est revenue avant de réessayer."
        : error.name === "AbortError"
        ? "Le serveur met trop de temps à répondre. Actualisez toute la page avant de réessayer : la commande a peut-être déjà été enregistrée."
        : "La confirmation n’a pas été reçue. L’origine exacte n’a pas pu être déterminée. Actualisez toute la page avant de réessayer.");
    } finally {
      window.clearTimeout(timeoutId);
      setLoading(false);
    }
  }

  function editOrder(order) {
    const nextQuantities = {};
    for (const item of order.items) {
      nextQuantities[item.productId] = String(item.quantity);
    }
    setEditingOrder(order);
    setQuantities(nextQuantities);
    setComment(order.comment || "");
    setCommentOpen(Boolean(order.comment));
    setMessage("");
    requestAnimationFrame(() => {
      if (recapRef.current) recapRef.current.open = true;
      catalogRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  function clearDraft() {
    setEditingOrder(null);
    setQuantities({});
    setBasketQuantities({});
    setComment("");
    setCommentOpen(false);
    setMessage("");
    setErrorMessage("");
  }

  async function deleteOrder(order) {
    if (!window.confirm("Supprimer cette commande ?")) return;

    setLoading(true);
    setMessage("");
    setErrorMessage("");
    const response = await fetch("/api/orders", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId: order.id, partnerId, code })
    });
    const data = await response.json();
    setLoading(false);
    if (!response.ok) return setErrorMessage(data.error || "Suppression refusée.");

    if (editingOrder?.id === order.id) clearDraft();
    await loadOrders(partnerId, code);
    setMessage("Commande supprimée.");
  }

  if (!session) return <main className="shell"><p>Chargement...</p></main>;

  return (
    <main className={`shell${partner ? ` ${styles.portal}` : ""}`}>
      <header className={`topbar${partner ? ` ${styles.header}` : ""}`}>
        <div className="brand-lockup">
          <Image className="brand-logo" src="/logo-atc.jpg" alt="GAEC à travers champs" width={80} height={75} priority />
          <div>
          <h1>Portail commandes pro</h1>
          {partner && <p className={styles.partnerName}>{partner.name}</p>}
          </div>
        </div>
        <nav className={partner ? styles.account : undefined} aria-label="Compte client">
          {partner && <>
            <Link className="link-button" href="/historique">Historique des commandes</Link>
            <button className="ghost" type="button" onClick={() => { localStorage.removeItem("atc-partner"); setPartner(null); setProducts([]); setOrders([]); clearDraft(); }}>Déconnexion</button>
          </>}
          <Link className="link-button" href="/admin">Admin</Link>
        </nav>
      </header>

      {errorMessage && <div className="client-error-overlay" role="presentation">
        <section className="client-error-dialog" role="alertdialog" aria-modal="true" aria-labelledby="client-error-title">
          <button type="button" className="client-error-close" aria-label="Fermer le message d’erreur" onClick={() => setErrorMessage("")}>×</button>
          <strong id="client-error-title">Une erreur est survenue</strong>
          <p>{errorMessage}</p>
        </section>
      </div>}

      <section className={`status-band${partner ? ` ${styles.delivery}` : ""}`}>
        <div>
          <span className="badge">{session.delivery.label}</span>
          <h2>Livraison prévue le {formatDate(session.delivery.deliveryDate)}{session.delivery.period && ` ${session.delivery.period}`}</h2>
          {!partner && <p>Commande attendue au plus tard {session.delivery.cutoffLabel}.</p>}
        </div>
        {partner && <p className={styles.deadline}>Commande attendue au plus tard<br /> <strong>{session.delivery.cutoffLabel}.</strong></p>}
      </section>

      {!partner ? (
        <form className="panel login-panel" onSubmit={login}>
          <h2>Connexion partenaire</h2>
          <label>
            Identifiant
            <input
              value={partnerId}
              onChange={(event) => setPartnerId(event.target.value)}
              placeholder="Identifiant"
              autoComplete="username"
            />
          </label>
          <label>
            Code
            <input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="Code"
              autoComplete="current-password"
            />
          </label>
          <button className="primary" type="submit">Se connecter</button>
          {message && <p className="notice">{message}</p>}
        </form>
      ) : (
        <>
          {availabilityMessage && <section className={`panel client-availability-message ${styles.farmMessage}`}>
            <h2>Message de la ferme</h2>
            <p>{availabilityMessage}</p>
          </section>}

          <div className={styles.workspace}>
            <div className={styles.catalog}>
              {baskets.length > 0 && !editingOrder && (
                <section className={`panel basket-order-panel ${styles.baskets}`}>
                  <div className="section-heading">
                    <div>
                      <h2>Commander des paniers</h2>
                      <p className="section-note">Indiquez uniquement le nombre de paniers souhaité. Les quantités de produits sont calculées automatiquement.</p>
                    </div>
                  </div>
                  <div className="basket-client-grid">
                    {baskets.map((basket) => (
                      <article className="basket-client-card" key={basket.id}>
                        <div className="basket-client-content">
                          <div className="basket-client-heading">
                            <h3>{basket.name}</h3>
                            <strong>{currency.format(basket.items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unitPrice || 0), 0))} / panier</strong>
                          </div>
                          <div className="basket-client-items">
                            {basket.items.map((item) => {
                              const product = products.find((entry) => entry.id === item.productId);
                              const unit = item.unit || product?.unit;
                              const unitPrice = Number(item.unitPrice ?? product?.price ?? 0);
                              return <div className="basket-client-item" key={item.productId}>
                                <span className="basket-item-name">{item.productName || product?.name || item.productId}</span>
                                <span className="basket-item-quantity">{formatNumber(item.quantity)} {unitLabel(unit)}</span>
                                <span className="basket-item-unit-price">{currency.format(unitPrice)} / {unitLabel(unit)}</span>
                                <strong>{currency.format(Number(item.quantity) * unitPrice)}</strong>
                              </div>;
                            })}
                          </div>
                        </div>
                        <div className="basket-client-order-row">
                          <label>
                            Nombre de paniers
                            <input type="number" min="0" step="1" value={basketQuantities[basket.id] || ""} onChange={(event) => setBasketQuantities((current) => ({ ...current, [basket.id]: event.target.value }))} />
                          </label>
                          {Number(basketQuantities[basket.id] || 0) > 0 && <strong className="basket-client-subtotal">Sous-total : {currency.format(Number(basketQuantities[basket.id]) * basket.items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unitPrice || 0), 0))}</strong>}
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              )}

              <div className={styles.catalogHeading} id="catalogue" ref={catalogRef}>
                <div>
                  <h2>Produits disponibles</h2>
                  <p>{products.length} produit{products.length === 1 ? "" : "s"}</p>
                </div>
                <div className={`segmented ${styles.viewMode}`} role="group" aria-label="Affichage catalogue">
                  <button
                    className={viewMode === "list" ? "active" : ""}
                    type="button"
                    aria-pressed={viewMode === "list"}
                    onClick={() => setViewMode("list")}
                  >
                    Lignes
                  </button>
                  <button
                    className={viewMode === "grid" ? "active" : ""}
                    type="button"
                    aria-pressed={viewMode === "grid"}
                    onClick={() => setViewMode("grid")}
                  >
                    Blocs
                  </button>
                </div>
              </div>

              <nav className={styles.categories} aria-label="Aller à une catégorie">
                {Object.keys(grouped).map((category, index) => <a className="link-button" key={category} href={`#catalogue-categorie-${index}`}>{category}</a>)}
              </nav>

              {Object.entries(grouped).map(([category, items], index) => (
                <section key={category} className={styles.group} id={`catalogue-categorie-${index}`} aria-labelledby={`catalogue-titre-${index}`}>
                  <h3 id={`catalogue-titre-${index}`}>{category} <span>{items.length} produit{items.length === 1 ? "" : "s"}</span></h3>
                  {viewMode === "list" && <div className={styles.columnHead} aria-hidden="true"><span>Produit</span><span>Prix / unité</span><span>Quantité</span></div>}
                  <div className={`${styles.rows}${viewMode === "grid" ? ` ${styles.grid}` : ""}`}>
                    {items.map((product) => (
                      <article className={styles.row} key={product.id}>
                        <div className={styles.productName}>
                          <h4>{product.name}</h4>
                          <span className={styles.stock}>{stockLabel(product)}</span>
                        </div>
                        <p className={styles.price}>{currency.format(product.price)} <span>/ {unitLabel(product.unit)}</span></p>
                        <div className={styles.quantity}>
                          <input
                            type="number"
                            inputMode={product.unit === "kg" ? "decimal" : "numeric"}
                            min="0"
                            max={hasStockLimit(product) ? product.stock : undefined}
                            step={product.unit === "kg" ? "0.5" : "1"}
                            value={quantities[product.id] || ""}
                            onChange={(event) => setQuantities((current) => ({ ...current, [product.id]: event.target.value }))}
                            aria-label={`Quantite ${product.name}`}
                          />
                          <span aria-hidden="true">{unitLabel(product.unit)}</span>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              ))}
            </div>

            <aside className={styles.order} aria-label="Récapitulatif et validation">
              <details className={styles.recap} ref={recapRef} open>
                <summary><span>Récapitulatif</span><small>{selectionCount} sélection{selectionCount === 1 ? "" : "s"}</small></summary>
                <div className={styles.recapBody}>
                  {editingOrder && <div className={styles.editGuidance}>
                    <strong>Modification en cours</strong>
                    <p>Ajustez les quantités directement dans le catalogue, puis cliquez sur “Enregistrer les modifications”.</p>
                    <button className="ghost" type="button" onClick={clearDraft}>Annuler</button>
                  </div>}
                  {selectionCount ? <ul className={styles.recapList}>
                    {selectedItems.map((item) => <li key={item.id}>
                      <strong>{item.name}</strong>
                      <span>{formatNumber(item.quantity)} {unitLabel(item.unit)}</span>
                      <b>{currency.format(item.quantity * item.price)}</b>
                    </li>)}
                    {selectedBaskets.map((basket) => <li key={`panier-${basket.id}`}>
                      <strong>{basket.name}</strong>
                      <span>{formatNumber(basket.quantity)} panier{basket.quantity === 1 ? "" : "s"}</span>
                      <b>{currency.format(basket.quantity * basket.unitTotal)}</b>
                    </li>)}
                  </ul> : <p className={styles.emptyRecap}>Aucun produit sélectionné.</p>}
                  <details className={styles.comment} open={commentOpen} onToggle={(event) => setCommentOpen(event.currentTarget.open)}>
                    <summary>Commentaire pour votre commande <small>(facultatif)</small></summary>
                    <label>
                      <span className={styles.srOnly}>Commentaire pour votre commande</span>
                      <textarea
                        value={comment}
                        maxLength={MAX_ORDER_COMMENT_LENGTH}
                        rows="3"
                        onChange={(event) => setComment(event.target.value)}
                        placeholder="Exemple : merci de préparer les produits dans deux cagettes séparées."
                      />
                    </label>
                    <small>{comment.length}/{MAX_ORDER_COMMENT_LENGTH} caractères</small>
                  </details>
                </div>
              </details>
              <div className={styles.orderFooter}>
                <div className={styles.total}>
                  <strong>Total estimé</strong>
                  <span>{currency.format(total)}</span>
                </div>
                <button className={`primary ${styles.validateButton}`} disabled={loading || total <= 0} onClick={submitOrder}>
                  {loading ? "Envoi..." : editingOrder ? "Enregistrer les modifications" : "Valider la commande"}
                </button>
              </div>
              {message && <p className={`notice ${styles.notice}`} role="status">{message}</p>}
            </aside>
          </div>

          <details className={styles.savedOrders} open={orders.length > 0}>
            <summary><h2>Vos commandes en cours</h2><span>{orders.length}</span></summary>
            {orders.length ? <div className="orders-list">
              {orders.map((order) => <article className="order-card" key={order.id}>
                <div>
                  <strong>Commande du {new Date(order.createdAt).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}</strong>
                  <span>Livraison {formatDate(order.deliveryDate)}</span>
                </div>
                <ul>{order.items.map((item) => <li key={item.id}>{formatNumber(item.quantity)} {unitLabel(item.unit)} - {item.productName}</li>)}</ul>
                {order.comment && <p className="order-comment"><strong>Commentaire :</strong> {order.comment}</p>}
                <div className="order-actions">
                  <strong>{currency.format(order.total)}</strong>
                  <button className="ghost" type="button" onClick={() => editOrder(order)}>Modifier</button>
                  <button className="danger" type="button" onClick={() => deleteOrder(order)}>Supprimer</button>
                </div>
              </article>)}
            </div> : <p>Aucune commande enregistrée pour le moment.</p>}
          </details>
          <button className={`ghost ${styles.refresh}`} type="button" disabled={loading} onClick={refreshPage}>Actualiser toute la page</button>
        </>
      )}
    </main>
  );
}

export async function getServerSideProps() {
  const { getNextDelivery } = require("@/lib/schedule");

  return {
    props: {
      initialSession: {
        delivery: getNextDelivery()
      }
    }
  };
}

function formatDate(value) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "full" }).format(new Date(`${value}T12:00:00`));
}

function formatNumber(value) {
  return new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(value);
}

function unitLabel(unit) {
  return ({ kg: "kg", piece: "pièce", unite: "unité", carton: "carton" })[unit] || unit;
}

function hasStockLimit(product) {
  return Number(product.stock) > 0;
}

function stockLabel(product) {
  if (!hasStockLimit(product)) return "Disponibilité : à volonté";
  return `Disponibilité : ${formatNumber(product.stock)} ${unitLabel(product.unit)}`;
}
