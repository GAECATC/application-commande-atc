function getBasketUnitPrice(basket, products = []) {
  return basket.items.reduce((sum, item) => {
    const price = basket.source === "file" ? item.unitPrice : products.find((p) => p.id === item.productId)?.price ?? item.unitPrice ?? 0;
    return sum + Number(item.quantity) * Number(price);
  }, 0);
}
module.exports = { getBasketUnitPrice };
