export function prepareSellerOrders(items, products, connectedAccounts, feeBps) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 50) throw new Error('CART_INVALID');
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > 3000) throw new Error('FEE_INVALID');

  const productMap = new Map(products.map(product => [String(product.id), product]));
  const accountMap = new Map(connectedAccounts.map(account => [String(account.userId), account]));
  const quantities = new Map();
  for (const item of items) {
    const id = String(item?.id || '');
    const quantity = Number(item?.quantity);
    if (!id || !Number.isInteger(quantity) || quantity < 1 || quantity > 10) throw new Error('CART_INVALID');
    quantities.set(id, (quantities.get(id) || 0) + quantity);
  }

  const groups = new Map();
  for (const [id, quantity] of quantities) {
    const product = productMap.get(id);
    if (!product || !product.sellerUserId || !product.deliveryUrl) throw new Error('PRODUCT_NOT_PURCHASABLE');
    if (String(product.owner ?? product.ownerId ?? '') !== String(product.sellerUserId)) throw new Error('PRODUCT_NOT_PURCHASABLE');
    if (product.deliveryUrl.length > 2048 || new URL(product.deliveryUrl).protocol !== 'https:') throw new Error('PRODUCT_DELIVERY_INVALID');
    if (!product.multi && quantity !== 1) throw new Error('QUANTITY_INVALID');
    if (product.multi && quantity > Number(product.max || 1)) throw new Error('QUANTITY_INVALID');

    const account = accountMap.get(String(product.sellerUserId));
    if (!account || !account.chargesEnabled || !account.payoutsEnabled || !account.detailsSubmitted) throw new Error('SELLER_NOT_READY');

    const unitAmount = Math.round(Number(product.pr) * 100);
    if (!Number.isSafeInteger(unitAmount) || unitAmount < 50 || unitAmount > 1_000_000) throw new Error('PRODUCT_PRICE_INVALID');
    const group = groups.get(product.sellerUserId) || {
      sellerId: String(product.sellerUserId),
      sellerName: String(product.o || 'Продавец').slice(0, 60),
      stripeAccountId: account.stripeAccountId,
      currency: 'usd',
      items: [],
      totalCents: 0,
    };
    const lineTotal = unitAmount * quantity;
    if (!Number.isSafeInteger(lineTotal) || group.totalCents + lineTotal > 100_000_000) throw new Error('ORDER_TOTAL_INVALID');
    group.items.push({
      productId: id,
      name: String(product.n || '').slice(0, 100),
      unitAmountCents: unitAmount,
      quantity,
      deliveryUrl: product.deliveryUrl,
    });
    group.totalCents += lineTotal;
    groups.set(product.sellerUserId, group);
  }

  return [...groups.values()].map(group => ({
    ...group,
    applicationFeeCents: Math.round(group.totalCents * feeBps / 10_000),
  }));
}
