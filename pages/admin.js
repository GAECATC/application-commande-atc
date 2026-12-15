import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
const { PRODUCT_CATEGORIES } = require("@/lib/product-categories");
import Link from "next/link";
import OrderReplyHistory from "../components/OrderReplyHistory";
import AdminOrderEntry from "../components/AdminOrderEntry";
import BasketComposer from "../components/BasketComposer";
const { normalizeBasketSearch } = require("../lib/basket-search");
const { isBasketPartner, isBasketForPartner } = require("../lib/basket-clients");
import PartnerEmailsEditor from "../components/PartnerEmailsEditor";
const { parseEmailList } = require("@/lib/partner-emails");
import Image from "next/image";
const { buildCrateSummary, countSaladCratesByType, formatCrateCount } = require("@/lib/crate-summary");
const { canSaveCatalog, isCompleteAdminSnapshot } = require("@/lib/admin-catalog-safety");
const { addSitePreparationTotals, buildOrderMatrix, buildMatrixOrderItems, matrixQuantityIsEditable } = require("@/lib/preparation-products");

const currency = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
async function readCatalogResponse(response) {
  try {
    return await response.json();
  } catch {
    throw new Error(`Réponse illisible du serveur (HTTP ${response.status}). La modification n'est pas confirmée.`);
  }
}

function catalogFailureMessage(error) {
  return error instanceof TypeError ? "Connexion au serveur impossible. Vérifiez le réseau et réactualisez la page avant de réessayer." : (error.message || "Cause inconnue. Actualisez la page avant de réessayer.");
}
const emptyPartner = { id: "", name: "", code: "", email: "", active: true, priceListId: "" };
const emptyProduct = { name: "", category: PRODUCT_CATEGORIES[0], unit: "kg", price: 0, stock: 0, active: true, sortOrder: 100 };
const emptyClientGroup = { id: "", name: "", memberIds: [] };

function clientColumnStyle(clientId) {
  let hash = 0;
  for (const character of String(clientId || "")) hash = ((hash * 31) + character.codePointAt(0)) >>> 0;
  const hue = (hash * 137.508) % 360;
  return {
    "--client-column-bg": `hsl(${hue.toFixed(0)} 52% 95%)`,
    "--client-column-head": `hsl(${hue.toFixed(0)} 50% 87%)`,
    "--client-column-border": `hsl(${hue.toFixed(0)} 34% 76%)`
  };
}

const preparationStateKey = (deliveryDate, itemKey) => JSON.stringify([deliveryDate, itemKey]);
const matrixCheckKey = (row, clientId) => `client:${row.checkIds[clientId] || row.id}:${clientId}`;
const matrixValueKey = (rowId, clientId) => JSON.stringify([rowId, clientId]);

