type DiscoveryPrice = {
  price_type: string | null;
  price_min: number | null;
  price_max: number | null;
  currency: string | null;
};

export function isDiscoveryFree(event: Pick<DiscoveryPrice, "price_type">) {
  const type = event.price_type?.trim().toLowerCase();
  return type === "free" || type === "bezplatne";
}

/** Lowest documented entry price, using PLN as the catalogue's default currency. */
export function discoveryPriceInPln(event: DiscoveryPrice) {
  if (isDiscoveryFree(event)) return 0;
  if (event.price_type?.trim().toLowerCase() === "unknown" || (event.currency && event.currency.trim().toUpperCase() !== "PLN")) return null;
  const price = event.price_min ?? event.price_max;
  return price !== null && Number.isFinite(price) && price >= 0 ? price : null;
}
