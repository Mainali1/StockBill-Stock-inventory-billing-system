const FRACTIONAL_UNIT_SET = new Set(["kg", "g", "L", "l", "ml", "ltr", "liter", "litre"]);

export function isFractionalUnit(unit?: string | null): boolean {
  const normalized = (unit ?? "pcs").trim();
  return FRACTIONAL_UNIT_SET.has(normalized) || FRACTIONAL_UNIT_SET.has(normalized.toLowerCase());
}

export function roundQty(qty: number): number {
  return Math.round(qty * 1000) / 1000;
}

export function isValidUnitQty(
  qty: number,
  unit?: string | null,
  opts?: { min?: number; positive?: boolean },
): boolean {
  if (typeof qty !== "number" || !Number.isFinite(qty)) {
    return false;
  }
  if (opts?.positive) {
    if (qty <= 0) return false;
  } else if (qty < (opts?.min ?? 0)) {
    return false;
  }
  if (isFractionalUnit(unit)) {
    return Math.abs(qty - roundQty(qty)) < 1e-9;
  }
  return Number.isInteger(qty);
}

export function formatQty(qty: number, unit?: string | null): string {
  const rounded = roundQty(qty);
  if (!isFractionalUnit(unit) && Math.abs(rounded - Math.round(rounded)) < 1e-9) {
    return String(Math.round(rounded));
  }
  return Number(rounded.toFixed(3)).toString();
}

export function lineAmount(qty: number, unitPriceOrCost: number): number {
  return Math.round(qty * unitPriceOrCost);
}