export default function Admin() {
  const [password, setPassword] = useState("");
  const [authenticated, setAuthenticated] = useState(false);
  const [restoringSession, setRestoringSession] = useState(true);
  const [products, setProducts] = useState([]);
  const [partners, setPartners] = useState([]);
  const [baskets, setBaskets] = useState([]);
  const [openBasketId, setOpenBasketId] = useState(null);
  const [composerBasket, setComposerBasket] = useState(null);
  const [composerVersion, setComposerVersion] = useState(0);
  const [composerDirty, setComposerDirty] = useState(false);
  const [basketLibrarySearch, setBasketLibrarySearch] = useState("");
  const [basketLibraryClient, setBasketLibraryClient] = useState("");
  const [summary, setSummary] = useState(null);
  const [siteOrders, setSiteOrders] = useState({ status: "loading", groups: [], reviews: [] });
  const [preparationChecks, setPreparationChecks] = useState({});
  const [preparationError, setPreparationError] = useState("");
  const [fullscreenMatrixDate, setFullscreenMatrixDate] = useState("");
  const [matrixEditingDate, setMatrixEditingDate] = useState("");
  const [matrixDraft, setMatrixDraft] = useState({});
  const [matrixSaving, setMatrixSaving] = useState(false);
  const [matrixEmailDate, setMatrixEmailDate] = useState("");
  const [matrixEmailTargetIds, setMatrixEmailTargetIds] = useState([]);
  const [matrixPreviousOrders, setMatrixPreviousOrders] = useState({});
  const [sendingMatrixEmails, setSendingMatrixEmails] = useState(false);
  const [validatingDeliveryDate, setValidatingDeliveryDate] = useState("");
  const [retryValidationEmails, setRetryValidationEmails] = useState([]);
  const [retryingValidationEmails, setRetryingValidationEmails] = useState(false);
  const [priceLists, setPriceLists] = useState([]);
  const [selectedPriceListId, setSelectedPriceListId] = useState("");
  const [draft, setDraft] = useState(emptyProduct);
  const [editingOrderId, setEditingOrderId] = useState(null);
  const [replyOrderId, setReplyOrderId] = useState(null);
  const [orderReplyDrafts, setOrderReplyDrafts] = useState({});
  const [sendingReplyId, setSendingReplyId] = useState(null);
  const [orderReplyNotice, setOrderReplyNotice] = useState(null);
  const [savingOrderId, setSavingOrderId] = useState(null);
  const [orderEditMessage, setOrderEditMessage] = useState("");
  const [orderSaveNotice, setOrderSaveNotice] = useState("");
  const [orderDraft, setOrderDraft] = useState({});
  const [orderEditProducts, setOrderEditProducts] = useState([]);
  const [orderProductToAdd, setOrderProductToAdd] = useState("");
  const [orderProductSearch, setOrderProductSearch] = useState("");
  const [dirtyProductIds, setDirtyProductIds] = useState([]);
  const [dirtyPartnerIds, setDirtyPartnerIds] = useState([]);
  const [savingCatalog, setSavingCatalog] = useState(false);
  const [adminLoading, setAdminLoading] = useState(false);
  const [catalogPendingCount, setCatalogPendingCount] = useState(0);
  const [catalogError, setCatalogError] = useState("");
  const [savingPartners, setSavingPartners] = useState(false);
  const [message, setMessage] = useState("");
  const [emailNotice, setEmailNotice] = useState(null);
  const [clientsOpen, setClientsOpen] = useState(false);
  const [newPartner, setNewPartner] = useState(emptyPartner);
  const [availabilityPartnerId, setAvailabilityPartnerId] = useState("");
  const [availabilityDeliveryDate, setAvailabilityDeliveryDate] = useState("");
  const [availabilityProducts, setAvailabilityProducts] = useState([]);
  const [availabilityCategory, setAvailabilityCategory] = useState("__all__");
  const [allocationDraft, setAllocationDraft] = useState({});
  const [allocationVisibilityDraft, setAllocationVisibilityDraft] = useState({});
  const [savedAllocationProductIds, setSavedAllocationProductIds] = useState([]);
  const [orderedByProduct, setOrderedByProduct] = useState({});
  const [availabilitySelectionMode, setAvailabilitySelectionMode] = useState("single");
  const [availabilityMessage, setAvailabilityMessage] = useState("");
  const [availabilityDirty, setAvailabilityDirty] = useState(false);
  const [availabilityReadyToSend, setAvailabilityReadyToSend] = useState(false);
  const [availabilitySaveNotice, setAvailabilitySaveNotice] = useState("");
  const [sendingAvailability, setSendingAvailability] = useState(false);
  const [availabilityTargets, setAvailabilityTargets] = useState([]);
  const [availabilityTargetIds, setAvailabilityTargetIds] = useState([]);
  const [availabilityEmailRecipients, setAvailabilityEmailRecipients] = useState({});
  const [temporaryAvailabilityIds, setTemporaryAvailabilityIds] = useState([]);
  const [clientGroups, setClientGroups] = useState([]);
  const [clientGroupDraft, setClientGroupDraft] = useState(emptyClientGroup);
  const [clientGroupsOpen, setClientGroupsOpen] = useState(false);
  const [savingClientGroup, setSavingClientGroup] = useState(false);
  const [savingAvailability, setSavingAvailability] = useState(false);
  const [customCategories, setCustomCategories] = useState([]);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newPriceListName, setNewPriceListName] = useState("");
  const [savingPriceList, setSavingPriceList] = useState(false);
  const [categoryActionsOpen, setCategoryActionsOpen] = useState(false);
  const [priceListActionsOpen, setPriceListActionsOpen] = useState(false);
  const [catalogCategory, setCatalogCategory] = useState("");
  const [catalogSearch, setCatalogSearch] = useState("");
  const [mobileCatalogOpen, setMobileCatalogOpen] = useState({});
  const [adminView, setAdminView] = useState("orders");
  const availabilityLoadRequest = useRef(0);
  const adminLoadRequest = useRef(0);
  const pendingPreparationChecks = useRef(new Set());
  const closingMatrixFullscreen = useRef(false);

  const headers = useMemo(() => ({ "Content-Type": "application/json", "x-admin-password": password }), [password]);
  const categoryOptions = useMemo(() => {
    const existingCategories = products.map((product) => product.category).filter(Boolean);
    const categories = Array.from(new Set([...PRODUCT_CATEGORIES, ...existingCategories, ...customCategories]));
    return categories.sort((categoryA, categoryB) => {
      const indexA = PRODUCT_CATEGORIES.indexOf(categoryA);
      const indexB = PRODUCT_CATEGORIES.indexOf(categoryB);
      if (indexA === -1 && indexB === -1) return categoryA.localeCompare(categoryB, "fr");
      if (indexA === -1) return 1;
      if (indexB === -1) return -1;
      return indexA - indexB;
    });
  }, [products, customCategories]);
  const catalogGroups = useMemo(() => {
    const groups = products.reduce((result, product) => {
      const category = product.category || "Autres";
      (result[category] ||= []).push(product);
      return result;
    }, {});
    for (const categoryProducts of Object.values(groups)) {
      categoryProducts.sort((productA, productB) =>
        productA.name.localeCompare(productB.name, "fr", { sensitivity: "base", numeric: true })
      );
    }
    return Object.entries(groups).sort(([categoryA], [categoryB]) => {
      const indexA = PRODUCT_CATEGORIES.indexOf(categoryA);
      const indexB = PRODUCT_CATEGORIES.indexOf(categoryB);
      if (indexA === -1 && indexB === -1) return categoryA.localeCompare(categoryB, "fr");
      if (indexA === -1) return 1;
      if (indexB === -1) return -1;
      return indexA - indexB;
    });
  }, [products]);
  const filteredCatalogGroups = useMemo(() => {
    const search = catalogSearch.trim().toLocaleLowerCase("fr");
    if (!search) return catalogGroups;
    return catalogGroups
      .map(([category, categoryProducts]) => [category, categoryProducts.filter((product) => product.name.toLocaleLowerCase("fr").includes(search))])
      .filter(([, categoryProducts]) => categoryProducts.length);
  }, [catalogGroups, catalogSearch]);
  const availabilityCategories = useMemo(() => {
    const counts = availabilityProducts.reduce((result, product) => {
      const category = product.category || "Autres";
      result[category] = (result[category] || 0) + 1;
      return result;
    }, {});
    return Object.entries(counts).sort(([categoryA], [categoryB]) => {
      const indexA = PRODUCT_CATEGORIES.indexOf(categoryA);
      const indexB = PRODUCT_CATEGORIES.indexOf(categoryB);
      if (indexA === -1 && indexB === -1) return categoryA.localeCompare(categoryB, "fr");
      if (indexA === -1) return 1;
      if (indexB === -1) return -1;
      return indexA - indexB;
    });
  }, [availabilityProducts]);
  const selectedAvailabilityCategory = availabilityCategory === "__all__" || availabilityCategories.some(([category]) => category === availabilityCategory)
    ? availabilityCategory
    : "__all__";
  const effectiveCatalogCategory = catalogCategory === "__all__" || catalogGroups.some(([category]) => category === catalogCategory)
    ? catalogCategory
    : (catalogGroups[0]?.[0] || "");
  const visibleBaskets = useMemo(() => baskets.filter((basket) =>
    (!basketLibraryClient || isBasketForPartner(basket, basketLibraryClient, partners)) && normalizeBasketSearch(basket.name).includes(normalizeBasketSearch(basketLibrarySearch))
  ), [baskets, basketLibraryClient, basketLibrarySearch, partners]);

  useEffect(() => {
    if (!authenticated) return undefined;
    const controller = new AbortController();
    let timer;

    async function refreshSiteOrders() {
      try {
        const response = await fetch("/api/site-orders", { headers, cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Commandes du site indisponibles");
        const snapshot = await response.json();
        if (!controller.signal.aborted) {
          setSiteOrders(snapshot);
          setPreparationChecks((current) => {
            const next = { ...current };
            for (const group of snapshot.groups) {
              const checked = new Set(group.checkedKeys || []);
              for (const key of Object.keys(next)) {
                const [date, itemKey] = JSON.parse(key);
                if (date === group.preparationDate && itemKey.startsWith("site:") && !pendingPreparationChecks.current.has(key)) {
                  next[key] = checked.has(itemKey);
                }
              }
              for (const itemKey of checked) {
                const key = preparationStateKey(group.preparationDate, itemKey);
                if (!pendingPreparationChecks.current.has(key)) next[key] = true;
              }
            }
            return next;
          });
        }
      } catch {
        if (!controller.signal.aborted) setSiteOrders((current) => ({ ...current, status: "unavailable" }));
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(refreshSiteOrders, 60000);
      }
    }

    refreshSiteOrders();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [authenticated, headers]);

  useEffect(() => {
    function restoreMatrixView(event) {
      closingMatrixFullscreen.current = false;
      setFullscreenMatrixDate(event.state?.atcMatrixDate || "");
    }

    window.addEventListener("popstate", restoreMatrixView);
    return () => window.removeEventListener("popstate", restoreMatrixView);
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem("atc-admin-password");
    if (!saved) {
      queueMicrotask(() => setRestoringSession(false));
      return;
    }
    let cancelled = false;
    async function restoreSession() {
      try {
        const response = await fetch("/api/session", { headers: { "x-admin-password": saved } });
        if (cancelled) return;
        if (!response.ok) {
          localStorage.removeItem("atc-admin-password");
          setRestoringSession(false);
          return;
        }
        setPassword(saved);
        setAuthenticated(true);
        await loadAdminData(saved);
      } catch {
        if (!cancelled) setMessage("La connexion administrateur n’a pas pu être vérifiée.");
      } finally {
        if (!cancelled) setRestoringSession(false);
      }
    }
    restoreSession();
    return () => { cancelled = true; };
    // La restauration doit s'exécuter une seule fois au chargement de la page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!orderSaveNotice) return undefined;
    const timeoutId = window.setTimeout(() => setOrderSaveNotice(""), 3500);
    return () => window.clearTimeout(timeoutId);
  }, [orderSaveNotice]);

  useEffect(() => {
    if (!availabilitySaveNotice) return undefined;
    const timeoutId = window.setTimeout(() => setAvailabilitySaveNotice(""), 4000);
    return () => window.clearTimeout(timeoutId);
  }, [availabilitySaveNotice]);

  useEffect(() => {
    function warnBeforeLeaving(event) {
      if (!availabilityDirty && !dirtyProductIds.length && !dirtyPartnerIds.length && !savingCatalog && !catalogPendingCount) return;
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [availabilityDirty, dirtyProductIds.length, dirtyPartnerIds.length, savingCatalog, catalogPendingCount]);

  async function login(event) {
    event.preventDefault();
    const response = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "admin", password })
    });
    const data = await response.json();
    if (!response.ok) return setMessage(data.error || "Connexion refusee.");
    localStorage.setItem("atc-admin-password", password);
    setAuthenticated(true);
    await loadAdminData(password);
  }

  function logout() {
    localStorage.removeItem("atc-admin-password");
    setPassword("");
    setAuthenticated(false);
    window.location.replace("/admin");
  }

  function confirmDiscardAdminDrafts() {
    if (!dirtyProductIds.length && !dirtyPartnerIds.length && !availabilityDirty) return true;
    return window.confirm("Des modifications ne sont pas enregistrées (catalogue, clients ou disponibilités). Les abandonner et recharger les données ?");
  }

  async function loadAdminData(pass = password, forcedPriceListId = selectedPriceListId) {
    const requestId = ++adminLoadRequest.current;
    setAdminLoading(true);
    const adminHeaders = { "x-admin-password": pass };
    try {
      const sessionRes = await fetch("/api/session", { headers: adminHeaders, cache: "no-store" });
      const sessionData = await readCatalogResponse(sessionRes);
      if (!sessionRes.ok || !Array.isArray(sessionData.priceLists)) throw new Error(sessionData.error || "Liste des grilles indisponible.");
      const nextPriceLists = sessionData.priceLists;
      const nextPriceListId = forcedPriceListId || nextPriceLists[0]?.id || "";
      const [productRes, summaryRes, partnerRes] = await Promise.all([
        fetch(`/api/products?includeHidden=true&priceListId=${encodeURIComponent(nextPriceListId)}`, { headers: adminHeaders, cache: "no-store" }),
        fetch("/api/summary", { headers: adminHeaders, cache: "no-store" }),
        fetch("/api/partners", { headers: adminHeaders, cache: "no-store" })
      ]);
      const [productData, summaryData, partnerData] = await Promise.all([
        readCatalogResponse(productRes), readCatalogResponse(summaryRes), readCatalogResponse(partnerRes)
      ]);
      if (!productRes.ok) throw new Error(productData.error || "Catalogue indisponible.");
      if (!summaryRes.ok) throw new Error(summaryData.error || "Récapitulatif indisponible.");
      if (!partnerRes.ok) throw new Error(partnerData.error || "Liste des clients indisponible.");
      if (!isCompleteAdminSnapshot({ priceLists: nextPriceLists, products: productData.products, groups: summaryData.groups, partners: partnerData.partners })) {
        throw new Error("Réponse incomplète du serveur : le dernier affichage est conservé.");
      }
      if (requestId !== adminLoadRequest.current) return false;
      setPriceLists(nextPriceLists);
      setSelectedPriceListId(nextPriceListId);
      setProducts(productData.products);
      setPartners(partnerData.partners.map((partner) => ({ ...partner, originalId: partner.id })));
      setDirtyProductIds([]);
      setDirtyPartnerIds([]);
      setSummary(summaryData);
      setPreparationChecks((current) => ({ ...Object.fromEntries(Object.entries(current).filter(([key]) => JSON.parse(key)[1].startsWith("site:"))), ...Object.fromEntries(summaryData.groups.flatMap((group) =>
        (group.checkedKeys || []).map((itemKey) => [preparationStateKey(group.preparationDate, itemKey), true])
      )) }));
      try {
        const [basketRes, groupRes] = await Promise.all([
          fetch("/api/baskets", { headers: adminHeaders, cache: "no-store" }),
          fetch("/api/client-groups", { headers: adminHeaders, cache: "no-store" })
        ]);
        const [basketData, groupData] = await Promise.all([readCatalogResponse(basketRes), readCatalogResponse(groupRes)]);
        if (requestId !== adminLoadRequest.current) return true;
        if (basketRes.ok && Array.isArray(basketData.baskets)) setBaskets(basketData.baskets);
        else setMessage(basketData.error || "Paniers momentanément indisponibles ; leur dernier affichage est conservé.");
        if (groupRes.ok && Array.isArray(groupData.groups)) setClientGroups(groupData.groups);
        else setMessage(groupData.error || "Groupes momentanément indisponibles ; leur dernier affichage est conservé.");
      } catch {
        if (requestId === adminLoadRequest.current) setMessage("Paniers ou groupes momentanément indisponibles ; leur dernier affichage est conservé.");
      }
      return true;
    } catch (error) {
      if (requestId === adminLoadRequest.current) setCatalogError(`Actualisation interrompue. Les données déjà affichées ont été conservées. ${catalogFailureMessage(error)}`);
      return false;
    } finally {
      if (requestId === adminLoadRequest.current) setAdminLoading(false);
    }
  }

  function editClientGroup(group) {
    setClientGroupDraft({ id: group.id, name: group.name, memberIds: [...group.memberIds] });
    setClientGroupsOpen(true);
  }

  async function saveClientGroup() {
    const name = clientGroupDraft.name.trim();
    if (!name) return setMessage("Donnez un nom au groupe.");
    if (!clientGroupDraft.memberIds.length) return setMessage("Sélectionnez au moins un client.");
    setSavingClientGroup(true);
    const response = await fetch("/api/client-groups", {
      method: "POST",
      headers,
      body: JSON.stringify({ ...clientGroupDraft, name })
    });
    const data = await response.json();
    setSavingClientGroup(false);
    if (!response.ok) return setMessage(data.error || "Enregistrement du groupe refusé.");
    const groupRes = await fetch("/api/client-groups", { headers });
    const groupData = await groupRes.json();
    if (groupRes.ok) setClientGroups(groupData.groups || []);
    setClientGroupDraft(emptyClientGroup);
    setClientGroupsOpen(false);
    setMessage(clientGroupDraft.id ? "Groupe modifié." : "Groupe créé.");
  }

  async function removeClientGroup(group) {
    if (!window.confirm(`Supprimer le groupe « ${group.name} » ? Les clients et leurs disponibilités seront conservés.`)) return;
    const response = await fetch("/api/client-groups", { method: "DELETE", headers, body: JSON.stringify({ id: group.id }) });
    const data = await response.json();
    if (!response.ok) return setMessage(data.error || "Suppression du groupe refusée.");
    setClientGroups((current) => current.filter((item) => item.id !== group.id));
    if (availabilityPartnerId === `group:${group.id}`) await loadAvailability("");
    if (clientGroupDraft.id === group.id) setClientGroupDraft(emptyClientGroup);
    setMessage("Groupe supprimé. Les clients et leurs disponibilités n’ont pas été modifiés.");
  }

  function editBasket(basket = null, duplicate = false) {
    if (composerDirty && !window.confirm("Abandonner la composition en cours ?")) return;
    setComposerDirty(false);
    setComposerBasket(basket ? { ...basket, ...(duplicate ? { id: "", name: `${basket.name} (copie)`, active: false, revision: 0 } : {}) } : null);
    setComposerVersion((current) => current + 1);
    requestAnimationFrame(() => document.getElementById("basket-composer")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  async function proposeBasket(basket) {
    const response = await fetch("/api/baskets", { method: "POST", headers, body: JSON.stringify({ ...basket, action: "save-composition", active: true }) });
    const data = await response.json();
    if (!response.ok) return setMessage(data.error || "Proposition du panier refusée.");
    setMessage("Panier proposé à la commande.");
    await loadAdminData();
  }

  async function removeBasket(basket) {
    if (!window.confirm(`Supprimer le panier « ${basket.name} » ?`)) return;
    const response = await fetch("/api/baskets", { method: "DELETE", headers, body: JSON.stringify({ id: basket.id }) });
    const data = await response.json();
    if (!response.ok) return setMessage(data.error || "Suppression du panier refusée.");
    if (composerBasket?.id === basket.id) { setComposerBasket(null); setComposerVersion((value) => value + 1); setComposerDirty(false); }
    setMessage("Panier supprimé.");
    await loadAdminData();
  }

  async function loadAvailability(partnerId, pass = password, selectedTargetIds = null, temporaryTargetIds = null) {
    const requestId = ++availabilityLoadRequest.current;
    if (partnerId !== availabilityPartnerId) setAvailabilityEmailRecipients({});
    setAvailabilityPartnerId(partnerId);
    setAvailabilityDeliveryDate("");
    setAllocationDraft({});
    setAllocationVisibilityDraft({});
    setSavedAllocationProductIds([]);
    setOrderedByProduct({});
    setAvailabilityDirty(false);
    setAvailabilityReadyToSend(false);
    setAvailabilityMessage("");
    setAvailabilityTargets([]);
    setAvailabilityTargetIds([]);
    if (!partnerId) return setAvailabilityProducts([]);

    const selectedGroup = partnerId.startsWith("group:")
      ? clientGroups.find((group) => group.id === partnerId.slice(6))
      : null;
    const temporaryIds = partnerId === "temporary"
      ? (Array.isArray(temporaryTargetIds) ? temporaryTargetIds : temporaryAvailabilityIds)
      : [];
    const targetPartners = partnerId === "temporary"
      ? temporaryIds.map((id) => partners.find((partner) => partner.id === id && partner.active)).filter(Boolean)
      : selectedGroup
        ? selectedGroup.memberIds.map((id) => partners.find((partner) => partner.id === id && partner.active)).filter(Boolean)
        : partners.filter((item) => item.id === partnerId);
    const partner = targetPartners[0];
    if (!partner) {
      if (partnerId === "temporary") return setAvailabilityProducts([]);
      return setMessage(selectedGroup ? "Aucun client actif n’a été trouvé dans ce groupe." : "Client introuvable.");
    }
    const adminHeaders = { "x-admin-password": pass };
    const [productRes, availabilityResults] = await Promise.all([
      fetch(`/api/products?priceListId=${encodeURIComponent(partner.priceListId)}`, { headers: adminHeaders }),
      Promise.all(targetPartners.map(async (target) => {
        const response = await fetch(`/api/availability?partnerId=${encodeURIComponent(target.id)}`, { headers: adminHeaders });
        return { target, response, data: await response.json() };
      }))
    ]);
    const productData = await productRes.json();
    const sourceResult = availabilityResults[0];
    const availabilityData = sourceResult?.data || {};
    if (requestId !== availabilityLoadRequest.current) return;
    if (!productRes.ok || availabilityResults.some((result) => !result.response.ok)) {
      setMessage(productData.error || availabilityData.error || "Disponibilités impossibles à charger.");
      return;
    }
    setAvailabilityTargets(availabilityResults.map(({ target, data }) => ({
      id: target.id,
      name: target.name,
      email: target.email,
      deliveryDate: data.deliveryDate
    })));
    const availableTargetIds = targetPartners.map((target) => target.id);
    setAvailabilityTargetIds(Array.isArray(selectedTargetIds)
      ? availableTargetIds.filter((id) => selectedTargetIds.includes(id))
      : availableTargetIds);
    setAvailabilityProducts(productData.products || []);
    setAvailabilityDeliveryDate(availabilityData.deliveryDate || "");
    const savedAllocations = availabilityData.allocations || [];
    setAllocationDraft(Object.fromEntries(savedAllocations.map((item) => [
      item.productId,
      item.quantity > 0 ? String(item.quantity) : ""
    ])));
    setAllocationVisibilityDraft(
      (availabilityData.configured || availabilityData.inherited)
        ? Object.fromEntries((productData.products || []).map((product) => {
          const allocation = savedAllocations.find((item) => item.productId === product.id);
          return [product.id, allocation ? allocation.visible !== false : product.listed !== false];
        }))
        : Object.fromEntries((productData.products || []).map((product) => [product.id, Boolean(product.active)]))
    );
    setSavedAllocationProductIds(savedAllocations.filter((item) => item.visible !== false).map((item) => item.productId));
    setOrderedByProduct(availabilityData.orderedByProduct || {});
    setAvailabilityMessage(availabilityData.message || "");
  }

  async function saveAvailability() {
    if (!availabilityPartnerId || !availabilityDeliveryDate || !availabilityTargetIds.length) return;
    const allocations = availabilityProducts.map((product) => ({
      productId: product.id,
      quantity: Number(allocationDraft[product.id] || 0),
      visible: Boolean(allocationVisibilityDraft[product.id])
    }));

    setSavingAvailability(true);
    const results = await Promise.all(availabilityTargets.filter((target) => availabilityTargetIds.includes(target.id)).map(async (target) => {
      const response = await fetch("/api/availability", {
        method: "POST",
        headers,
        body: JSON.stringify({
          partnerId: target.id,
          deliveryDate: target.deliveryDate,
          allocations,
          message: availabilityMessage,
          sendEmail: false,
          scope: "habitual"
        })
      });
      return { response, data: await response.json() };
    }));
    setSavingAvailability(false);
    const failed = results.find((result) => !result.response.ok);
    if (failed) return setMessage(failed.data.error || "Enregistrement des disponibilités refusé.");
    const isTemporaryGroup = availabilityPartnerId === "temporary";
    const savedScope = availabilityTargetIds.length === 1
      ? "Liste habituelle enregistrée."
      : `Listes habituelles enregistrées pour ${availabilityTargetIds.length} clients.`;
    setAvailabilitySaveNotice("Les modifications ont bien été enregistrées.");
    setMessage(`${savedScope} Aucun mail n’a été envoyé.`);
    setAvailabilityDirty(false);
    await loadAvailability(availabilityPartnerId, password, availabilityTargetIds, isTemporaryGroup ? temporaryAvailabilityIds : null);
    setAvailabilityReadyToSend(true);
  }

  async function sendAvailabilityToClients() {
    if (!availabilityReadyToSend || availabilityDirty || !availabilityTargetIds.length) return;
    const targets = availabilityTargets.filter((target) => availabilityTargetIds.includes(target.id));
    if (targets.some((target) => dirtyPartnerIds.includes(target.id))) {
      return setMessage("Enregistrez d’abord les clients, puis rechargez leurs disponibilités pour utiliser les adresses enregistrées.");
    }
    const withoutRecipients = targets.filter((target) => !(availabilityEmailRecipients[target.id] ?? parseEmailList(target.email)).length);
    if (withoutRecipients.length) return setMessage(`Choisissez au moins une adresse e-mail pour : ${withoutRecipients.map((target) => target.name).join(", ")}. Aucun mail envoyé.`);
    setSendingAvailability(true);
    try {
      const results = await Promise.all(targets.map(async (target) => {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), 25000);
        try {
          const response = await fetch("/api/availability", {
            method: "POST",
            headers,
            signal: controller.signal,
            body: JSON.stringify({ action: "send-email", partnerId: target.id, deliveryDate: target.deliveryDate, recipients: availabilityEmailRecipients[target.id] ?? parseEmailList(target.email) })
          });
          const responseText = await response.text();
          let data = {};
          try { data = responseText ? JSON.parse(responseText) : {}; } catch { data = { error: "Réponse du serveur illisible" }; }
          return { target, response, data };
        } finally {
          window.clearTimeout(timeoutId);
        }
      }));
      const failed = results.filter((result) => !result.response.ok);
      if (failed.length) {
        setMessage(`Mail non envoyé à ${failed.map((result) => result.target.name).join(", ")} : ${failed[0].data.error || "erreur inconnue"}.`);
        return;
      }
      setAvailabilitySaveNotice(`${results.length} mail${results.length > 1 ? "s" : ""} de disponibilité envoyé${results.length > 1 ? "s" : ""}.`);
      setMessage(`${results.length} mail${results.length > 1 ? "s" : ""} de disponibilité envoyé${results.length > 1 ? "s" : ""}.`);
      if (availabilityPartnerId === "temporary") {
        setTemporaryAvailabilityIds([]);
        await loadAvailability("");
      }
    } catch (error) {
      const timedOut = error?.name === "AbortError";
      setMessage(timedOut
        ? "L’envoi a dépassé 25 secondes. Le serveur de messagerie n’a pas répondu à temps. Vérifiez avant de réessayer afin d’éviter un éventuel doublon."
        : `Envoi impossible : ${error?.message || "connexion au serveur interrompue"}.`);
    } finally {
      setSendingAvailability(false);
    }
  }

  async function saveProduct(product) {
    const response = await fetch("/api/products", {
      method: "POST",
      headers,
      body: JSON.stringify({ ...product, priceListId: selectedPriceListId })
    });
    const data = await response.json();
    if (!response.ok) return setMessage(data.error || "Produit refuse.");
    setMessage("Catalogue mis a jour.");
    setDraft(emptyProduct);
    await loadAdminData();
  }

  function addCustomCategory(event) {
    event.preventDefault();
    const category = newCategoryName.trim().replace(/\s+/g, " ");
    if (!category) return setMessage("Saisissez un nom de catégorie.");
    const existingCategory = categoryOptions.find((item) => item.localeCompare(category, "fr", { sensitivity: "base" }) === 0);
    const selectedCategory = existingCategory || category;
    if (!existingCategory) setCustomCategories((current) => [...current, category]);
    setDraft((current) => ({ ...current, category: selectedCategory }));
    setNewCategoryName("");
    setMessage(existingCategory
      ? `La catégorie « ${existingCategory} » existe déjà et a été sélectionnée.`
      : `Catégorie « ${category} » ajoutée. Elle sera conservée avec le nouveau produit.`);
  }

  async function addPriceList(event) {
    event.preventDefault();
    const name = newPriceListName.trim().replace(/\s+/g, " ");
    if (!name) return setMessage("Saisissez un nom de grille tarifaire.");

    setSavingPriceList(true);
    const response = await fetch("/api/price-lists", {
      method: "POST",
      headers,
      body: JSON.stringify({ name })
    });
    const data = await response.json();
    setSavingPriceList(false);
    if (!response.ok) return setMessage(data.error || "Création de la grille refusée.");

    setNewPriceListName("");
    setMessage(`Grille « ${data.priceList.name} » créée. Saisissez maintenant ses prix.`);
    await loadAdminData(password, data.priceList.id);
  }

  async function renameSelectedPriceList() {
    const selected = priceLists.find((item) => item.id === selectedPriceListId);
    if (!selected) return;
    const name = window.prompt("Nouveau nom de la grille tarifaire :", selected.name)?.trim().replace(/\s+/g, " ");
    if (!name || name === selected.name) return setPriceListActionsOpen(false);
    const response = await fetch("/api/price-lists", {
      method: "PATCH",
      headers,
      body: JSON.stringify({ id: selected.id, name })
    });
    const data = await response.json();
    setPriceListActionsOpen(false);
    if (!response.ok) return setMessage(data.error || "Modification de la grille refusée.");
    setMessage(`Grille renommée « ${data.priceList.name} ».`);
    await loadAdminData(password, selected.id);
  }

  async function deleteSelectedPriceList() {
    const selected = priceLists.find((item) => item.id === selectedPriceListId);
    if (!selected || !window.confirm(`Supprimer définitivement la grille « ${selected.name} » et tous ses prix ?`)) return;
    const response = await fetch("/api/price-lists", {
      method: "DELETE",
      headers,
      body: JSON.stringify({ id: selected.id })
    });
    const data = await response.json();
    setPriceListActionsOpen(false);
    if (!response.ok) return setMessage(data.error || "Suppression de la grille refusée.");
    setMessage(`Grille « ${selected.name} » supprimée.`);
    await loadAdminData(password, "");
  }

  async function renameSelectedCategory() {
    const currentName = draft.category;
    if (PRODUCT_CATEGORIES.includes(currentName)) {
      return setMessage("Les catégories d’origine sont protégées. Créez une nouvelle catégorie si nécessaire.");
    }
    const nextName = window.prompt("Nouveau nom de la catégorie :", currentName)?.trim().replace(/\s+/g, " ");
    if (!nextName || nextName === currentName) return setCategoryActionsOpen(false);
    const isPersisted = products.some((product) => product.category === currentName);
    if (isPersisted) {
      const response = await fetch("/api/categories", {
        method: "PATCH",
        headers,
        body: JSON.stringify({ currentName, nextName })
      });
      const data = await response.json();
      if (!response.ok) return setMessage(data.error || "Modification de la catégorie refusée.");
    }
    setCustomCategories((current) => [...current.filter((item) => item !== currentName), nextName]);
    setDraft((current) => ({ ...current, category: nextName }));
    setCategoryActionsOpen(false);
    setMessage(`Catégorie renommée « ${nextName} ».`);
    if (isPersisted) await loadAdminData();
  }

  async function deleteSelectedCategory() {
    const name = draft.category;
    if (PRODUCT_CATEGORIES.includes(name)) {
      return setMessage("Les catégories d’origine sont protégées et ne peuvent pas être supprimées.");
    }
    const affectedProducts = products.filter((product) => product.category === name).length;
    const warning = affectedProducts
      ? `Supprimer la catégorie « ${name} » ? Ses ${affectedProducts} produit(s) seront reclassés dans « Autres ».`
      : `Supprimer la catégorie « ${name} » ?`;
    if (!window.confirm(warning)) return;
    if (affectedProducts) {
      const response = await fetch("/api/categories", {
        method: "DELETE",
        headers,
        body: JSON.stringify({ name })
      });
      const data = await response.json();
      if (!response.ok) return setMessage(data.error || "Suppression de la catégorie refusée.");
    }
    setCustomCategories((current) => current.filter((item) => item !== name));
    setDraft((current) => ({ ...current, category: PRODUCT_CATEGORIES[0] }));
    setCategoryActionsOpen(false);
    setMessage(`Catégorie « ${name} » supprimée.`);
    if (affectedProducts) await loadAdminData();
  }

  function updateProductDraft(productId, nextProduct) {
    setProducts((current) => current.map((product) => product.id === productId ? nextProduct : product));
    setDirtyProductIds((current) => current.includes(productId) ? current : [...current, productId]);
  }

  async function saveCatalogChanges() {
    const dirtyProducts = products.filter((product) => dirtyProductIds.includes(product.id));
    if (!canSaveCatalog({ dirtyCount: dirtyProducts.length, saving: savingCatalog, pendingCount: catalogPendingCount, loading: adminLoading })) return;

    setSavingCatalog(true);
    let savedCount = 0;
    try {
      for (const product of dirtyProducts) {
        const response = await fetch("/api/products", {
          method: "POST",
          headers,
          body: JSON.stringify({ ...product, priceListId: selectedPriceListId })
        });
        const data = await readCatalogResponse(response);
        if (!response.ok) throw new Error(`${data.error || "Enregistrement refusé"}${data.code ? ` (code : ${data.code})` : ""}`);
        savedCount += 1;
      }
      if (!await loadAdminData(password, selectedPriceListId)) return;
      setMessage("Catalogue mis à jour et vérifié.");
    } catch (error) {
      setCatalogError(`${savedCount ? `${savedCount} produit(s) déjà enregistrés. ` : ""}${catalogFailureMessage(error)} Les modifications restantes ne sont pas confirmées. Actualisez la page pour vérifier avant de réessayer.`);
    } finally {
      setSavingCatalog(false);
    }
  }

  async function toggleProductInPriceList(product, listed) {
    if (savingCatalog || adminLoading) return;
    setCatalogPendingCount((count) => count + 1);
    try {
      const response = await fetch("/api/products", {
        method: "PATCH",
        headers,
        body: JSON.stringify({ id: product.id, priceListId: selectedPriceListId, listed, price: product.price })
      });
      const data = await readCatalogResponse(response);
      if (!response.ok) throw new Error(`${data.error || "Modification refusée"}${data.code ? ` (code : ${data.code})` : ""}`);
      setProducts((current) => current.map((item) => item.id === product.id ? { ...item, listed } : item));
      setMessage(`« ${product.name} » ${listed ? "ajouté à" : "retiré de"} cette grille.`);
    } catch (error) {
      setCatalogError(`La référence « ${product.name} » n'a pas été modifiée dans la grille. ${catalogFailureMessage(error)}`);
    } finally {
      setCatalogPendingCount((count) => count - 1);
    }
  }

  async function deleteCatalogProduct(product) {
    if (!window.confirm(`Supprimer définitivement « ${product.name} » du catalogue et de toutes les grilles tarifaires ? Les commandes passées restent conservées. Cette action est irréversible.`)) return;
    if (dirtyProductIds.length && !window.confirm("Des modifications du catalogue ne sont pas enregistrées. Les perdre et poursuivre la suppression ?")) return;

    const response = await fetch("/api/products", {
      method: "DELETE",
      headers,
      body: JSON.stringify({ id: product.id })
    });
    const data = await response.json();
    if (!response.ok) return setMessage(data.error || "Suppression du produit refusée.");

    setDirtyProductIds((current) => current.filter((id) => id !== product.id));
    setMessage(`« ${product.name} » a été supprimé du catalogue.`);
    await loadAdminData(password, selectedPriceListId);
  }

  function updatePartnerDraft(partnerKey, nextPartner) {
    const previous = partners.find((partner) => (partner.originalId || partner.id) === partnerKey);
    if (previous?.email !== nextPartner.email) {
      setAvailabilityReadyToSend(false);
      setAvailabilityEmailRecipients({});
    }
    setPartners((current) => current.map((partner) => (partner.originalId || partner.id) === partnerKey ? nextPartner : partner));
    setDirtyPartnerIds((current) => current.includes(partnerKey) ? current : [...current, partnerKey]);
  }

  function addPartnerDraft() {
    const partner = {
      ...newPartner,
      originalId: "",
      id: newPartner.id.trim(),
      name: newPartner.name.trim(),
      code: newPartner.code.trim(),
      email: newPartner.email.trim(),
      priceListId: newPartner.priceListId || selectedPriceListId || priceLists[0]?.id || "",
      active: newPartner.active !== false
    };

    if (!partner.id || !partner.name || !partner.code || !partner.priceListId) {
      return setMessage("Nom, identifiant, code et tarif sont obligatoires.");
    }
    if (partners.some((item) => item.id === partner.id)) {
      return setMessage("Cet identifiant client existe deja.");
    }

    setPartners((current) => [...current, partner].sort((a, b) => a.name.localeCompare(b.name)));
    setDirtyPartnerIds((current) => [...current, partner.id]);
    setNewPartner({ ...emptyPartner, priceListId: selectedPriceListId || priceLists[0]?.id || "" });
    setMessage("Nouveau client ajoute. Cliquez sur Enregistrer les clients pour valider.");
  }

  async function savePartnerChanges() {
    const dirtyPartners = partners.filter((partner) => dirtyPartnerIds.includes(partner.originalId || partner.id));
    if (!dirtyPartners.length) return;

    setSavingPartners(true);
    for (const partner of dirtyPartners) {
      const response = await fetch("/api/partners", {
        method: "POST",
        headers,
        body: JSON.stringify(partner)
      });
      const data = await response.json();
      if (!response.ok) {
        setSavingPartners(false);
        return setMessage(data.error || "Client refuse.");
      }
    }

    setSavingPartners(false);
    setMessage("Clients mis a jour.");
    await loadAdminData();
  }

  async function deletePartnerAccount(partner) {
    const partnerId = partner.originalId || partner.id;
    if (!window.confirm(`Supprimer définitivement le client « ${partner.name} » ?`)) return;

    if (!partner.originalId) {
      setPartners((current) => current.filter((item) => item.id !== partner.id));
      setDirtyPartnerIds((current) => current.filter((id) => id !== partner.id));
      setMessage("Nouveau client retiré.");
      return;
    }

    const response = await fetch("/api/partners", {
      method: "DELETE",
      headers,
      body: JSON.stringify({ id: partnerId })
    });
    const data = await response.json();
    if (!response.ok) return setMessage(data.error || "Suppression du client refusée.");

    if (availabilityPartnerId === partnerId) {
      setAvailabilityPartnerId("");
      setAvailabilityProducts([]);
      setAllocationDraft({});
      setAllocationVisibilityDraft({});
      setSavedAllocationProductIds([]);
    }
    setMessage("Client supprimé.");
    await loadAdminData();
  }

  async function replyToOrderComment(order) {
    const message = (orderReplyDrafts[order.id] || "").trim();
    if (!message || sendingReplyId) return;
    setSendingReplyId(order.id);
    setOrderReplyNotice(null);
    try {
      const response = await fetch("/api/orders", {
        method: "POST", headers,
        body: JSON.stringify({ action: "reply-comment", orderId: order.id, partnerId: order.partnerId, message })
      });
      const data = await response.json();
      if (data.reply) {
        // Le brouillon n'est effacé que lorsque la trace est durable.
        setOrderReplyDrafts((current) => ({ ...current, [order.id]: "" }));
        const appendReply = (item) => item.id === order.id
          ? { ...item, replies: [...(item.replies || []).filter((reply) => reply.id !== data.reply.id), data.reply] } : item;
        setSummary((current) => current ? {
          ...current, orders: current.orders.map(appendReply),
          groups: current.groups?.map((group) => ({ ...group, orders: group.orders.map(appendReply) }))
        } : current);
      }
      if (!response.ok || !data.email?.sent) {
        setOrderReplyNotice({ orderId: order.id, text: data.error || "Le mail n’a pas pu être envoyé." });
        return;
      }
      setOrderReplyDrafts((current) => ({ ...current, [order.id]: "" }));
      setReplyOrderId(null);
      setOrderReplyNotice({ orderId: order.id, text: "Votre réponse est conservée et a été envoyée par mail." });
    } catch {
      setOrderReplyNotice({ orderId: order.id, text: "L’envoi n’a pas été confirmé. Vérifiez la messagerie avant de réessayer pour éviter un doublon." });
    } finally {
      setSendingReplyId(null);
    }
  }

  async function startEditOrder(order) {
    setEmailNotice(null);
    setOrderEditMessage("");
    setEditingOrderId(order.id);
    setOrderDraft(Object.fromEntries(order.items.map((item) => [item.productId, String(item.quantity)])));
    setOrderProductToAdd("");
    setOrderProductSearch("");
    setOrderEditProducts(order.items.map((item) => ({ id: item.productId, name: item.productName, unit: item.unit, price: item.unitPrice, category: item.category })));
    const response = await fetch(`/api/products?partnerId=${encodeURIComponent(order.partnerId)}`, { headers });
    const data = await response.json();
    if (!response.ok) return setMessage(data.error || "Le catalogue de ce client ne peut pas être chargé.");
    setOrderEditProducts(Array.from(new Map([
      ...order.items.map((item) => [item.productId, { id: item.productId, name: item.productName, unit: item.unit, price: item.unitPrice, category: item.category }]),
      ...(data.products || []).map((product) => [product.id, product])
    ]).values()));
  }

  async function saveOrder(order, sendEmail = false) {
    if (savingOrderId) return;
    setOrderEditMessage("");
    setSavingOrderId(order.id);
    const items = Object.entries(orderDraft).map(([productId, quantity]) => ({ productId, quantity: Number(quantity || 0) }));
    let response;
    let data;
    try {
      response = await fetch("/api/orders", {
        method: "PUT",
        headers,
        body: JSON.stringify({ orderId: order.id, partnerId: order.partnerId, items, sendEmail })
      });
      data = await response.json();
    } catch {
      setSavingOrderId(null);
      return setOrderEditMessage("La modification n’a pas pu être envoyée au serveur.");
    }
    setSavingOrderId(null);
    if (!response.ok) return setOrderEditMessage(data.error || "Modification refusée.");
    setEditingOrderId(null);
    setOrderDraft({});
    setOrderEditProducts([]);
    setOrderProductToAdd("");
    if (sendEmail && data.email?.sent) {
      setEmailNotice({ type: "success", text: `Commande modifiée et e-mail envoyé à ${order.partnerName}.` });
    } else if (sendEmail) {
      const reason = data.email?.reason;
      const detail = reason === "missing-recipient"
        ? "aucune adresse e-mail n’est renseignée pour ce client"
        : reason === "missing-smtp-config"
          ? "le service d’envoi d’e-mails n’est pas configuré"
          : "l’envoi de l’e-mail a échoué";
      setEmailNotice({ type: "warning", text: `Commande modifiée, mais ${detail}.` });
    } else setEmailNotice(null);
    setMessage("");
    await loadAdminData();
    setOrderSaveNotice(sendEmail && data.email?.sent
      ? "Votre modification a été enregistrée et le mail a été envoyé."
      : "Votre modification a été enregistrée sur l’application, sans envoi de mail.");
  }

  async function togglePreparationCheck(deliveryDate, itemKey, checked) {
    const stateKey = preparationStateKey(deliveryDate, itemKey);
    const pending = pendingPreparationChecks.current;
    if (pending.has(stateKey) || validatingDeliveryDate === deliveryDate) return;
    pending.add(stateKey);
    setPreparationChecks((current) => ({ ...current, [stateKey]: checked }));
    setPreparationError("");
    let failure = "La coche n’a pas pu être enregistrée.";
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const response = await fetch("/api/preparation-checklist", {
            method: "POST",
            headers,
            cache: "no-store",
            body: JSON.stringify({ deliveryDate, itemKey, checked })
          });
          const data = await response.json().catch(() => ({}));
          if (response.ok) {
            setPreparationChecks((current) => ({ ...current, [stateKey]: data.checked === true }));
            return;
          }
          failure = data.error || `Le serveur a refusé l’enregistrement (erreur ${response.status}).`;
          if (response.status === 401) break;
        } catch (error) {
          failure = navigator.onLine === false
            ? "La tablette n’est plus connectée à Internet."
            : `Le serveur n’a pas répondu${error?.message ? ` : ${error.message}` : "."}`;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 350));
      }
      setPreparationChecks((current) => ({ ...current, [stateKey]: !checked }));
      setPreparationError(`${failure} La case a été remise dans son état précédent afin de ne pas afficher une validation non enregistrée.`);
    } finally {
      pending.delete(stateKey);
    }
  }

  function openMatrixFullscreen(preparationDate) {
    if (fullscreenMatrixDate) return;
    window.history.pushState({ atcMatrixDate: preparationDate }, "");
    setFullscreenMatrixDate(preparationDate);
  }

  function closeMatrixFullscreen() {
    if (closingMatrixFullscreen.current) return;
    closingMatrixFullscreen.current = true;
    window.history.back();
  }

  function startMatrixEdit(deliverySummary, orderMatrix) {
    setMatrixEditingDate(deliverySummary.preparationDate);
    setMatrixDraft(Object.fromEntries(orderMatrix.rows.flatMap((row) => orderMatrix.clients.map((client) => [
      matrixValueKey(row.id, client.id),
      row.quantities[client.id] ? String(row.quantities[client.id]) : ""
    ]))));
    setMessage("");
  }

  async function saveMatrixEdit(deliverySummary, orderMatrix) {
    if (matrixSaving) return;
    const changedClients = orderMatrix.clients.filter((client) => orderMatrix.rows.some((row) =>
      Number(matrixDraft[matrixValueKey(row.id, client.id)] || 0) !== Number(row.quantities[client.id] || 0)
    ));
    if (!changedClients.length) {
      setMatrixEditingDate("");
      setMatrixDraft({});
      return setMessage("Aucune quantité n’a été modifiée.");
    }
    setMatrixSaving(true);
    const results = await Promise.all(changedClients.map(async (client) => {
      const clientOrders = deliverySummary.orders.filter((order) => order.partnerId === client.id);
      if (clientOrders.length !== 1) return { client, ok: false, error: `${clientOrders.length} commandes actives trouvées` };
      try {
        const items = buildMatrixOrderItems(orderMatrix.rows, client.id, matrixDraft);
        const response = await fetch("/api/orders", { method: "PUT", headers, body: JSON.stringify({ orderId: clientOrders[0].id, partnerId: client.id, items, sendEmail: false }) });
        const data = await response.json().catch(() => ({}));
        return { client, ok: response.ok, error: data.error };
      } catch {
        return { client, ok: false, error: "serveur inaccessible" };
      }
    }));
    setMatrixSaving(false);
    setMatrixEditingDate("");
    setMatrixDraft({});
    await loadAdminData();
    const failed = results.filter((result) => !result.ok);
    const savedClientIds = results.filter((result) => result.ok).map((result) => result.client.id);
    if (savedClientIds.length) {
      setMatrixEmailDate(deliverySummary.preparationDate);
      setMatrixEmailTargetIds((current) => matrixEmailDate === deliverySummary.preparationDate ? [...new Set([...current, ...savedClientIds])] : savedClientIds);
      setMatrixPreviousOrders((current) => {
        const next = { ...current };
        for (const order of deliverySummary.orders) {
          if (savedClientIds.includes(order.partnerId) && !next[order.id]) next[order.id] = order;
        }
        return next;
      });
    }
    if (failed.length) return setMessage(`Modifications partielles. Échec pour ${failed.map((result) => `${result.client.name} (${result.error || "cause inconnue"})`).join(", ")}. Les autres commandes ont été enregistrées sans mail.`);
    setOrderSaveNotice(`${savedClientIds.length} commande${savedClientIds.length > 1 ? "s" : ""} mise${savedClientIds.length > 1 ? "s" : ""} à jour, sans envoi de mail.`);
  }

  async function sendMatrixUpdateEmails(deliverySummary) {
    if (sendingMatrixEmails || !matrixEmailTargetIds.length) return;
    const targets = deliverySummary.orders.filter((order) => matrixEmailTargetIds.includes(order.partnerId));
    if (!targets.length) return setMessage("Aucune commande active sélectionnée pour l’envoi.");
    if (!window.confirm(`Envoyer le récapitulatif de commande à ${targets.length} client${targets.length > 1 ? "s" : ""} ?`)) return;
    setSendingMatrixEmails(true);
    const results = [];
    for (let index = 0; index < targets.length; index += 3) {
      const batch = await Promise.all(targets.slice(index, index + 3).map(async (order) => {
        try {
          const response = await fetch("/api/orders", {
            method: "POST", headers,
            body: JSON.stringify({ action: "send-update-email", orderId: order.id, partnerId: order.partnerId, previousOrder: matrixPreviousOrders[order.id] })
          });
          const data = await response.json().catch(() => ({}));
          return { order, sent: response.ok && data.email?.sent === true, error: data.error };
        } catch {
          return { order, sent: false, error: "serveur inaccessible" };
        }
      }));
      results.push(...batch);
    }
    setSendingMatrixEmails(false);
    const failures = results.filter((result) => !result.sent);
    setMatrixEmailTargetIds(failures.map((result) => result.order.partnerId));
    setMatrixPreviousOrders((current) => {
      const next = { ...current };
      for (const result of results) if (result.sent) delete next[result.order.id];
      return next;
    });
    setEmailNotice(failures.length
      ? { type: "warning", text: `Mail non envoyé à ${failures.map((result) => result.order.partnerName).join(", ")}. ${results.length - failures.length} envoi(s) réussi(s).` }
      : { type: "success", text: `${results.length} mail${results.length > 1 ? "s" : ""} envoyé${results.length > 1 ? "s" : ""} aux clients sélectionnés.` });
    if (!failures.length) setMatrixEmailDate("");
  }

  async function validateAllOrders(deliverySummary, orderMatrix) {
    if (validatingDeliveryDate || matrixSaving || matrixEditingDate) return;
    const { orders, preparationDate } = deliverySummary;
    if (!orders.length) return;
    for (const row of orderMatrix.rows) {
      for (const client of orderMatrix.clients) {
        if (!(row.quantities[client.id] > 0)) continue;
        const key = preparationStateKey(preparationDate, matrixCheckKey(row, client.id));
        if (pendingPreparationChecks.current.has(key)) {
          return setPreparationError("Une case est en cours d’enregistrement. Réessayez dans un instant.");
        }
        if (!preparationChecks[key]) {
          return setPreparationError(`Vous avez oublié de cocher une case. Vérifiez « ${row.name} » pour ${client.name}.`);
        }
      }
    }
    if (!window.confirm(`Valider les ${orders.length} commandes préparées le ${formatDate(preparationDate)} et envoyer un mail à chaque client ?`)) return;
    setPreparationError("");
    setValidatingDeliveryDate(preparationDate);
    const results = [];
    for (let index = 0; index < orders.length; index += 3) {
      const batch = await Promise.all(orders.slice(index, index + 3).map(async (order) => {
        try {
          const response = await fetch("/api/orders", {
            method: "PATCH", headers,
            body: JSON.stringify({ orderId: order.id, partnerId: order.partnerId })
          });
          const data = await response.json().catch(() => ({}));
          return { order, validated: response.ok, emailed: data.email?.sent === true, error: data.error };
        } catch {
          return { order, validated: false, emailed: false, error: "serveur inaccessible" };
        }
      }));
      results.push(...batch);
    }
    setMatrixEmailDate("");
    setMatrixEmailTargetIds([]);
    setMatrixPreviousOrders((current) => {
      const next = { ...current };
      for (const order of orders) delete next[order.id];
      return next;
    });
    try {
      await loadAdminData();
    } catch {
      setMessage("Les validations ont été traitées, mais le tableau n’a pas pu être actualisé. Actualisez la page avant toute nouvelle action.");
    } finally {
      setValidatingDeliveryDate("");
    }
    const failed = results.filter((result) => !result.validated);
    const emailFailures = results.filter((result) => result.validated && !result.emailed);
    setRetryValidationEmails((current) => [
      ...current.filter((item) => !orders.some((order) => order.id === item.id)),
      ...emailFailures.map((result) => result.order)
    ]);
    if (failed.length || emailFailures.length) {
      setEmailNotice({ type: "warning", text: `${results.length - failed.length} commande(s) validée(s). ${failed.length ? `Validation échouée : ${failed.map((result) => result.order.partnerName).join(", ")}. ` : ""}${emailFailures.length ? `Mail non envoyé : ${emailFailures.map((result) => result.order.partnerName).join(", ")}.` : ""}` });
    } else {
      setEmailNotice({ type: "success", text: `${results.length} commande(s) validée(s) et ${results.length} mail(s) envoyé(s).` });
    }
  }

  async function retryFailedValidationEmails() {
    if (retryingValidationEmails || !retryValidationEmails.length) return;
    setRetryingValidationEmails(true);
    const results = await Promise.all(retryValidationEmails.map(async (order) => {
      try {
        const response = await fetch("/api/orders", {
          method: "POST", headers,
          body: JSON.stringify({ action: "resend-validation-email", orderId: order.id, partnerId: order.partnerId })
        });
        const data = await response.json().catch(() => ({}));
        return { order, sent: response.ok && data.email?.sent === true };
      } catch {
        return { order, sent: false };
      }
    }));
    setRetryingValidationEmails(false);
    const failed = results.filter((result) => !result.sent).map((result) => result.order);
    setRetryValidationEmails(failed);
    setEmailNotice(failed.length
      ? { type: "warning", text: `Mail toujours non envoyé à ${failed.map((order) => order.partnerName).join(", ")}. Vérifiez la messagerie avant de réessayer pour éviter un éventuel doublon.` }
      : { type: "success", text: `${results.length} mail${results.length > 1 ? "s" : ""} de validation envoyé${results.length > 1 ? "s" : ""}.` });
  }

  async function deleteOrder(order) {
    if (!window.confirm(`Supprimer la commande de ${order.partnerName} ?`)) return;

    const response = await fetch("/api/orders", {
      method: "DELETE",
      headers,
      body: JSON.stringify({ orderId: order.id, partnerId: order.partnerId })
    });
    const data = await response.json();
    if (!response.ok) return setMessage(data.error || "Suppression refusee.");

    if (editingOrderId === order.id) {
      setEditingOrderId(null);
      setOrderDraft({});
    }
    setMessage("Commande supprimée sans envoi de mail.");
    await loadAdminData();
  }

  if (restoringSession) {
    return <main className="shell"><p>Vérification de la connexion administrateur…</p></main>;
  }

  if (!authenticated) {
    return (
      <main className="shell">
        <header className="topbar">
          <div className="brand-lockup">
            <Image className="brand-logo" src="/logo-atc.jpg" alt="GAEC à travers champs" width={80} height={75} priority />
            <div>
            <p className="eyebrow">Ferme ATC</p>
            <h1>Espace administrateur</h1>
            </div>
          </div>
          <Link className="link-button" href="/">Portail client</Link>
        </header>
        <form className="panel login-panel" onSubmit={login}>
          <h2>Connexion admin</h2>
          <label>
            Mot de passe
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          <button className="primary" type="submit">Se connecter</button>
          {message && <p className="notice">{message}</p>}
        </form>
      </main>
    );
  }

  const siteGroups = new Map(siteOrders.groups.map((group) => [group.preparationDate, group]));
  const preparationGroups = new Map((summary?.groups || []).map((group) => [group.preparationDate, group]));
  for (const date of siteGroups.keys()) {
    if (!preparationGroups.has(date)) preparationGroups.set(date, { preparationDate: date, orders: [], totals: [] });
  }
  const deliveryGroups = [...preparationGroups.values()].sort((a, b) => a.preparationDate.localeCompare(b.preparationDate));
  const siteOrderCount = siteOrders.groups.reduce((count, group) => count + group.count, 0);

  return (
    <main className="shell admin-shell">
      <header className="topbar no-print">
        <div className="brand-lockup">
          <Image className="brand-logo" src="/logo-atc.jpg" alt="GAEC à travers champs" width={80} height={75} priority />
          <div>
          <p className="eyebrow">Ferme ATC</p>
          <h1>Tableau de bord</h1>
          </div>
        </div>
        <div className="actions">
          <Link className="link-button" href="/admin/historique">Historique des commandes</Link>
          <button className="ghost" type="button" disabled={savingCatalog || adminLoading || catalogPendingCount > 0} onClick={() => { if (confirmDiscardAdminDrafts()) loadAdminData(); }}>Actualiser</button>
          <button className="primary" onClick={() => window.print()}>Imprimer / PDF</button>
          <button className="ghost admin-logout-button" type="button" onClick={logout}>Déconnexion</button>
        </div>
      </header>

      <nav className="admin-workspace-nav no-print" aria-label="Navigation de l’administration">
        {[
          ["orders", "Commandes", summary?.orders?.length || 0],
          ["baskets", "Paniers", baskets.length],
          ["site-orders", "Commandes site", siteOrderCount],
          ["order-entry", "Passage de commande", null],
          ["availability", "Disponibilités", null],
          ["clients", "Clients", partners.length],
          ["catalog", "Catalogue", products.length]
        ].map(([value, label, count]) => <button type="button" disabled={savingCatalog || adminLoading || catalogPendingCount > 0} className={adminView === value ? "active" : ""} aria-current={adminView === value ? "page" : undefined} key={value} onClick={() => { setAdminView(value); if (value === "clients") setClientsOpen(true); if (value === "availability" && adminView !== "availability" && availabilityPartnerId && !availabilityDirty && !availabilityReadyToSend) loadAvailability(availabilityPartnerId); }}><span>{label}</span>{count !== null && <small>{count}</small>}</button>)}
      </nav>

      {message && <div className="general-status-notice no-print" role="status">
        <strong>{message}</strong>
        <button type="button" aria-label="Fermer le message" onClick={() => setMessage("")}>×</button>
      </div>}
      {orderSaveNotice && <div className="order-save-toast no-print" role="status" aria-live="polite">
        <span aria-hidden="true">✓</span>
        <strong>{orderSaveNotice}</strong>
      </div>}
      {availabilitySaveNotice && <div className="order-save-toast no-print" role="status" aria-live="polite">
        <span aria-hidden="true">✓</span>
        <strong>{availabilitySaveNotice}</strong>
      </div>}
      {emailNotice && <div className={`email-status-notice ${emailNotice.type}`} role="status">
        <span aria-hidden="true">{emailNotice.type === "success" ? "✓" : "!"}</span>
        <strong>{emailNotice.text}</strong>
        {retryValidationEmails.length > 0 && <button className="ghost email-retry-button" type="button" disabled={retryingValidationEmails} onClick={retryFailedValidationEmails}>{retryingValidationEmails ? "Envoi…" : "Réessayer les mails non envoyés"}</button>}
        <button type="button" aria-label="Fermer le message" onClick={() => setEmailNotice(null)}>×</button>
      </div>}
      {preparationError && !fullscreenMatrixDate && <PreparationError message={preparationError} onClose={() => setPreparationError("")} />}
      {catalogError && <div className="admin-error-overlay" role="presentation">
        <section className="admin-error-dialog" role="alertdialog" aria-modal="true" aria-labelledby="catalog-error-title">
          <button type="button" aria-label="Fermer le message d’erreur" onClick={() => setCatalogError("")}>×</button>
          <strong id="catalog-error-title">Modification du catalogue non confirmée</strong>
          <p>{catalogError}</p>
        </section>
      </div>}

      <section className={`print-report admin-workspace ${adminView === "orders" ? "active" : ""}`}>
        <SiteOrdersNotice snapshot={siteOrders} />
        {deliveryGroups.length ? deliveryGroups.map((deliverySummary) => {
          const siteGroup = siteGroups.get(deliverySummary.preparationDate);
          const totals = addSitePreparationTotals(deliverySummary.totals, siteGroup?.totals);
          const orderMatrix = buildOrderMatrix(deliverySummary.orders);
          const crateSummary = deliverySummary.crates || buildCrateSummary(deliverySummary.orders);
          const saladCrates = crateSummary.filter((row) => row.isSalad);
          const otherCrates = crateSummary.filter((row) => !row.isSalad);
          const matrixEditing = matrixEditingDate === deliverySummary.preparationDate;
          const matrixFullscreen = fullscreenMatrixDate === deliverySummary.preparationDate;
          return (
          <section className="delivery-summary" key={deliverySummary.preparationDate}>
        <div className="section-heading">
          <div>
            <p className="eyebrow">Récapitulatif des récoltes</p>
            <h2>Total à préparer pour le {formatDate(deliverySummary.preparationDate)}</h2>
            {deliverySummary.deliveryDates?.some((date) => date !== deliverySummary.preparationDate) && <p>Livraison{deliverySummary.deliveryDates.length > 1 ? "s" : ""} : {deliverySummary.deliveryDates.map(formatDate).join(" ; ")}</p>}
          </div>
          <span className="badge">{deliverySummary.orders.length} commandes</span>
        </div>

        <div className="harvest-total-list">
          {totals.map((item) => (
            <div className="harvest-total-row" key={`${item.productId}-${item.unit}`}>
              {item.siteOnly ? <span className="site-total-spacer" aria-hidden="true" /> : <input className="mobile-prep-check" type="checkbox" aria-label={`Valider ${item.productName}`} checked={Boolean(preparationChecks[preparationStateKey(deliverySummary.preparationDate, `total:${item.productId}:${item.unit}`)])} onChange={(event) => togglePreparationCheck(deliverySummary.preparationDate, `total:${item.productId}:${item.unit}`, event.target.checked)} />}
              <span>{item.productName}</span>
              <strong>{formatNumber(item.quantity, siteGroup ? 6 : 2)} {unitLabel(item.unit)}</strong>
            </div>
          ))}
        </div>

        <section className="crate-summary">
          <h3>Caisses à prévoir</h3>
          {!crateSummary.length && <p>Aucun conditionnement défini pour les produits de cette préparation.</p>}
          {saladCrates.length > 0 && <div className="crate-salad-details">
            {saladCrates.map((row) => <div key={row.id}>
              <input className="mobile-prep-check" type="checkbox" aria-label={`Valider ${row.name} en caisses ${row.type}s`} checked={Boolean(preparationChecks[preparationStateKey(deliverySummary.preparationDate, `crate:${row.id}`)])} onChange={(event) => togglePreparationCheck(deliverySummary.preparationDate, `crate:${row.id}`, event.target.checked)} />
              <strong>{row.name}</strong>
              <span>{row.fullCrates} caisse{row.fullCrates === 1 ? "" : "s"} {row.type}{row.fullCrates === 1 ? "" : "s"}{row.remainder > 0 ? ` + ${formatNumber(row.remainder)} laitue${row.remainder === 1 ? "" : "s"}` : ""}</span>
            </div>)}
          </div>}
          {saladCrates.length > 0 && <p className="crate-salad-total">
            <strong>Total des caisses de laitues à charger :</strong> {formatSaladCrateTotal(saladCrates)}
          </p>}
          <div className="crate-summary-list">{otherCrates.map((row) => <div key={row.id}>
            <input className="mobile-prep-check" type="checkbox" aria-label={`Valider ${row.type === "plateau" ? "les plateaux" : "les caisses"} de ${row.name}`} checked={Boolean(preparationChecks[preparationStateKey(deliverySummary.preparationDate, `crate:${row.id}`)])} onChange={(event) => togglePreparationCheck(deliverySummary.preparationDate, `crate:${row.id}`, event.target.checked)} />
            <strong>{row.name}</strong>
            <span>{formatCrateCount(row)} <small>({formatNumber(row.capacity)} kg/{row.type === "plateau" ? "plateau" : "caisse"})</small></span>
          </div>)}</div>
        </section>

        {deliverySummary.orders.length > 0 && <section className="client-order-matrix-section">
          <div className="matrix-heading"><div className="matrix-heading-title">
            <h3>Quantités par client</h3>
            <button className="ghost no-print matrix-fullscreen-open" type="button" aria-haspopup="dialog" disabled={Boolean(matrixEditingDate || validatingDeliveryDate)} onClick={() => openMatrixFullscreen(deliverySummary.preparationDate)}>Plein écran</button>
          </div><div className="actions no-print">{matrixEditing ? <><button className="primary" type="button" disabled={matrixSaving} onClick={() => saveMatrixEdit(deliverySummary, orderMatrix)}>{matrixSaving ? "Enregistrement…" : "Enregistrer les modifications"}</button><button className="ghost" type="button" disabled={matrixSaving} onClick={() => { setMatrixEditingDate(""); setMatrixDraft({}); }}>Annuler</button></> : <>
            <button className="ghost matrix-edit-button" type="button" disabled={Boolean(validatingDeliveryDate)} onClick={() => startMatrixEdit(deliverySummary, orderMatrix)}>Modifier le tableau</button>
            <button className="ghost" type="button" disabled={Boolean(validatingDeliveryDate)} onClick={() => {
              if (matrixEmailDate === deliverySummary.preparationDate) setMatrixEmailDate("");
              else { setMatrixEmailDate(deliverySummary.preparationDate); setMatrixEmailTargetIds([]); }
            }}>{matrixEmailDate === deliverySummary.preparationDate ? "Masquer les destinataires" : "Envoyer les modifications"}</button>
            <button className="primary" type="button" disabled={Boolean(validatingDeliveryDate || matrixEditingDate)} onClick={() => validateAllOrders(deliverySummary, orderMatrix)}>{validatingDeliveryDate === deliverySummary.preparationDate ? "Validation en cours…" : "Valider toutes les commandes et envoyer les mails"}</button>
          </>}</div></div>
          {matrixEmailDate === deliverySummary.preparationDate && !matrixEditing && <div className="matrix-email-picker no-print">
            <strong>Clients à prévenir</strong>
            <p>Seuls les clients cochés recevront le récapitulatif actuel de leur commande.</p>
            <div className="matrix-email-clients">{orderMatrix.clients.map((client) => <label key={client.id}><input type="checkbox" checked={matrixEmailTargetIds.includes(client.id)} onChange={(event) => setMatrixEmailTargetIds((current) => event.target.checked ? [...current, client.id] : current.filter((id) => id !== client.id))} />{client.name}</label>)}</div>
            <button className="primary" type="button" disabled={sendingMatrixEmails || !matrixEmailTargetIds.length} onClick={() => sendMatrixUpdateEmails(deliverySummary)}>{sendingMatrixEmails ? "Envoi en cours…" : `Envoyer à ${matrixEmailTargetIds.length} client${matrixEmailTargetIds.length > 1 ? "s" : ""}`}</button>
          </div>}
          <MatrixViewport fullscreen={matrixFullscreen} onClose={closeMatrixFullscreen}
            error={matrixFullscreen && preparationError} onCloseError={() => setPreparationError("")}>
            <table className="client-order-matrix">
              <thead><tr><th scope="col">Produit</th>{orderMatrix.clients.map((client) => <th className="client-column" style={clientColumnStyle(client.id)} scope="col" key={client.id}>{client.name}</th>)}</tr></thead>
              <tbody>{orderMatrix.rows.map((row) => <tr key={row.id}>
                <th scope="row"><span className="matrix-product-name" title={row.name}>{row.name}</span></th>
                {orderMatrix.clients.map((client) => {
                  const quantity = matrixEditing ? Number(matrixDraft[matrixValueKey(row.id, client.id)] || 0) : Number(row.quantities[client.id] || 0);
                  const checkKey = matrixCheckKey(row, client.id);
                  return <td className="client-column" style={clientColumnStyle(client.id)} key={client.id}>{matrixEditing || quantity > 0 ? <label className="matrix-check-cell">
                    <input className="mobile-prep-check" type="checkbox" aria-label={`Valider ${row.name} pour ${client.name}`}
                      checked={Boolean(preparationChecks[preparationStateKey(deliverySummary.preparationDate, checkKey)])}
                      disabled={validatingDeliveryDate === deliverySummary.preparationDate}
                      onChange={(event) => togglePreparationCheck(deliverySummary.preparationDate, checkKey, event.target.checked)} />
                    {matrixEditing ? <span className="matrix-quantity-editor"><input type="number" min="0" disabled={!matrixQuantityIsEditable(row, client.id)} title={matrixQuantityIsEditable(row, client.id) ? undefined : "Plusieurs lignes regroupées : modifier depuis le détail de la commande"} step={row.unit === "kg" ? "0.1" : "1"} value={matrixDraft[matrixValueKey(row.id, client.id)] || ""} onChange={(event) => setMatrixDraft((current) => ({ ...current, [matrixValueKey(row.id, client.id)]: event.target.value }))} /><small>{unitLabel(row.unit)}</small></span> : <span>{formatNumber(quantity)} {unitLabel(row.unit)}</span>}
                  </label> : "—"}</td>;
                })}
              </tr>)}</tbody>
            </table>
          </MatrixViewport>
        </section>}

        {deliverySummary.baskets?.length > 0 && <div className="harvest-baskets">
          <h3>Paniers à préparer</h3>
          {[...new Map(deliverySummary.baskets.map((basket) => [basket.partnerId, basket.partnerName || basket.partnerId])).entries()].map(([partnerId, partnerName]) => <section className="basket-preparation-client" key={partnerId}>
          <h4>{partnerName}</h4>
          <div className="harvest-basket-grid">
            {deliverySummary.baskets.filter((basket) => basket.partnerId === partnerId).map((basket) => <article className="harvest-basket-card" key={`${basket.partnerId || ""}:${basket.basketId}:${basket.deliveryDate || ""}`}>
              <header><strong>{basket.name}</strong><span>{formatNumber(basket.quantity)} panier{Number(basket.quantity) > 1 ? "s" : ""}</span></header>
              {basket.partnerName && <p>{basket.partnerName}{basket.preparationDate ? ` · Préparation le ${new Date(`${basket.preparationDate}T12:00:00Z`).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long" })}` : ""}</p>}
              <div className="basket-detail-table">
                {basket.items.map((item, index) => <div className="basket-detail-row harvest-basket-row" key={`${item.productName}-${index}`}>
                  <span>{item.productName}</span>
                  <span>{formatNumber(item.quantity)} {unitLabel(item.unit)} / panier</span>
                  <span>{formatNumber(item.quantity * basket.quantity)} {unitLabel(item.unit)} au total</span>
                </div>)}
              </div>
            </article>)}
          </div>
          </section>)}
        </div>}

        <div className="order-management no-print">
        <h3>Gestion des commandes</h3>
        <div className="orders-list">
          {siteGroup && <article className="order-card site-order-card">
            <div>
              <strong>Commandes site</strong>
              <span>{siteGroup.count} commande{siteGroup.count > 1 ? "s" : ""}</span>
            </div>
            <ul>{siteGroup.orderedTotals.map((item) => <li key={`${item.productId}:${item.unit}`}>
              {item.productName} · {formatNumber(item.quantity, 6)} {unitLabel(item.unit)}
            </li>)}</ul>
            <div className="order-actions"><strong>Total commandes site · {currency.format(siteGroup.total)}</strong></div>
          </article>}
          {deliverySummary.orders.map((order) => (
            <article className="order-card" key={order.id}>
              <div>
                <strong>{order.partnerName}</strong>
                {order.deliveryDate !== deliverySummary.preparationDate && <small>Livraison le {formatDate(order.deliveryDate)}</small>}
                <span>{new Date(order.createdAt).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}</span>
              </div>
              <ul>
                {order.items.map((item) => (
                  <li key={item.id}>{formatNumber(item.quantity)} {unitLabel(item.unit)} - {item.productName}</li>
                ))}
              </ul>
              {(order.comment || order.replies?.length > 0) && <div className="order-comment-thread">
                {order.comment && <p className="order-comment"><strong>Commentaire client :</strong> {order.comment}</p>}
                {order.comment && (replyOrderId === order.id ? <form className="order-reply-form" onSubmit={(event) => { event.preventDefault(); replyToOrderComment(order); }}>
                  <label htmlFor={`order-reply-${order.id}`}>Votre réponse au client</label>
                  <textarea id={`order-reply-${order.id}`} rows={4} maxLength={1000} required disabled={sendingReplyId === order.id} value={orderReplyDrafts[order.id] || ""} onChange={(event) => setOrderReplyDrafts((current) => ({ ...current, [order.id]: event.target.value }))} />
                  <small>La réponse est conservée avec cette commande et envoyée par mail au client.</small>
                  <div className="order-actions">
                    <button className="primary" type="submit" disabled={Boolean(sendingReplyId) || !(orderReplyDrafts[order.id] || "").trim()}>{sendingReplyId === order.id ? "Envoi…" : "Envoyer la réponse par mail"}</button>
                    <button className="ghost" type="button" disabled={sendingReplyId === order.id} onClick={() => setReplyOrderId(null)}>Fermer</button>
                  </div>
                </form> : <button className="ghost" type="button" disabled={Boolean(sendingReplyId)} onClick={() => { setReplyOrderId(order.id); setOrderReplyNotice(null); }}>Répondre</button>)}
                {orderReplyNotice?.orderId === order.id && <p role="status">{orderReplyNotice.text}</p>}
                <OrderReplyHistory replies={order.replies} />
              </div>}
              {editingOrderId === order.id ? (
                <div className="order-edit no-print">
                  <div className="order-edit-lines">
                  {Object.keys(orderDraft).map((productId) => {
                    const item = orderEditProducts.find((product) => product.id === productId) || order.items.find((product) => product.productId === productId);
                    if (!item) return null;
                    const unit = item.unit;
                    return <label key={productId}>
                      <span><strong>{item.name || item.productName}</strong><small>{currency.format(Number(item.price ?? item.unitPrice ?? 0))} / {unitLabel(unit)}</small></span>
                      <input
                        type="number"
                        min="0"
                        step={unit === "kg" ? "0.1" : "1"}
                        value={orderDraft[productId] || ""}
                        onChange={(event) => setOrderDraft((current) => ({ ...current, [productId]: event.target.value }))}
                      />
                      <span className="order-edit-unit">{unitLabel(unit)}</span>
                      <button className="order-line-remove" type="button" aria-label={`Retirer ${item.name || item.productName}`} onClick={() => setOrderDraft((current) => { const next = { ...current }; delete next[productId]; return next; })}>×</button>
                    </label>;
                  })}
                  </div>
                  <div className="order-add-product">
                    <div><strong>Ajouter un produit</strong><span>Catalogue disponible pour ce client</span></div>
                    <input type="search" value={orderProductSearch} onChange={(event) => setOrderProductSearch(event.target.value)} placeholder="Rechercher un produit" aria-label="Rechercher un produit à ajouter" />
                    <select value={orderProductToAdd} onChange={(event) => setOrderProductToAdd(event.target.value)}>
                      <option value="">Choisir un produit</option>
                      {orderEditProducts.filter((product) => !Object.hasOwn(orderDraft, product.id) && product.name.toLocaleLowerCase("fr").includes(orderProductSearch.trim().toLocaleLowerCase("fr"))).sort((a, b) => a.name.localeCompare(b.name, "fr")).map((product) => <option key={product.id} value={product.id}>{product.name} · {currency.format(Number(product.price || 0))} / {unitLabel(product.unit)}</option>)}
                    </select>
                    <button className="ghost" type="button" disabled={!orderProductToAdd} onClick={() => { setOrderDraft((current) => ({ ...current, [orderProductToAdd]: "1" })); setOrderProductToAdd(""); setOrderProductSearch(""); }}>Ajouter</button>
                  </div>
                  <div className="order-actions">
                    <button className="ghost" type="button" disabled={savingOrderId === order.id} onClick={() => saveOrder(order)}>{savingOrderId === order.id ? "Enregistrement..." : "Enregistrer"}</button>
                    <button className="primary" type="button" disabled={savingOrderId === order.id} onClick={() => saveOrder(order, true)}>Enregistrer et envoyer un mail</button>
                    <button className="ghost" type="button" onClick={() => { setEditingOrderId(null); setOrderDraft({}); setOrderEditProducts([]); }}>Annuler</button>
                  </div>
                  {orderEditMessage && <p className="notice order-edit-message">{orderEditMessage}</p>}
                </div>
              ) : (
                <div className="order-actions">
                  <strong>{currency.format(order.total)}</strong>
                  <button className="ghost no-print" type="button" onClick={() => startEditOrder(order)}>Modifier</button>
                  <button className="danger no-print" type="button" onClick={() => deleteOrder(order)}>Supprimer</button>
                </div>
              )}
            </article>
          ))}
        </div>
        <div className="order-actions preparation-price-total"><strong>Total des commandes · {currency.format(
          (deliverySummary.orders.reduce((sum, order) => sum + Math.round(Number(order.total || 0) * 100), 0)
            + Math.round(Number(siteGroup?.total || 0) * 100)) / 100
        )}</strong></div>
        </div>
          </section>
        );
        }) : <p>Aucune commande en cours.</p>}
      </section>

      {adminView === "site-orders" && <section className="panel no-print admin-workspace active">
        <h2>Commandes site</h2>
        <SiteOrdersNotice snapshot={siteOrders} showReviews />
        {siteOrders.status === "loading" && <p role="status">Chargement des commandes du site…</p>}
        {siteOrders.status === "disabled" && <p>La connexion à PrestaShop reste à configurer.</p>}
        {siteOrders.status === "connected" && !siteOrders.groups.length && <p>Aucune commande du site à préparer.</p>}
        {siteOrders.groups.map(({ preparationDate, matrix, total }) => <section className="client-order-matrix-section" key={preparationDate}>
          <h3>Retraits du {formatDate(preparationDate)}</h3>
          <div className="client-order-matrix-wrap">
            <table className="client-order-matrix">
              <thead><tr><th scope="col">Produit</th>{matrix.clients.map((client) => <th className="client-column" scope="col" style={clientColumnStyle(client.id)} key={client.id}>{client.name}</th>)}</tr></thead>
              <tbody>{matrix.rows.map((row) => <tr key={row.id}>
                <th scope="row"><span className="matrix-product-name">{row.name}</span></th>
                {matrix.clients.map((client) => {
                  const checkKey = `site:${matrixCheckKey(row, client.id)}`;
                  return <td className="client-column" style={clientColumnStyle(client.id)} key={client.id}>
                    {row.quantities[client.id] > 0 ? <label className="matrix-check-cell">
                      <input className="mobile-prep-check" type="checkbox" aria-label={`Valider ${row.name} pour ${client.name}`}
                        checked={Boolean(preparationChecks[preparationStateKey(preparationDate, checkKey)])}
                        onChange={(event) => togglePreparationCheck(preparationDate, checkKey, event.target.checked)} />
                      <span>{formatNumber(row.quantities[client.id], 6)} {unitLabel(row.unit)}</span>
                    </label> : "—"}
                  </td>;
                })}
              </tr>)}</tbody>
            </table>
          </div>
          <div className="order-actions"><strong>Total commandes site · {currency.format(total)}</strong></div>
        </section>)}
      </section>}

      {adminView === "order-entry" && <section className="panel no-print"><AdminOrderEntry partners={partners} baskets={baskets} password={password} onSaved={() => loadAdminData()} /></section>}
      <section className={`panel no-print basket-admin-panel admin-workspace ${adminView === "baskets" ? "active" : ""}`}>
        <div className="section-heading">
          <h2>Paniers</h2>
          <button className="ghost" type="button" onClick={() => editBasket()}>Nouveau panier</button>
        </div>
        <div id="basket-composer"><BasketComposer key={composerVersion} basket={composerBasket} partners={partners} password={password} onDirtyChange={setComposerDirty} onClose={() => editBasket()} onSaved={async () => { setComposerDirty(false); setComposerBasket(null); setComposerVersion((value) => value + 1); setMessage("Panier enregistré."); await loadAdminData(); }} /></div>
        <div className="basket-library-heading"><h3>Paniers enregistrés</h3><div className="admin-entry-fields">
          <input type="search" aria-label="Rechercher un panier" placeholder="Rechercher un panier" value={basketLibrarySearch} onChange={(e) => setBasketLibrarySearch(e.target.value)} />
          <select aria-label="Filtrer les paniers par client" value={basketLibraryClient} onChange={(e) => setBasketLibraryClient(e.target.value)}><option value="">Tous les clients paniers</option>{partners.filter(isBasketPartner).map((partner) => <option key={partner.id} value={partner.id}>{partner.name}</option>)}</select>
        </div></div>
        {!visibleBaskets.length && <p>Aucun panier trouvé.</p>}
        {visibleBaskets.length > 0 && <div className="basket-admin-list">
          {visibleBaskets.map((basket) => <article key={basket.id} className="basket-admin-card">
            <div className="basket-admin-card-heading">
              <div><strong>{basket.name}</strong><span>{partners.find((partner) => partner.id === basket.partnerId)?.name || basket.partnerId} · {basket.items.length} produit(s) · {basket.active ? "Proposé à la commande" : "Non proposé"}</span></div>
              <div className="actions"><button className="ghost" type="button" onClick={() => setOpenBasketId((current) => current === basket.id ? null : basket.id)}>{openBasketId === basket.id ? "Masquer la composition" : "Voir la composition"}</button><button className="ghost" type="button" onClick={() => editBasket(basket)}>Modifier</button><button className="ghost" type="button" onClick={() => editBasket(basket, true)}>Dupliquer</button>{!basket.active && <button className="ghost" type="button" onClick={() => proposeBasket(basket)}>Proposer à la commande</button>}<button className="danger" type="button" onClick={() => removeBasket(basket)}>Supprimer</button></div>
            </div>
            {openBasketId === basket.id && <div className="basket-detail-table basket-admin-preview">
              <div className="basket-detail-row basket-detail-header"><span>Produit</span><span>Quantité</span><span>Prix unitaire</span><span>Total</span></div>
              {basket.items.map((item) => <div className="basket-detail-row" key={item.productId}>
                <span>{item.productName}</span><span>{formatNumber(item.quantity)} {unitLabel(item.unit)}</span><span>{currency.format(item.unitPrice)} / {unitLabel(item.unit)}</span><strong>{currency.format(Number(item.quantity) * Number(item.unitPrice))}</strong>
              </div>)}
              <div className="basket-detail-total"><span>Prix estimé du panier</span><strong>{currency.format(basket.items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unitPrice), 0))}</strong></div>
            </div>}
          </article>)}
        </div>}
      </section>

      <section className={`panel no-print availability-panel admin-workspace ${adminView === "availability" ? "active" : ""}`}>
        <div className="section-heading">
          <div>
            <p className="eyebrow">Livraison du {availabilityDeliveryDate ? formatDate(availabilityDeliveryDate) : "prochain créneau du client"}</p>
            <h2>Disponibilités par client</h2>
          </div>
          <div className="actions">
            {availabilityDirty && <span className="availability-dirty-indicator">Modifications non enregistrées</span>}
            <button className="ghost" type="button" onClick={() => {
              setClientGroupsOpen((current) => !current);
              setClientGroupDraft(emptyClientGroup);
            }}>{clientGroupsOpen ? "Fermer les groupes" : "Créer / gérer les groupes"}</button>
            {availabilityPartnerId && (
              <>
                <button className="primary" type="button" disabled={savingAvailability || sendingAvailability || !availabilityTargetIds.length} onClick={saveAvailability}>
                  {savingAvailability ? "Enregistrement..." : "Enregistrer les disponibilités"}
                </button>
                <button className="availability-send-button" type="button" disabled={savingAvailability || sendingAvailability || availabilityDirty || !availabilityReadyToSend} onClick={sendAvailabilityToClients}>
                  {sendingAvailability ? "Envoi..." : "Envoyer la disponibilité"}
                </button>
              </>
            )}
          </div>
        </div>
        {clientGroupsOpen && <div className="client-group-manager">
          <div className="client-group-editor">
            <label className="compact-label">Nom du groupe
              <input type="text" placeholder="Ex. Épiceries" value={clientGroupDraft.name} onChange={(event) => setClientGroupDraft((current) => ({ ...current, name: event.target.value }))} />
            </label>
            <div>
              <strong>Clients du groupe</strong>
              <div className="client-group-members">
                {partners.filter((partner) => partner.active).map((partner) => <label key={partner.id}>
                  <input type="checkbox" checked={clientGroupDraft.memberIds.includes(partner.id)} onChange={(event) => setClientGroupDraft((current) => ({
                    ...current,
                    memberIds: event.target.checked
                      ? [...current.memberIds, partner.id]
                      : current.memberIds.filter((id) => id !== partner.id)
                  }))} />
                  {partner.name}
                </label>)}
              </div>
            </div>
            <div className="actions">
              <button className="primary" type="button" disabled={savingClientGroup} onClick={saveClientGroup}>{savingClientGroup ? "Enregistrement..." : clientGroupDraft.id ? "Enregistrer les modifications" : "Créer le groupe"}</button>
              {clientGroupDraft.id && <button className="ghost" type="button" onClick={() => setClientGroupDraft(emptyClientGroup)}>Annuler la modification</button>}
            </div>
          </div>
          <div className="client-group-list">
            {clientGroups.map((group) => <article key={group.id}>
              <div><strong>{group.name}</strong><span>{group.memberIds.length} client(s) · {group.memberIds.map((id) => partners.find((partner) => partner.id === id)?.name).filter(Boolean).join(", ")}</span></div>
              <div className="actions"><button className="ghost" type="button" onClick={() => editClientGroup(group)}>Modifier</button><button className="danger" type="button" onClick={() => removeClientGroup(group)}>Supprimer</button></div>
            </article>)}
            {!clientGroups.length && <p>Aucun groupe créé pour le moment.</p>}
          </div>
        </div>}
        <div className="availability-recipient-picker">
          <strong>Clients</strong>
          <div className="availability-mode-tabs" role="group" aria-label="Mode de sélection des clients">
            {[
              ["single", "Un client"],
              ["multiple", "Plusieurs clients"],
              ["saved", "Groupe enregistré"]
            ].map(([mode, label]) => <button className={availabilitySelectionMode === mode ? "active" : ""} type="button" key={mode} onClick={() => {
              setAvailabilitySelectionMode(mode);
              setTemporaryAvailabilityIds([]);
              loadAvailability("");
            }}>{label}</button>)}
          </div>
          {availabilitySelectionMode === "single" && <label className="compact-label availability-client-select">
            Client
            <select value={availabilityPartnerId} onChange={(event) => loadAvailability(event.target.value)}>
              <option value="">Choisir un client</option>
              {partners.filter((partner) => partner.active).map((partner) => (
                <option key={partner.id} value={partner.id}>{partner.name}</option>
              ))}
            </select>
          </label>}
          {availabilitySelectionMode === "saved" && <label className="compact-label availability-client-select">
            Groupe enregistré
            <select value={availabilityPartnerId} onChange={(event) => loadAvailability(event.target.value)}>
              <option value="">Choisir un groupe</option>
              {clientGroups.map((group) => <option key={group.id} value={`group:${group.id}`}>{group.name} — {group.memberIds.length} client(s)</option>)}
            </select>
          </label>}
        </div>
        {availabilitySelectionMode === "multiple" && <div className="availability-group-targets temporary-availability-targets">
          <div>
            <strong>Choisir les clients</strong>
          </div>
          <div className="availability-target-list">
            {partners.filter((partner) => partner.active).map((partner) => <label key={partner.id}>
              <input type="checkbox" checked={temporaryAvailabilityIds.includes(partner.id)} onChange={(event) => {
                const nextIds = event.target.checked
                  ? [...temporaryAvailabilityIds, partner.id]
                  : temporaryAvailabilityIds.filter((id) => id !== partner.id);
                setTemporaryAvailabilityIds(nextIds);
                setAvailabilityPartnerId("temporary");
                loadAvailability("temporary", password, nextIds, nextIds);
              }} />
              {partner.name}
            </label>)}
          </div>
        </div>}
        {availabilityPartnerId && availabilityTargetIds.length > 0 && (
          <>
            {availabilityPartnerId.startsWith("group:") && <div className="availability-group-targets">
              <div><strong>Clients du groupe</strong><span>Modèle : {availabilityTargets[0]?.name || "premier client"}</span></div>
              <div className="availability-target-list">
                {availabilityTargets.map((target) => <label key={target.id}>
                  <input type="checkbox" checked={availabilityTargetIds.includes(target.id)} onChange={(event) => setAvailabilityTargetIds((current) => event.target.checked ? [...current, target.id] : current.filter((id) => id !== target.id))} />
                  {target.name}
                </label>)}
              </div>
            </div>}
            <div className="availability-email-recipients">
              <strong>Envoyer le mail à</strong>
              {availabilityTargets.filter((target) => availabilityTargetIds.includes(target.id)).map((target) => {
                const emails = parseEmailList(target.email);
                const selected = availabilityEmailRecipients[target.id] ?? emails;
                return <fieldset key={target.id} disabled={sendingAvailability}>
                  <legend>{target.name}</legend>
                  {emails.length ? <>
                    {emails.map((email) => <label key={email}><input type="checkbox" checked={selected.includes(email)} onChange={(event) => setAvailabilityEmailRecipients((current) => ({ ...current, [target.id]: event.target.checked ? [...selected, email] : selected.filter((item) => item !== email) }))} />{email}</label>)}
                  </> : <p>Aucune adresse — à ajouter dans « Clients ».</p>}
                </fieldset>;
              })}
            </div>
            <div className="availability-message-editor">
              <label>
                Message pour le client
                <textarea maxLength="2000" rows="3" placeholder="Votre message…" value={availabilityMessage} onChange={(event) => { setAvailabilityMessage(event.target.value); setAvailabilityDirty(true); setAvailabilityReadyToSend(false); }} />
              </label>
            </div>
            <div className="availability-actions">
              <button className="ghost" type="button" onClick={() => {
                setAllocationDraft(Object.fromEntries(
                  availabilityProducts.map((product) => [product.id, Number(product.stock) > 0 ? String(product.stock) : ""])
                ));
                setAllocationVisibilityDraft(Object.fromEntries(
                  availabilityProducts.map((product) => [product.id, Boolean(product.active)])
                ));
                setAvailabilityDirty(true);
                setAvailabilityReadyToSend(false);
              }}>Utiliser les disponibilités générales</button>
              <button className="ghost" type="button" onClick={() => {
                setAllocationVisibilityDraft(Object.fromEntries(availabilityProducts.map((product) => [product.id, true])));
                setAvailabilityDirty(true);
                setAvailabilityReadyToSend(false);
              }}>Tout rendre visible</button>
              <button className="ghost" type="button" onClick={() => {
                setAllocationVisibilityDraft(Object.fromEntries(availabilityProducts.map((product) => [product.id, false])));
                setAvailabilityDirty(true);
                setAvailabilityReadyToSend(false);
              }}>Tout masquer</button>
            </div>
            <div className="availability-category-navigation">
              <div className="catalog-tabs availability-category-tabs" role="group" aria-label="Filtrer les disponibilités par catégorie">
                <button type="button" className={selectedAvailabilityCategory === "__all__" ? "active" : ""} aria-pressed={selectedAvailabilityCategory === "__all__"} onClick={() => setAvailabilityCategory("__all__")}>Toutes les catégories<span>{availabilityProducts.length}</span></button>
                {availabilityCategories.map(([category, count]) => <button type="button" key={category} className={selectedAvailabilityCategory === category ? "active" : ""} aria-pressed={selectedAvailabilityCategory === category} onClick={() => setAvailabilityCategory(category)}>{category}<span>{count}</span></button>)}
              </div>
              <label className="compact-label availability-category-select">
                Catégorie
                <select value={selectedAvailabilityCategory} onChange={(event) => setAvailabilityCategory(event.target.value)}>
                  <option value="__all__">Toutes les catégories ({availabilityProducts.length})</option>
                  {availabilityCategories.map(([category, count]) => <option key={category} value={category}>{category} ({count})</option>)}
                </select>
              </label>
            </div>
            <div className="availability-groups">
              {Object.entries([...availabilityProducts].sort((productA, productB) =>
                productA.name.localeCompare(productB.name, "fr", { sensitivity: "base", numeric: true })
              ).reduce((groups, product) => {
                (groups[product.category || "Autres"] ||= []).push(product);
                return groups;
              }, {})).filter(([category]) => selectedAvailabilityCategory === "__all__" || category === selectedAvailabilityCategory).map(([category, categoryProducts]) => (
                <section className="availability-group" key={category}>
                  <h3>{category}</h3>
                  {categoryProducts.map((product) => {
                    const ordered = Number(orderedByProduct[product.id] || 0);
                    const isSaved = savedAllocationProductIds.includes(product.id);
                    const isVisible = Boolean(allocationVisibilityDraft[product.id]);
                    return (
                      <div className={`availability-row ${isSaved ? "saved" : ""} ${isVisible ? "" : "hidden-product"}`} key={product.id}>
                        <span>
                          <strong>{product.name}</strong>
                          <small className="availability-price">{currency.format(Number(product.price || 0))} / {unitLabel(product.unit)}</small>
                          <small className="availability-ordered">{ordered ? `${formatNumber(ordered)} ${unitLabel(product.unit)} déjà commandé` : "Aucune commande"}</small>
                        </span>
                        <input
                          type="number"
                          min="0"
                          step={product.unit === "kg" ? "0.5" : "1"}
                          value={allocationDraft[product.id] ?? ""}
                          onChange={(event) => {
                            setAllocationDraft((current) => ({ ...current, [product.id]: event.target.value }));
                            setAvailabilityDirty(true);
                            setAvailabilityReadyToSend(false);
                          }}
                          placeholder="À volonté"
                          aria-label={`Limite pour ${product.name}`}
                        />
                        <strong>{unitLabel(product.unit)}</strong>
                        <label className="availability-visible">
                          <input
                            type="checkbox"
                            checked={isVisible}
                            onChange={(event) => {
                              setAllocationVisibilityDraft((current) => ({
                                ...current,
                                [product.id]: event.target.checked
                              }));
                              setAvailabilityDirty(true);
                              setAvailabilityReadyToSend(false);
                            }}
                          />
                          Visible
                        </label>
                      </div>
                    );
                  })}
                </section>
              ))}
            </div>
          </>
        )}
      </section>

      <section className={`panel no-print admin-workspace ${adminView === "clients" ? "active" : ""}`}>
        <div className="section-heading">
          <div>
            <button
              className="section-toggle clients-toggle"
              type="button"
              aria-expanded={clientsOpen}
              onClick={() => setClientsOpen((current) => !current)}
            >
              <h2>Clients</h2>
              <span className="clients-toggle-label">{clientsOpen ? "Masquer" : "Afficher"}</span>
              <svg className={`clients-chevron ${clientsOpen ? "open" : ""}`} viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
            <p className="section-note">
              {partners.filter((partner) => !partner.email).length} email client manquant
            </p>
          </div>
          <button className="primary" type="button" disabled={!dirtyPartnerIds.length || savingPartners} onClick={savePartnerChanges}>
            {savingPartners ? "Enregistrement..." : `Enregistrer les clients${dirtyPartnerIds.length ? ` (${dirtyPartnerIds.length})` : ""}`}
          </button>
        </div>
        {clientsOpen && (
          <>
            <div className="partner-add-form">
              <input value={newPartner.name} onChange={(event) => setNewPartner((current) => ({ ...current, name: event.target.value }))} placeholder="Nom du client" />
              <input value={newPartner.id} onChange={(event) => setNewPartner((current) => ({ ...current, id: event.target.value }))} placeholder="Identifiant" />
              <input value={newPartner.code} onChange={(event) => setNewPartner((current) => ({ ...current, code: event.target.value }))} placeholder="Code client" />
              <PartnerEmailsEditor value={newPartner.email} onChange={(email) => setNewPartner((current) => ({ ...current, email }))} label="E-mails du nouveau client" />
              <select value={newPartner.priceListId || selectedPriceListId} onChange={(event) => setNewPartner((current) => ({ ...current, priceListId: event.target.value }))}>
                {priceLists.map((priceList) => (
                  <option key={priceList.id} value={priceList.id}>{priceList.name}</option>
                ))}
              </select>
              <label className="toggle">
                <input type="checkbox" checked={newPartner.active} onChange={(event) => setNewPartner((current) => ({ ...current, active: event.target.checked }))} />
                Actif
              </label>
              <button className="ghost" type="button" onClick={addPartnerDraft}>Ajouter un client</button>
            </div>
            <div className="partner-editor partner-editor-header">
              <span>Nom du client</span>
              <span>Identifiant</span>
              <span>Code</span>
              <span>Email</span>
              <span>Tarif</span>
              <span>Actif</span>
              <span>Action</span>
            </div>
            <div className="admin-partners">
              {partners.map((partner) => (
                <PartnerEditor
                  key={partner.originalId || partner.id}
                  partner={partner}
                  priceLists={priceLists}
                  onChange={(nextPartner) => updatePartnerDraft(partner.originalId || partner.id, nextPartner)}
                  onDelete={() => deletePartnerAccount(partner)}
                />
              ))}
            </div>
          </>
        )}
      </section>

      <section className={`panel no-print admin-workspace catalog-workspace ${adminView === "catalog" ? "active" : ""}`}>
        <div className="section-heading">
          <div>
            <h2>Catalogue</h2>
            <div className="managed-select">
              <label className="compact-label">
                Grille tarifaire
                <select
                  value={selectedPriceListId}
                  disabled={savingCatalog || adminLoading || catalogPendingCount > 0}
                  onChange={(event) => {
                    const nextValue = event.target.value;
                    if (!confirmDiscardAdminDrafts()) { event.target.value = selectedPriceListId; return; }
                    setPriceListActionsOpen(false);
                    loadAdminData(password, nextValue);
                  }}
                >
                  {priceLists.map((priceList) => (
                    <option key={priceList.id} value={priceList.id}>{priceList.name}</option>
                  ))}
                </select>
              </label>
              <button className="more-actions-button" type="button" aria-label="Actions sur la grille tarifaire" onClick={() => setPriceListActionsOpen((open) => !open)}>⋯</button>
              {priceListActionsOpen && (
                <div className="management-menu">
                  <button type="button" onClick={renameSelectedPriceList}>Renommer</button>
                  <button className="danger-text" type="button" onClick={deleteSelectedPriceList}>Supprimer</button>
                </div>
              )}
            </div>
            <form className="new-price-list-form" onSubmit={addPriceList}>
              <label>
                Nouvelle grille
                <span>
                  <input
                    value={newPriceListName}
                    onChange={(event) => setNewPriceListName(event.target.value)}
                    placeholder="Nom de la grille"
                  />
                  <button className="ghost" type="submit" disabled={savingPriceList}>
                    {savingPriceList ? "Création..." : "Créer la grille"}
                  </button>
                </span>
              </label>
            </form>
          </div>
        </div>
        <div className="product-editor product-editor-header">
          <span>Dénomination</span>
          <span>Type</span>
          <span>Unité</span>
          <span>Prix</span>
          <span>Volume disponible</span>
          <span>Dans la grille</span>
          <span>Action</span>
        </div>
        <div className="catalog-navigation">
          <div className="catalog-tabs" role="tablist" aria-label="Catégories du catalogue">
            {catalogGroups.map(([category, categoryProducts]) => <button type="button" role="tab" aria-selected={effectiveCatalogCategory === category} className={effectiveCatalogCategory === category ? "active" : ""} key={category} onClick={() => setCatalogCategory(category)}>{category}<span>{categoryProducts.length}</span></button>)}
            <button type="button" role="tab" aria-selected={effectiveCatalogCategory === "__all__"} className={effectiveCatalogCategory === "__all__" ? "active" : ""} onClick={() => setCatalogCategory("__all__")}>Tous les produits<span>{products.length}</span></button>
          </div>
          <input className="catalog-search" type="search" value={catalogSearch} onChange={(event) => setCatalogSearch(event.target.value)} placeholder="Rechercher un produit" aria-label="Rechercher un produit dans le catalogue" />
        </div>
        {catalogSearch && <p className="catalog-search-result">{filteredCatalogGroups.reduce((sum, [, categoryProducts]) => sum + categoryProducts.length, 0)} produit(s) trouvé(s)</p>}
        <div className="catalog-groups catalog-groups-desktop">
          {filteredCatalogGroups.filter(([category]) => catalogSearch || effectiveCatalogCategory === "__all__" || category === effectiveCatalogCategory).map(([category, categoryProducts]) => (
            <section className="catalog-admin-group" key={category}>
              <h3>{category}<span>{categoryProducts.length} produit{categoryProducts.length > 1 ? "s" : ""}</span></h3>
              <div className="admin-products">
                {categoryProducts.map((product) => (
                  <ProductEditor
                    key={product.id}
                    product={product}
                    categories={categoryOptions}
                    onChange={(nextProduct) => updateProductDraft(product.id, nextProduct)}
                    onToggleListed={(listed) => toggleProductInPriceList(product, listed)}
                    disabled={savingCatalog || adminLoading || catalogPendingCount > 0}
                    onDelete={() => deleteCatalogProduct(product)}
                  />
                ))}
              </div>
            </section>
          ))}
          {!filteredCatalogGroups.length && <p className="catalog-empty">Aucun produit ne correspond à cette recherche.</p>}
        </div>
        <div className="catalog-groups catalog-groups-mobile">
          {filteredCatalogGroups.map(([category, categoryProducts]) => {
            const open = Boolean(catalogSearch) || Boolean(mobileCatalogOpen[category]);
            return <section className={`catalog-admin-group ${open ? "open" : ""}`} key={category}>
              <button className="section-toggle catalog-accordion-button" type="button" aria-expanded={open} onClick={() => setMobileCatalogOpen((current) => ({ ...current, [category]: !current[category] }))}>
                <strong>{category}</strong>
                <span className="clients-toggle-label">{categoryProducts.length} produit{categoryProducts.length > 1 ? "s" : ""}</span>
                <svg className={`clients-chevron ${open ? "open" : ""}`} viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
              </button>
              {open && <div className="admin-products">
                {categoryProducts.map((product) => <ProductEditor key={product.id} product={product} categories={categoryOptions} onChange={(nextProduct) => updateProductDraft(product.id, nextProduct)} onToggleListed={(listed) => toggleProductInPriceList(product, listed)} onDelete={() => deleteCatalogProduct(product)} disabled={savingCatalog || adminLoading || catalogPendingCount > 0} />)}
              </div>}
            </section>;
          })}
          {!filteredCatalogGroups.length && <p className="catalog-empty">Aucun produit ne correspond à cette recherche.</p>}
        </div>
        <aside className="admin-savebar">
          <div>
            <strong>Catalogue</strong>
            <span>{dirtyProductIds.length ? `${dirtyProductIds.length} modification${dirtyProductIds.length > 1 ? "s" : ""} en attente` : "Aucune modification en attente"}</span>
          </div>
          <button className="primary" type="button" disabled={!canSaveCatalog({ dirtyCount: dirtyProductIds.length, saving: savingCatalog, pendingCount: catalogPendingCount, loading: adminLoading })} onClick={saveCatalogChanges}>
            {savingCatalog || catalogPendingCount > 0 ? "Enregistrement..." : adminLoading ? "Actualisation..." : "Enregistrer le catalogue"}
          </button>
        </aside>
      </section>

      <section className={`panel no-print admin-workspace catalog-workspace ${adminView === "catalog" ? "active" : ""}`}>
        <h2>Ajouter un produit</h2>
        <form className="new-category-form" onSubmit={addCustomCategory}>
          <label>
            Nouvelle catégorie
            <span>
              <input
                value={newCategoryName}
                onChange={(event) => setNewCategoryName(event.target.value)}
                placeholder="Nom de la catégorie"
              />
              <button className="ghost" type="submit">Créer la catégorie</button>
            </span>
          </label>
        </form>
        <div className="managed-category">
          <span>Catégorie : <strong>{draft.category}</strong></span>
          <button className="more-actions-button" type="button" aria-label="Actions sur la catégorie" onClick={() => setCategoryActionsOpen((open) => !open)}>⋯</button>
          {categoryActionsOpen && (
            <div className="management-menu">
              <button type="button" onClick={renameSelectedCategory}>Renommer</button>
              <button className="danger-text" type="button" onClick={deleteSelectedCategory}>Supprimer</button>
            </div>
          )}
        </div>
        <ProductForm
          value={draft}
          categories={categoryOptions}
          onChange={setDraft}
          onSubmit={() => saveProduct(draft)}
        />
      </section>
    </main>
  );
}

