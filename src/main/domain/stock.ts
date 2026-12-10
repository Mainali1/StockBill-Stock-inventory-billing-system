import type { ProductStatus } from "@shared/ipc/common";
import type { StockAlertLevel } from "@shared/ipc/inventory";

export function productStatus(quantity: number, reorderLevel: number): ProductStatus {
  if (quantity <= 0) {
    return "OUT";
  }
  if (quantity <= reorderLevel) {
    return "LOW";
  }
  return "IN_STOCK";
}

/**
 * Computes the upper stock threshold for the "nearing reorder" warning zone.
 * When reorderLevel is 0, there is no nearing zone. Otherwise it spans 25% above
 * reorderLevel (at least +2 units) so owners get an early heads-up before hitting LOW.
 */
export function nearingReorderUpperBound(reorderLevel: number): number {
  if (!Number.isFinite(reorderLevel) || reorderLevel <= 0) {
    return 0;
  }
  const buffer = Math.max(2, Math.ceil(reorderLevel * 0.25));
  return reorderLevel + buffer;
}

export function isNearingReorder(quantity: number, reorderLevel: number): boolean {
  if (reorderLevel <= 0) return false;
  return quantity > reorderLevel && quantity <= nearingReorderUpperBound(reorderLevel);
}

export function stockAlertLevel(quantity: number, reorderLevel: number): StockAlertLevel {
  if (quantity <= 0) return "OUT";
  if (quantity <= reorderLevel) return "LOW";
  if (isNearingReorder(quantity, reorderLevel)) return "NEARING";
  return "OK";
}
