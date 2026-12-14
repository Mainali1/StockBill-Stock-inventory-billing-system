/**
 * Pure money formatting helpers for the renderer.
 * Keeps the renderer independent of src/main.
 */

export function paisaToRupeesString(paisa: number): string {
  const isNegative = paisa < 0;
  const abs = Math.abs(paisa);
  const rupees = Math.floor(abs / 100);
  const remainder = abs % 100;
  const formatted = `${rupees}.${remainder.toString().padStart(2, "0")}`;
  return isNegative ? `-${formatted}` : formatted;
}

export function rupeesToPaisa(input: string | number): number {
  if (typeof input === "number") {
    if (!Number.isFinite(input) || input < 0) {
      throw new Error("Enter an amount of 0 or more, with at most 2 decimals.");
    }
    input = input.toString();
  }

  const cleaned = input.trim().replace(/,/g, "");
  if (cleaned.length === 0) {
    throw new Error("Enter an amount of 0 or more, with at most 2 decimals.");
  }

  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new Error("Enter an amount of 0 or more, with at most 2 decimals.");
  }

  const parts = cleaned.split(".");
  const rupeePart = parts[0] ?? "0";
  const paisaPart = parts[1] ?? "";
  const rupees = parseInt(rupeePart, 10);
  const paisa = parseInt(paisaPart.padEnd(2, "0"), 10);

  return rupees * 100 + paisa;
}

export type NumberLocale = "en-IN" | "en-US";

export interface MoneyFormatConfig {
  currencySymbol: string;
  numberLocale: NumberLocale;
  taxLabel: string;
  taxIdLabel: string;
}

const DEFAULT_MONEY_CONFIG: MoneyFormatConfig = {
  currencySymbol: "Rs.",
  numberLocale: "en-IN",
  taxLabel: "VAT",
  taxIdLabel: "PAN / VAT No.",
};

let activeConfig: MoneyFormatConfig = { ...DEFAULT_MONEY_CONFIG };

export function setMoneyFormatConfig(partial: Partial<MoneyFormatConfig>): void {
  const nextSymbol = partial.currencySymbol?.trim();
  const nextLocale = partial.numberLocale === "en-US" || partial.numberLocale === "en-IN"
    ? partial.numberLocale
    : undefined;
  const nextTaxLabel = partial.taxLabel?.trim();
  const nextTaxIdLabel = partial.taxIdLabel?.trim();
  activeConfig = {
    currencySymbol: nextSymbol || activeConfig.currencySymbol,
    numberLocale: nextLocale ?? activeConfig.numberLocale,
    taxLabel: nextTaxLabel || activeConfig.taxLabel,
    taxIdLabel: nextTaxIdLabel || activeConfig.taxIdLabel,
  };
}

export function resetMoneyFormatConfig(): void {
  activeConfig = { ...DEFAULT_MONEY_CONFIG };
}

export function getMoneyFormatConfig(): MoneyFormatConfig {
  return { ...activeConfig };
}

export function getCurrencySymbol(): string {
  return activeConfig.currencySymbol;
}

export function getNumberLocale(): NumberLocale {
  return activeConfig.numberLocale;
}

export function getTaxLabel(): string {
  return activeConfig.taxLabel;
}

export function getTaxIdLabel(): string {
  return activeConfig.taxIdLabel;
}

export function formatTable(paisa: number): string {
  const abs = Math.abs(Math.round(paisa));
  const rupees = abs / 100;
  const formatted = new Intl.NumberFormat(activeConfig.numberLocale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(rupees);
  return paisa < 0 ? `-${formatted}` : formatted;
}

export function formatCard(p: number): string {
  const abs = Math.abs(Math.round(p));
  const hasPaisa = abs % 100 !== 0;
  const rupeesValue = abs / 100;

  const formatter = new Intl.NumberFormat(activeConfig.numberLocale, {
    minimumFractionDigits: hasPaisa ? 2 : 0,
    maximumFractionDigits: hasPaisa ? 2 : 0,
  });

  const formatted = formatter.format(rupeesValue);
  const sign = p < 0 ? "-" : "";
  return `${sign}${activeConfig.currencySymbol} ${formatted}`;
}