function SiteOrdersNotice({ snapshot, showReviews = false }) {
  const { status, reviews, groups } = snapshot;
  if (status !== "unavailable" && !reviews.length) return null;
  return <div className="notice" role="status">
    {status === "unavailable" && <p>{groups.length
      ? "Lecture du site indisponible. Les dernières quantités reçues sont affichées et peuvent avoir changé."
      : "Lecture du site indisponible. Les totaux n’incluent actuellement aucune commande du site."}</p>}
    {reviews.length > 0 && <p>{reviews.length} commande{reviews.length > 1 ? "s" : ""} du site à vérifier, en attente d’ajout aux totaux.</p>}
    {showReviews && reviews.length > 0 && <ul>{reviews.map((order, index) => <li key={`${order.reference}:${index}`}>{order.reference} · {order.issues.join(", ")}</li>)}</ul>}
  </div>;
}

function MatrixViewport({ fullscreen, onClose, error, onCloseError, children }) {
  const dialogRef = useRef(null);
  const scrollRef = useRef(null);
  const inlineScroll = useRef(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const scroll = scrollRef.current;
    if (fullscreen && !dialog.matches(":modal")) {
      inlineScroll.current = { left: scroll.scrollLeft, top: scroll.scrollTop };
      dialog.close();
      dialog.showModal();
      scroll.scrollTo(inlineScroll.current);
    } else if (!fullscreen && dialog.matches(":modal")) {
      dialog.close();
      dialog.show();
      scroll.scrollTo(inlineScroll.current);
      dialog.closest(".client-order-matrix-section")?.querySelector(".matrix-fullscreen-open")?.focus({ preventScroll: true });
    }
  }, [fullscreen]);

  return <dialog ref={dialogRef} open className="matrix-viewport" aria-label="Quantités par client"
    role={fullscreen ? undefined : "presentation"}
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <div className="matrix-fullscreen-bar no-print" hidden={!fullscreen}>
      <strong>Quantités par client</strong>
      <button className="ghost" type="button" onClick={onClose}>Revenir à la page</button>
    </div>
    <div ref={scrollRef} className="client-order-matrix-wrap">{children}</div>
    {error && <PreparationError message={error} onClose={onCloseError} />}
  </dialog>;
}

