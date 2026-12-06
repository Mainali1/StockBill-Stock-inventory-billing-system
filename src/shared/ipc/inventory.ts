import type { ProductStatus } from "./common";

export interface ProductDto {
  id: number;
  name: string;
  code: string | null;
  category: string;
  supplierId: number | null;
  supplierName: string | null;
  cost: number;
  price: number;
  quantity: number;
  reorderLevel: number;
  batchNo?: string | null;
  expiryDate?: string | null;
  status: ProductStatus;
}

export interface ProductInput {
  id?: number;
  name: string;
  code: string | null;
  category: string;
  supplierId: number | null;
  cost: number;
  price: number;
  quantity: number;
  reorderLevel: number;
  batchNo?: string | null;
  expiryDate?: string | null;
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

export interface InventoryCsvRowInput {
  name: string;
  code: string | null;
  category: string;
  cost: number;
  price: number;
  quantity: number;
  reorderLevel: number;
}

export interface InventoryChannels {
  "inventory:list": {
    in: { search?: string; category?: string | null; lowOnly?: boolean; expiringOnly?: boolean };
    out: ProductDto[];
  };
  "inventory:categories": { in: void; out: string[] };
  "inventory:save": { in: ProductInput; out: { product: ProductDto; warnings: string[] } };
  "inventory:delete": { in: { id: number }; out: { result: "deleted" | "archived" } };
  "inventory:adjustStock": {
    in: { productId: number; delta: number; reason: StockAdjustmentReason; note?: string | null };
    out: { product: ProductDto; adjustment: StockAdjustmentDto };
  };
  "inventory:adjustments": { in: { productId?: number }; out: StockAdjustmentDto[] };
  "inventory:importCsv": {
    in: { rows: InventoryCsvRowInput[] };
    out: { created: number; updated: number };
  };
}
