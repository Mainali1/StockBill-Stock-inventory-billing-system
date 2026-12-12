import type {
  InventoryCsvRowInput,
  ProductDto,
  ProductInput,
  StockAdjustmentDto,
  StockAdjustmentReason,
  StockAlertFilter,
  StockMovementDto,
  StocktakeEntryInput,
  StocktakeResultDto,
} from "@shared/ipc/inventory";
import { isFractionalUnit, isValidUnitQty, roundQty } from "@shared/units";
import { addDays, nowDbDateTime, todayDb } from "../../../main/domain/dates";
import {
  isNearingReorder,
  nearingReorderUpperBound,
  productStatus,
  stockAlertLevel,
} from "../../../main/domain/stock";
import type { MockModule } from "../mockApi";
import { getMockSessionRole, getMockSessionUsername, requireOwnerRole } from "./auth";
import { appendAuditLog, getStore, saveStore, type StoreProduct } from "./store";

function resolveSupplierIds(p: StoreProduct): number[] {
  const raw = Array.isArray(p.supplierIds) ? [...p.supplierIds] : [];
  if (p.supplierId && !raw.includes(p.supplierId)) {
    raw.unshift(p.supplierId);
  }
  return raw;
}

function toDto(p: StoreProduct): ProductDto {
  const store = getStore();
  const sup = p.supplierId ? store.suppliers.find((s) => s.id === p.supplierId && !s.archived) : null;
  const linkedIds = resolveSupplierIds(p).filter((sid) =>
    store.suppliers.some((s) => s.id === sid && !s.archived),
  );
  const linkedNames = linkedIds
    .map((sid) => store.suppliers.find((s) => s.id === sid && !s.archived)?.name)
    .filter((name): name is string => Boolean(name));

  return {
    id: p.id,
    name: p.name,
    code: p.code,
    category: p.category,
    supplierId: p.supplierId,
    supplierName: sup ? sup.name : null,
    supplierIds: linkedIds,
    supplierNames: linkedNames,
    cost: p.cost,
    price: p.price,
    quantity: p.quantity,
    reorderLevel: p.reorderLevel,
    batchNo: p.batchNo ?? null,
    expiryDate: p.expiryDate ?? null,
    unit: p.unit ?? "pcs",
    status: productStatus(p.quantity, p.reorderLevel),
    alertLevel: stockAlertLevel(p.quantity, p.reorderLevel),
    nearingThreshold: nearingReorderUpperBound(p.reorderLevel),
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
      supplierId?: number | null;
      lowOnly?: boolean;
      expiringOnly?: boolean;
      stockAlert?: StockAlertFilter;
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

    if (typeof filter.supplierId === "number" && filter.supplierId > 0) {
      list = list.filter((p) => resolveSupplierIds(p).includes(filter.supplierId!));
    }

    if (filter.lowOnly) {
      list = list.filter((p) => p.quantity <= p.reorderLevel);
    }

    if (filter.expiringOnly) {
      const horizon = addDays(todayDb(), 30);
      list = list.filter((p) => Boolean(p.expiryDate && p.expiryDate <= horizon));
    }

    if (filter.stockAlert && filter.stockAlert !== "all") {
      list = list.filter((p) => {
        if (filter.stockAlert === "out") return p.quantity <= 0;
        if (filter.stockAlert === "low") return p.quantity > 0 && p.quantity <= p.reorderLevel;
        if (filter.stockAlert === "nearing") return isNearingReorder(p.quantity, p.reorderLevel);
        if (filter.stockAlert === "alerts") {
          return p.quantity <= p.reorderLevel || isNearingReorder(p.quantity, p.reorderLevel);
        }
        return true;
      });
    }

    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    const isCashier = getMockSessionRole() === "cashier";
    return list.map((p) => {
      const dto = toDto(p);
      return isCashier ? { ...dto, cost: 0 } : dto;
    });
  },

  "inventory:alertSummary": () => {
    const store = getStore();
    let outCount = 0;
    let lowCount = 0;
    let nearingCount = 0;
    for (const p of store.products) {
      if (p.archived) continue;
      const level = stockAlertLevel(p.quantity, p.reorderLevel);
      if (level === "OUT") outCount += 1;
      else if (level === "LOW") lowCount += 1;
      else if (level === "NEARING") nearingCount += 1;
    }
    return {
      outCount,
      lowCount,
      nearingCount,
      totalAlerts: outCount + lowCount + nearingCount,
    };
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
    const unit = input.unit?.trim().slice(0, 16) || "pcs";

    if (!name) {
      throw new MockError("Name is required.", "VALIDATION", { name: "Name is required." });
    }
    if (!category) {
      throw new MockError("Category is required.", "VALIDATION", {
        category: "Category is required.",
      });
    }
    if (!input.supplierId || input.supplierId <= 0) {
      throw new MockError("Supplier is required.", "VALIDATION", {
        supplierId: "Supplier is required.",
      });
    }
    const primarySupplier = store.suppliers.find((s) => s.id === input.supplierId && !s.archived);
    if (!primarySupplier) {
      throw new MockError("Choose a supplier from the list.", "VALIDATION", {
        supplierId: "Choose a supplier from the list.",
      });
    }

    const extraSupplierIds: number[] = [];
    if (Array.isArray(input.supplierIds)) {
      for (const sid of input.supplierIds) {
        const sup = store.suppliers.find((s) => s.id === sid && !s.archived);
        if (!sup) {
          throw new MockError("Choose a supplier from the list.", "VALIDATION", {
            supplierId: "Choose a supplier from the list.",
          });
        }
        if (!extraSupplierIds.includes(sid)) extraSupplierIds.push(sid);
      }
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
      const nextSupplierIds = Array.isArray(input.supplierIds)
        ? Array.from(new Set([primarySupplier.id, ...extraSupplierIds]))
        : Array.from(new Set([primarySupplier.id, ...(current.supplierIds ?? [])]));
      const updated: StoreProduct = {
        ...current,
        name,
        code,
        category,
        supplierId: primarySupplier.id,
        supplierIds: nextSupplierIds,
        cost: input.cost,
        price: input.price,
        quantity: input.quantity,
        reorderLevel: input.reorderLevel,
        batchNo,
        expiryDate,
        unit,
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
        supplierId: primarySupplier.id,
        supplierIds: Array.from(new Set([primarySupplier.id, ...extraSupplierIds])),
        cost: input.cost,
        price: input.price,
        quantity: input.quantity,
        reorderLevel: input.reorderLevel,
        batchNo,
        expiryDate,
        unit,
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
    if (
      typeof input.delta !== "number" ||
      !Number.isFinite(input.delta) ||
      input.delta === 0 ||
      !isValidUnitQty(Math.abs(input.delta), p.unit, { positive: true })
    ) {
      throw new MockError(
        isFractionalUnit(p.unit)
          ? "Adjustment quantity must be a non-zero number with up to 3 decimals."
          : "Adjustment quantity must be a non-zero whole number.",
        "VALIDATION",
      );
    }
    const cleanDelta = input.delta < 0 ? -roundQty(Math.abs(input.delta)) : roundQty(input.delta);
    const nextQty = roundQty(p.quantity + cleanDelta);
    if (nextQty < -1e-9) {
      throw new MockError(`Cannot reduce below 0 (current stock: ${p.quantity}).`, "RULE");
    }
    p.quantity = Math.max(0, nextQty);
    const adjustment = {
      id: store.nextIds.adjustment++,
      productId: p.id,
      productName: p.name,
      delta: cleanDelta,
      reason: input.reason,
      note: input.note?.trim() || null,
      createdAt: nowDbDateTime(),
    };
    store.stockAdjustments.unshift(adjustment);
    saveStore();
    return { product: toDto(p), adjustment };
  },

  "inventory:applyStocktake": (payload: unknown): StocktakeResultDto => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as { entries: StocktakeEntryInput[]; note?: string | null };
    if (!Array.isArray(input.entries) || input.entries.length === 0) {
      throw new MockError("Enter at least one counted product.", "VALIDATION");
    }
    const noteText = input.note?.trim() || "Physical stocktake count";
    let adjustedCount = 0;
    const adjustedProducts: ProductDto[] = [];
    const createdAdjustments: StockAdjustmentDto[] = [];
    const seen = new Set<number>();

    for (const entry of input.entries) {
      if (seen.has(entry.productId)) {
        throw new MockError("Duplicate product in stocktake.", "VALIDATION");
      }
      seen.add(entry.productId);
      const p = store.products.find((prod) => prod.id === entry.productId && !prod.archived);
      if (!p) {
        throw new MockError("Product not found.", "NOT_FOUND");
      }
      if (!isValidUnitQty(entry.countedQty, p.unit, { min: 0 })) {
        throw new MockError(
          isFractionalUnit(p.unit)
            ? `Counted quantity for ${p.name} must be 0 or more (up to 3 decimals).`
            : `Counted quantity for ${p.name} must be a whole number of 0 or more.`,
          "VALIDATION",
        );
      }
      const cleanCounted = roundQty(entry.countedQty);
      const delta = roundQty(cleanCounted - p.quantity);
      if (Math.abs(delta) < 1e-9) continue;

      p.quantity = cleanCounted;
      const adj: StockAdjustmentDto = {
        id: store.nextIds.adjustment++,
        productId: p.id,
        productName: p.name,
        delta,
        reason: "COUNT_CORRECTION",
        note: noteText,
        createdAt: nowDbDateTime(),
      };
      store.stockAdjustments.unshift(adj);
      createdAdjustments.push(adj);
      adjustedCount += 1;
      adjustedProducts.push(toDto(p));
    }

    const unchangedCount = input.entries.length - adjustedCount;

    if (adjustedCount > 0) {
      appendAuditLog(store, {
        actorUsername: getMockSessionUsername() ?? "owner",
        actorRole: getMockSessionRole() ?? "owner",
        action: "STOCKTAKE_APPLIED",
        entityType: "product",
        summary: `Applied physical stocktake across ${adjustedCount} item(s)`,
      });
      saveStore();
    }

    return {
      adjustedCount,
      unchangedCount,
      adjustments: createdAdjustments,
      products: adjustedProducts,
    };
  },

  "inventory:adjustments": (payload: unknown) => {
    const store = getStore();
    const input = (payload ?? {}) as { productId?: number };
    if (input.productId) {
      return store.stockAdjustments.filter((a) => a.productId === input.productId);
    }
    return store.stockAdjustments;
  },

  "inventory:movements": (payload: unknown) => {
    const store = getStore();
    const { productId } = payload as { productId: number };
    const isOwner = getMockSessionRole() === "owner";
    const movements: StockMovementDto[] = [];

    for (const sup of store.suppliers) {
      for (const inv of sup.invoices) {
        for (const it of inv.items) {
          if (it.productId === productId) {
            movements.push({
              id: `purchase-${inv.id}-${it.productId}`,
              type: "PURCHASE",
              delta: it.quantity,
              unitCostOrPrice: isOwner ? it.unitCost : null,
              reference: inv.invoiceNo,
              note: it.batchNo ? `${sup.name} (Batch ${it.batchNo})` : sup.name,
              occurredAt: `${inv.invoiceDate} 00:00`,
            });
          }
        }
      }
    }

    for (const s of store.sales) {
      if (s.productId === productId) {
        movements.push({
          id: `sale-${s.id}`,
          type: "SALE",
          delta: -s.quantity,
          unitCostOrPrice: s.unitPrice,
          reference: s.billNo ?? "POS",
          note: null,
          occurredAt: s.soldAt,
        });
      }
    }

    for (const ret of store.saleReturns) {
      for (const it of ret.items) {
        if (it.productId === productId) {
          movements.push({
            id: `return-${ret.id}-${it.productId}`,
            type: "RETURN",
            delta: it.quantity,
            unitCostOrPrice: it.unitPrice,
            reference: ret.returnNo,
            note: ret.reason ?? null,
            occurredAt: ret.returnedAt,
          });
        }
      }
    }

    for (const adj of store.stockAdjustments) {
      if (adj.productId === productId) {
        movements.push({
          id: `adj-${adj.id}`,
          type: "ADJUSTMENT",
          delta: adj.delta,
          unitCostOrPrice: null,
          reference: adj.reason,
          note: adj.note,
          occurredAt: adj.createdAt,
        });
      }
    }

    movements.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    return movements.slice(0, 100);
  },

  "inventory:importCsv": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as { rows: InventoryCsvRowInput[]; defaultSupplierId?: number | null };
    if (!input.rows || input.rows.length === 0) {
      throw new MockError("No valid rows found to import.", "VALIDATION");
    }

    let fallbackSupplierId: number | null = null;
    if (input.defaultSupplierId) {
      const sup = store.suppliers.find((s) => s.id === input.defaultSupplierId && !s.archived);
      if (!sup) {
        throw new MockError("Choose an active default supplier.", "VALIDATION", {
          defaultSupplierId: "Choose an active supplier.",
        });
      }
      fallbackSupplierId = sup.id;
    }

    let created = 0;
    let updated = 0;

    for (const row of input.rows) {
      const name = row.name.trim();
      const category = row.category.trim() || "General";
      const code = row.code?.trim() || null;
      const unit = row.unit?.trim().slice(0, 16) || "pcs";
      if (!name) continue;

      let rowSupplierId: number | null = null;
      if (row.supplierId) {
        const sup = store.suppliers.find((s) => s.id === row.supplierId && !s.archived);
        if (!sup) {
          throw new MockError(`Unknown supplier for ${name}.`, "VALIDATION", {
            defaultSupplierId: `Unknown supplier ID for ${name}.`,
          });
        }
        rowSupplierId = sup.id;
      } else if (row.supplierName && row.supplierName.trim().length > 0) {
        const sup = store.suppliers.find(
          (s) => !s.archived && s.name.toLowerCase() === row.supplierName!.trim().toLowerCase(),
        );
        if (!sup) {
          throw new MockError(
            `Supplier "${row.supplierName.trim()}" not found for ${name}. Create the supplier first or select a default supplier.`,
            "VALIDATION",
            { defaultSupplierId: `Supplier "${row.supplierName.trim()}" not found.` },
          );
        }
        rowSupplierId = sup.id;
      }

      const existing = code
        ? store.products.find((p) => !p.archived && p.code?.toLowerCase() === code.toLowerCase())
        : store.products.find((p) => !p.archived && p.name.toLowerCase() === name.toLowerCase());

      if (existing) {
        const nextSupplierId = rowSupplierId ?? existing.supplierId ?? fallbackSupplierId;
        if (!nextSupplierId) {
          throw new MockError(`Choose a supplier for ${name} before importing.`, "VALIDATION", {
            defaultSupplierId: "Supplier is required.",
          });
        }
        existing.name = name;
        existing.category = category;
        existing.supplierId = existing.supplierId ?? nextSupplierId;
        if (rowSupplierId) existing.supplierId = rowSupplierId;
        existing.supplierIds = Array.from(
          new Set([...(existing.supplierIds ?? []), nextSupplierId]),
        );
        existing.cost = row.cost;
        existing.price = row.price;
        existing.quantity = isFractionalUnit(unit) ? roundQty(row.quantity) : Math.round(row.quantity);
        existing.reorderLevel = row.reorderLevel;
        existing.unit = unit;
        updated += 1;
      } else {
        const resolvedSupplierId = rowSupplierId ?? fallbackSupplierId;
        if (!resolvedSupplierId) {
          throw new MockError(
            "Choose a default supplier before importing new products.",
            "VALIDATION",
            { defaultSupplierId: "Supplier is required for new products." },
          );
        }
        store.products.push({
          id: store.nextIds.product++,
          name,
          code,
          category,
          supplierId: resolvedSupplierId,
          supplierIds: [resolvedSupplierId],
          cost: row.cost,
          price: row.price,
          quantity: isFractionalUnit(unit) ? roundQty(row.quantity) : Math.round(row.quantity),
          reorderLevel: row.reorderLevel,
          unit,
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
  items: {
    productId: number;
    quantity: number;
    unitCost: number;
    batchNo?: string | null;
    expiryDate?: string | null;
  }[],
  supplierId?: number,
): void {
  const store = getStore();
  for (const item of items) {
    const prod = store.products.find((p) => p.id === item.productId && !p.archived);
    if (prod) {
      prod.quantity = roundQty(prod.quantity + item.quantity);
      prod.cost = item.unitCost;
      if (item.batchNo?.trim()) prod.batchNo = item.batchNo.trim();
      if (item.expiryDate?.trim()) prod.expiryDate = item.expiryDate.trim();
      if (supplierId) {
        if (!prod.supplierId) prod.supplierId = supplierId;
        prod.supplierIds = Array.from(new Set([...(prod.supplierIds ?? []), supplierId]));
      }
    }
  }
  saveStore();
}

export default inventoryMock;