function PreparationError({ message, onClose }) {
  return <div className="admin-error-overlay" role="presentation">
    <section className="admin-error-dialog" role="alertdialog" aria-modal="true" aria-labelledby="preparation-error-title">
      <button type="button" aria-label="Fermer le message d’erreur" onClick={onClose}>×</button>
      <strong id="preparation-error-title">La validation n’a pas été enregistrée</strong>
      <p>{message}</p>
    </section>
  </div>;
}

function ProductEditor({ product, categories, onChange, onToggleListed, onDelete, disabled = false }) {
  const [updatingListed, setUpdatingListed] = useState(false);
  async function handleToggle(listed) {
    setUpdatingListed(true);
    try {
      await onToggleListed(listed);
    } finally {
      setUpdatingListed(false);
    }
  }
  return <ProductForm value={product} categories={categories} onChange={onChange} onToggleListed={handleToggle} updatingListed={updatingListed} onDelete={onDelete} disabled={disabled} showSubmit={false} />;
}

function PartnerEditor({ partner, priceLists, onChange, onDelete }) {
  function patch(field, nextValue) {
    onChange({ ...partner, [field]: nextValue });
  }

  return (
    <div className={`partner-editor ${partner.email ? "" : "missing-email"}`}>
      <input value={partner.name} onChange={(event) => patch("name", event.target.value)} placeholder="Nom du client" />
      <input value={partner.id} onChange={(event) => patch("id", event.target.value.trim())} placeholder="Identifiant" />
      <input value={partner.code} onChange={(event) => patch("code", event.target.value.trim())} placeholder="Code client" />
      <PartnerEmailsEditor value={partner.email || ""} onChange={(email) => patch("email", email)} label={`E-mails de ${partner.name}`} />
      <select value={partner.priceListId} onChange={(event) => patch("priceListId", event.target.value)}>
        {priceLists.map((priceList) => (
          <option key={priceList.id} value={priceList.id}>{priceList.name}</option>
        ))}
      </select>
      <label className="toggle">
        <input type="checkbox" checked={partner.active} onChange={(event) => patch("active", event.target.checked)} />
        Actif
      </label>
      <button className="danger" type="button" onClick={onDelete}>Supprimer</button>
    </div>
  );
}

