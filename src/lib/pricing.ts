export type SaleChannel = "retail" | "wholesale";

export interface PricedProduct {
  selling_price: number;
  wholesale_price?: number | null;
}

/**
 * Price a product for a sale channel. Wholesale falls back to the retail
 * selling price when no dedicated wholesale price is configured (POLICY:
 * per-customer/volume tiers are not implemented).
 */
export function effectivePrice(product: PricedProduct, channel: SaleChannel): number {
  if (channel === "wholesale") {
    const w = Number(product.wholesale_price);
    return Number.isFinite(w) && product.wholesale_price != null ? w : Number(product.selling_price ?? 0);
  }
  return Number(product.selling_price ?? 0);
}

/** True when the product has a dedicated wholesale price distinct from retail. */
export function hasWholesalePrice(product: PricedProduct): boolean {
  return product.wholesale_price != null && Number(product.wholesale_price) !== Number(product.selling_price);
}
