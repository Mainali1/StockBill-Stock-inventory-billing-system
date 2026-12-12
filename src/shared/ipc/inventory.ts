import type { ProductStatus } from "./common";

export type StockAlertLevel = "OUT" | "LOW" | "NEARING" | "OK";
export type StockAlertFilter = "all" | "alerts" | "out" | "low" | "nearing";

export interface InventoryAlertSummaryDto {
  outCount: number;
  lowCount: number;
  nearingCount: number;
  totalAlerts: number;
}

export interface ProductDto {
  id: number;
  name: string;
  code: string | null;
  category: string;
  supplierId: number | null;
  supplierName: string | null;
  supplierIds?: number[];
  supplierNames?: string[];
  cost: number;
  price: number;
  quantity: number;
  reorderLevel: number;
  batchNo?: string | null;
  expiryDate?: string | null;
  unit?: string;
  status: ProductStatus;
  alertLevel?: StockAlertLevel;
  nearingThreshold?: number;
}

export interface ProductInput {
  id?: number;
  name: string;
  code: string | null;
  category: string;
  supplierId: number | null;
  supplierIds?: number[];
  cost: number;
  price: number;
  quantity: number;
  reorderLevel: number;
  batchNo?: string | null;
  expiryDate?: string | null;
  unit?: string;
}

export type StockAdjustmentReason = "DAMAGED" | "EXPIRED" | "RETURN" | "COUNT_CORRECTION";

export interface StockAdjustmentDto {
  id: number;
  productId: number;
  productName: string;
  delta: number;
  reason: StockAdjustmentReason;
  note: string | null;
  createdAt: string;
}

export type StockMovementType = "PURCHASE" | "SALE" | "RETURN" | "ADJUSTMENT";

export interface StockMovementDto {
  id: string;
  type: StockMovementType;
  delta: number;
  unitCostOrPrice: number | null;
  reference: string;
  note: string | null;
  occurredAt: string;
}

export interface InventoryCsvRowInput {
  name: string;
  code: string | null;
  category: string;
  cost: number;
  price: number;
  quantity: number;
  reorderLevel: number;
  unit?: string;
  supplierId?: number | null;
  supplierName?: string | null;
}

export interface StocktakeEntryInput {
  productId: number;
  countedQty: number;
}

export interface StocktakeResultDto {
  adjustedCount: number;
  unchangedCount: number;
  adjustments: StockAdjustmentDto[];
  products: ProductDto[];
}

export interface InventoryChannels {
  "inventory:list": {
    in: {
      search?: string;
      category?: string | null;
      supplierId?: number | null;
      lowOnly?: boolean;
      expiringOnly?: boolean;
      stockAlert?: StockAlertFilter;
    };
    out: ProductDto[];
  };
  "inventory:alertSummary": { in: void; out: InventoryAlertSummaryDto };
  "inventory:categories": { in: void; out: string[] };
  "inventory:save": { in: ProductInput; out: { product: ProductDto; warnings: string[] } };
  "inventory:delete": { in: { id: number }; out: { result: "deleted" | "archived" } };
  "inventory:adjustStock": {
    in: { productId: number; delta: number; reason: StockAdjustmentReason; note?: string | null };
    out: { product: ProductDto; adjustment: StockAdjustmentDto };
  };
  "inventory:applyStocktake": {
    in: { entries: StocktakeEntryInput[]; note?: string | null };
    out: StocktakeResultDto;
  };
  "inventory:adjustments": { in: { productId?: number }; out: StockAdjustmentDto[] };
  "inventory:movements": { in: { productId: number }; out: StockMovementDto[] };
  "inventory:importCsv": {
    in: { rows: InventoryCsvRowInput[]; defaultSupplierId?: number | null };
    out: { created: number; updated: number };
  };
}
