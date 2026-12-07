(function (root) {
  const MARKDOWN_STOCK_LIMIT = 4;
  const MARKDOWN_RATE = 0.15;
  const MARKDOWN_PERCENT = Math.round(MARKDOWN_RATE * 100);

  function roundMoney(value) {
    const amount = Number(value);
    return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
  }

  function isMarkdownStock(stock) {
    const count = Math.max(0, Number(stock) || 0);
    return count > 0 && count < MARKDOWN_STOCK_LIMIT;
  }

  function getUsedTireUnitPrice(listPrice, stock) {
    const price = Number(listPrice);
    if (!Number.isFinite(price) || price <= 0) return null;
    if (!isMarkdownStock(stock)) return roundMoney(price);
    return roundMoney(price * (1 - MARKDOWN_RATE));
  }

  function listedSetCount(stock) {
    const count = Math.max(0, Number(stock) || 0);
    if (!count) return 0;
    return count >= 4 ? 4 : count;
  }

  function unitPriceFromSet(setPrice, stock) {
    const count = listedSetCount(stock);
    const price = Number(setPrice);
    if (!Number.isFinite(price) || price <= 0 || !count) return null;
    return roundMoney(price / count);
  }

  function priceForSetQuantity(setPrice, stock, qty) {
    const price = Number(setPrice);
    const count = Math.max(0, Number(stock) || 0);
    const amount = Math.max(0, Number(qty) || 0);
    if (!Number.isFinite(price) || price <= 0 || !count || !amount) return null;
    if (amount === count) return roundMoney(price);
    return roundMoney((price * amount) / count);
  }

  function moneyAmounts(text) {
    const amounts = [];
    const pattern = /\$\s*(\d+(?:\.\d{1,2})?)|(\d+(?:\.\d{1,2})?)\s*\$/g;
    let match = pattern.exec(String(text || ''));
    while (match) {
      const amount = Number(match[1] || match[2]);
      if (Number.isFinite(amount)) amounts.push(roundMoney(amount));
      match = pattern.exec(String(text || ''));
    }
    return amounts;
  }

  function sameMoney(left, right) {
    return Math.abs(left - right) < 0.02;
  }

  function customerFacingNote(note, prices) {
    const text = String(note || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    const allowed = (Array.isArray(prices) ? prices : [prices])
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0)
      .map((value) => roundMoney(value));
    const amounts = moneyAmounts(text);
    if (!amounts.length) return text;
    if (amounts.every((amount) => allowed.some((price) => sameMoney(price, amount)))) return text;

    return text
      .split(/\s*(?:\||;|\n)\s*|\.\s+|\s+(?=for\s+\d)/i)
      .map((part) => part.trim())
      .filter((part) => {
        const partAmounts = moneyAmounts(part);
        return part && !partAmounts.some((amount) => !allowed.some((price) => sameMoney(price, amount)));
      })
      .map((part) => part.replace(/^[\s,.:;\-–|]+|[\s,.:;\-–|]+$/g, '').trim())
      .filter((part) => part && !/^(for|set|single|each|price|tires?|of)$/i.test(part))
      .join('. ');
  }

  root.EastCordUsedTirePricing = {
    MARKDOWN_STOCK_LIMIT,
    MARKDOWN_RATE,
    MARKDOWN_PERCENT,
    roundMoney,
    isMarkdownStock,
    getUsedTireUnitPrice,
    listedSetCount,
    unitPriceFromSet,
    priceForSetQuantity,
    customerFacingNote,
  };
})(window);
