import type { ProductStatus } from "@shared/ipc/common";
import type {
  InventoryCsvRowInput,
  ProductDto,
  ProductInput,
  StockAdjustmentReason,
} from "@shared/ipc/inventory";
import { addDays, nowDbDateTime, todayDb } from "../../../main/domain/dates";
import type { MockModule } from "../mockApi";
import { getMockSessionRole, getMockSessionUsername, requireOwnerRole } from "./auth";
import { appendAuditLog, getStore, saveStore, type StoreProduct } from "./store";

function productStatus(quantity: number, reorderLevel: number): ProductStatus {
  if (quantity === 0) return "OUT";
  if (quantity <= reorderLevel) return "LOW";
  return "IN_STOCK";
}

function toDto(p: StoreProduct): ProductDto {
  const store = getStore();
  const sup = p.supplierId ? store.suppliers.find((s) => s.id === p.supplierId) : null;
  return {
    id: p.id,
    name: p.name,
    code: p.code,
    category: p.category,
    supplierId: p.supplierId,
    supplierName: sup ? sup.name : null,
    cost: p.cost,
    price: p.price,
    quantity: p.quantity,
    reorderLevel: p.reorderLevel,
    batchNo: p.batchNo ?? null,
    expiryDate: p.expiryDate ?? null,
    status: productStatus(p.quantity, p.reorderLevel),
  };
}

class MockError extends Error {
  code: string;
  fields?: Record<string, string>;
  constructor(message: string, code: string, fields?: Record<string, string>) {
    super(message);
    this.code = code;
    this.fields = fields;
  }
}

