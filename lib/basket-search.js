function normalizeBasketSearch(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
function getBasketSuggestions(products, query, limit = 8) {
  const search = normalizeBasketSearch(query);
  if (!search) return [];
  const tokens = search.split(" ");
  return products.map((product) => {
    const name = normalizeBasketSearch(product.name);
    let aliases = name;
    if (/\bpdt\b|pomme[s]? de terre/.test(name)) aliases += " patate patates pomme pommes de terre";
    if (/laitue|batavia|mesclun|mesclum|salade/.test(name)) aliases += " salade salades";
    if (/blette|bette/.test(name)) aliases += " bette blette";
    const words = aliases.split(" ");
    const match = tokens.every((token) => words.some((word) => word.startsWith(token)));
    return { product, score: name.startsWith(search) ? 0 : match ? 1 : 9 };
  }).filter((entry) => entry.score < 9).sort((a, b) => a.score - b.score || a.product.name.localeCompare(b.product.name, "fr")).slice(0, limit).map((entry) => entry.product);
}
module.exports = { normalizeBasketSearch, getBasketSuggestions };