function ProductForm({ value, categories, onChange, onSubmit, onToggleListed, updatingListed = false, onDelete, disabled = false, showSubmit = true }) {
  function patch(field, nextValue) {
    onChange({ ...value, [field]: nextValue });
  }

  return (
    <div className="product-editor">
      <label className="product-field product-name-field">
        <span>Produit</span>
        <input disabled={disabled} value={value.name} onChange={(event) => patch("name", event.target.value)} placeholder="Nom" />
        {value.name.trim().toLocaleLowerCase("fr") === "laitue" && <small className="product-unit-hint">{value.unit === "kg" ? "AU KG" : "À LA PIÈCE"}</small>}
      </label>
      <label className="product-field product-category-field">
        <span>Catégorie</span>
        <select disabled={disabled} value={value.category} onChange={(event) => patch("category", event.target.value)}>
          {categories.map((category) => <option key={category}>{category}</option>)}
        </select>
      </label>
      <label className="product-field product-unit-field">
        <span>Unité</span>
        <select disabled={disabled} value={value.unit} onChange={(event) => patch("unit", event.target.value)}>
          <option value="kg">kg</option>
          <option value="piece">pièce</option>
          <option value="unite">unité</option>
          <option value="carton">carton</option>
        </select>
      </label>
      <label className="product-field product-price-field">
        <span>Prix</span>
        <span className="input-with-suffix">
          <input
            type="number"
            disabled={disabled}
            min="0"
            step="0.01"
            value={value.price === 0 ? "" : (value.price ?? "")}
            onFocus={(event) => event.target.select()}
            onChange={(event) => patch("price", event.target.value)}
            placeholder="0"
          />
          <strong>€</strong>
        </span>
      </label>
      <label className="product-field product-stock-field">
        <span>Disponible</span>
        <span className="input-with-suffix">
          <input type="number" disabled={disabled} step="0.01" value={value.stock} onChange={(event) => patch("stock", Number(event.target.value))} placeholder="0" />
          <strong>{unitLabel(value.unit)}</strong>
        </span>
      </label>
      <label className="toggle product-visible-field" aria-busy={updatingListed}>
        <input type="checkbox" aria-label={`Inclure ${value.name || "ce produit"} dans la grille tarifaire`} disabled={disabled || updatingListed} checked={value.listed !== false} onChange={(event) => onToggleListed ? onToggleListed(event.target.checked) : patch("listed", event.target.checked)} />
      </label>
      {onDelete && <button className="danger product-action-field" type="button" disabled={disabled} onClick={onDelete}>Supprimer</button>}
      {showSubmit && <button className="primary product-action-field" type="button" onClick={onSubmit}>Enregistrer</button>}
    </div>
  );
}

function formatDate(value) {
  return value ? new Intl.DateTimeFormat("fr-FR", { dateStyle: "full" }).format(new Date(`${value}T12:00:00`)) : "";
}

function formatNumber(value, maximumFractionDigits = 2) {
  return new Intl.NumberFormat("fr-FR", { maximumFractionDigits }).format(value);
}

function formatSaladCrateTotal(rows) {
  const counts = countSaladCratesByType(rows);
  return ["rouge", "verte"].map((type) => {
    const crateCount = counts[type];
    if (!crateCount) return null;
    return `${crateCount} caisse${crateCount === 1 ? "" : "s"} ${type}${crateCount === 1 ? "" : "s"}`;
  }).filter(Boolean).join(" · ");
}

function unitLabel(unit) {
  return ({ kg: "kg", piece: "pièce", unite: "unité", carton: "carton" })[unit] || unit;
}