const inventoryMock: MockModule = {
  "inventory:list": (payload: unknown) => {
    const store = getStore();
    const filter = (payload ?? {}) as {
      search?: string;
      category?: string | null;
      lowOnly?: boolean;
      expiringOnly?: boolean;
    };
    let list = store.products.filter((p) => !p.archived);

    if (filter.search && filter.search.trim().length > 0) {
      const q = filter.search.trim().toLowerCase();
      list = list.filter(
        (p) => p.name.toLowerCase().includes(q) || (p.code && p.code.toLowerCase().includes(q)),
      );
    }

    if (filter.category && filter.category.trim().length > 0) {
      const cat = filter.category.trim().toLowerCase();
      list = list.filter((p) => p.category.toLowerCase() === cat);
    }

    if (filter.lowOnly) {
      list = list.filter((p) => p.quantity <= p.reorderLevel);
    }

    if (filter.expiringOnly) {
      const horizon = addDays(todayDb(), 30);
      list = list.filter((p) => Boolean(p.expiryDate && p.expiryDate <= horizon));
    }

    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    const isCashier = getMockSessionRole() === "cashier";
    return list.map((p) => {
      const dto = toDto(p);
      return isCashier ? { ...dto, cost: 0 } : dto;
    });
  },

  "inventory:categories": () => {
    const store = getStore();
    const cats = new Set<string>();
    for (const p of store.products) {
      if (!p.archived) {
        cats.add(p.category);
      }
    }
    return Array.from(cats).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  },

  "inventory:save": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as ProductInput;
    const name = input.name?.trim() ?? "";
    const category = input.category?.trim() ?? "";
    const code = input.code?.trim() || null;
    const batchNo = input.batchNo?.trim() || null;
    const expiryDate = input.expiryDate?.trim() || null;

    if (!name) {
      throw new MockError("Name is required.", "VALIDATION", { name: "Name is required." });
    }
    if (!category) {
      throw new MockError("Category is required.", "VALIDATION", {
        category: "Category is required.",
      });
    }

    if (code) {
      const existing = store.products.find(
        (p) => !p.archived && p.code?.toLowerCase() === code.toLowerCase() && p.id !== input.id,
      );
      if (existing) {
        throw new MockError(`That code is already used by ${existing.name}.`, "CONFLICT", {
          code: `That code is already used by ${existing.name}.`,
        });
      }
    }

    const warnings: string[] = [];
    if (input.price < input.cost) {
      warnings.push("Price is lower than cost. You will lose money on each sale.");
    }

    if (input.id) {
      const idx = store.products.findIndex((p) => p.id === input.id && !p.archived);
      const current = store.products[idx];
      if (idx === -1 || !current) {
        throw new MockError("Product not found.", "NOT_FOUND");
      }
      const updated: StoreProduct = {
        ...current,
        name,
        code,
        category,
        supplierId: input.supplierId ?? null,
        cost: input.cost,
        price: input.price,
        quantity: input.quantity,
        reorderLevel: input.reorderLevel,
        batchNo,
        expiryDate,
      };
      store.products[idx] = updated;
      appendAuditLog(store, {
        actorUsername: getMockSessionUsername() ?? "owner",
        actorRole: getMockSessionRole() ?? "owner",
        action: "PRODUCT_UPDATED",
        entityType: "product",
        entityId: updated.id,
        summary: `Updated product ${updated.name} (qty ${updated.quantity})`,
      });
      saveStore();
      return { product: toDto(updated), warnings };
    } else {
      const newRec: StoreProduct = {
        id: store.nextIds.product++,
        name,
        code,
        category,
        supplierId: input.supplierId ?? null,
        cost: input.cost,
        price: input.price,
        quantity: input.quantity,
        reorderLevel: input.reorderLevel,
        batchNo,
        expiryDate,
        archived: false,
      };
      store.products.push(newRec);
      appendAuditLog(store, {
        actorUsername: getMockSessionUsername() ?? "owner",
        actorRole: getMockSessionRole() ?? "owner",
        action: "PRODUCT_CREATED",
        entityType: "product",
        entityId: newRec.id,
        summary: `Created product ${newRec.name} (qty ${newRec.quantity})`,
      });
      saveStore();
      return { product: toDto(newRec), warnings };
    }
  },

  "inventory:delete": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const { id } = payload as { id: number };
    const p = store.products.find((prod) => prod.id === id);
    if (!p || p.archived) {
      throw new MockError("Product not found.", "NOT_FOUND");
    }

    const hasHistory =
      store.sales.some((s) => s.productId === id) ||
      store.suppliers.some((sup) =>
        sup.invoices.some((inv) => inv.items.some((it) => it.productId === id)),
      );

    if (hasHistory) {
      p.archived = true;
      saveStore();
      return { result: "archived" };
    } else {
      store.products = store.products.filter((prod) => prod.id !== id);
      saveStore();
      return { result: "deleted" };
    }
  },

  "inventory:adjustStock": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as {
      productId: number;
      delta: number;
      reason: StockAdjustmentReason;
      note?: string | null;
    };
    const p = store.products.find((prod) => prod.id === input.productId && !prod.archived);
    if (!p) {
      throw new MockError("Product not found.", "NOT_FOUND");
    }
    if (!Number.isInteger(input.delta) || input.delta === 0) {
      throw new MockError("Adjustment quantity must be a non-zero whole number.", "VALIDATION");
    }
    const nextQty = p.quantity + input.delta;
    if (nextQty < 0) {
      throw new MockError(`Cannot reduce below 0 (current stock: ${p.quantity}).`, "RULE");
    }
    p.quantity = nextQty;
    const adjustment = {
      id: store.nextIds.adjustment++,
      productId: p.id,
      productName: p.name,
      delta: input.delta,
      reason: input.reason,
      note: input.note?.trim() || null,
      createdAt: nowDbDateTime(),
    };
    store.stockAdjustments.unshift(adjustment);
    saveStore();
    return { product: toDto(p), adjustment };
  },

  "inventory:adjustments": (payload: unknown) => {
    const store = getStore();
    const input = (payload ?? {}) as { productId?: number };
    if (input.productId) {
      return store.stockAdjustments.filter((a) => a.productId === input.productId);
    }
    return store.stockAdjustments;
  },

  "inventory:importCsv": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as { rows: InventoryCsvRowInput[] };
    if (!input.rows || input.rows.length === 0) {
      throw new MockError("No valid rows found to import.", "VALIDATION");
    }
    let created = 0;
    let updated = 0;

    for (const row of input.rows) {
      const name = row.name.trim();
      const category = row.category.trim() || "General";
      const code = row.code?.trim() || null;
      if (!name) continue;

      const existing = code
        ? store.products.find((p) => !p.archived && p.code?.toLowerCase() === code.toLowerCase())
        : store.products.find((p) => !p.archived && p.name.toLowerCase() === name.toLowerCase());

      if (existing) {
        existing.name = name;
        existing.category = category;
        existing.cost = row.cost;
        existing.price = row.price;
        existing.quantity = row.quantity;
        existing.reorderLevel = row.reorderLevel;
        updated += 1;
      } else {
        store.products.push({
          id: store.nextIds.product++,
          name,
          code,
          category,
          supplierId: null,
          cost: row.cost,
          price: row.price,
          quantity: row.quantity,
          reorderLevel: row.reorderLevel,
          archived: false,
        });
        created += 1;
      }
    }

    saveStore();
    return { created, updated };
  },
};

export function applyMockInvoiceItems(
  items: { productId: number; quantity: number; unitCost: number }[],
): void {
  const store = getStore();
  for (const item of items) {
    const prod = store.products.find((p) => p.id === item.productId && !p.archived);
    if (prod) {
      prod.quantity += item.quantity;
      prod.cost = item.unitCost;
    }
  }
  saveStore();
}

export default inventoryMock;
