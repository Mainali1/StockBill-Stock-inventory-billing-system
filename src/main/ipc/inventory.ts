import { z } from "zod";
import type BetterSqlite3 from "better-sqlite3";
import { handle } from "./handle";
import { recordAuditSafe } from "../db/repositories/audit";
import * as inventoryRepo from "../db/repositories/inventory";
import { getSessionRole } from "../session";

const listInputSchema = z.object({
  search: z.string().optional(),
  category: z.string().nullable().optional(),
  supplierId: z.number().int().positive().nullable().optional(),
  lowOnly: z.boolean().optional(),
  expiringOnly: z.boolean().optional(),
  stockAlert: z.enum(["all", "alerts", "out", "low", "nearing"]).optional(),
});

const productInputSchema = z.object({
  id: z.number().int().positive().optional(),
  name: z.string(),
  code: z.string().nullable().optional(),
  category: z.string(),
  supplierId: z.number().int().positive().nullable().optional(),
  supplierIds: z.array(z.number().int().positive()).optional(),
  cost: z.number(),
  price: z.number(),
  quantity: z.number(),
  reorderLevel: z.number(),
  batchNo: z.string().nullable().optional(),
  expiryDate: z.string().nullable().optional(),
  unit: z.string().max(16).optional(),
});

const deleteInputSchema = z.object({
  id: z.number().int().positive(),
});

const adjustStockSchema = z.object({
  productId: z.number().int().positive(),
  delta: z.number().finite(),
  reason: z.enum(["DAMAGED", "EXPIRED", "RETURN", "COUNT_CORRECTION"]),
  note: z.string().max(200).nullable().optional(),
});

const applyStocktakeSchema = z.object({
  entries: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        countedQty: z.number().finite().nonnegative(),
      }),
    )
    .min(1),
  note: z.string().max(200).nullable().optional(),
});

const importCsvSchema = z.object({
  rows: z.array(
    z.object({
      name: z.string(),
      code: z.string().nullable(),
      category: z.string(),
      cost: z.number().int().nonnegative(),
      price: z.number().int().nonnegative(),
      quantity: z.number().finite().nonnegative(),
      reorderLevel: z.number().finite().nonnegative(),
      unit: z.string().max(16).optional(),
      supplierId: z.number().int().positive().nullable().optional(),
      supplierName: z.string().max(100).nullable().optional(),
    }),
  ),
  defaultSupplierId: z.number().int().positive().nullable().optional(),
});

export function register(_db: BetterSqlite3.Database): void {
  handle("inventory:list", listInputSchema, { auth: true }, async (input, ctx) => {
    const items = inventoryRepo.list(ctx.db, input);
    if (getSessionRole(ctx.session) === "cashier") {
      return items.map((item) => ({ ...item, cost: 0 }));
    }
    return items;
  });

  handle("inventory:alertSummary", z.void(), { auth: true }, async (_input, ctx) => {
    return inventoryRepo.getAlertSummary(ctx.db);
  });

  handle("inventory:categories", z.void(), { auth: true }, async (_input, ctx) => {
    return inventoryRepo.listCategories(ctx.db);
  });

  handle(
    "inventory:save",
    productInputSchema,
    { auth: true, roles: ["owner"] },
    async (input, ctx) => {
      const saved = inventoryRepo.saveProduct(ctx.db, {
        ...input,
        code: input.code ?? null,
        supplierId: input.supplierId ?? null,
        supplierIds: input.supplierIds,
        batchNo: input.batchNo ?? null,
        expiryDate: input.expiryDate ?? null,
        unit: input.unit,
      });
      recordAuditSafe(ctx.db, ctx.session, {
        action: input.id ? "PRODUCT_UPDATED" : "PRODUCT_CREATED",
        entityType: "product",
        entityId: saved.product.id,
        summary: `Saved product ${saved.product.name} (qty ${saved.product.quantity})`,
      });
      return saved;
    },
  );

  handle(
    "inventory:delete",
    deleteInputSchema,
    { auth: true, roles: ["owner"] },
    async (input, ctx) => {
      const res = inventoryRepo.deleteProduct(ctx.db, input.id);
      recordAuditSafe(ctx.db, ctx.session, {
        action: "PRODUCT_DELETED",
        entityType: "product",
        entityId: input.id,
        summary: `Product #${input.id} ${res.result}`,
      });
      return res;
    },
  );

  handle(
    "inventory:adjustStock",
    adjustStockSchema,
    { auth: true, roles: ["owner"] },
    async (input, ctx) => {
      const result = inventoryRepo.adjustProductStock(ctx.db, {
        ...input,
        actorUsername: ctx.session?.username ?? "owner",
      });
      recordAuditSafe(ctx.db, ctx.session, {
        action: "STOCK_ADJUSTED",
        entityType: "product",
        entityId: input.productId,
        summary: `${result.product.name}: ${input.delta > 0 ? "+" : ""}${input.delta} (${input.reason})`,
      });
      return result;
    },
  );

  handle(
    "inventory:applyStocktake",
    applyStocktakeSchema,
    { auth: true, roles: ["owner"] },
    async (input, ctx) => {
      const result = inventoryRepo.applyStocktake(ctx.db, {
        entries: input.entries,
        note: input.note,
        actorUsername: ctx.session?.username ?? "owner",
      });
      recordAuditSafe(ctx.db, ctx.session, {
        action: "STOCK_ADJUSTED",
        entityType: "product",
        summary: `Physical stocktake: ${result.adjustedCount} item(s) adjusted, ${result.unchangedCount} unchanged`,
      });
      return result;
    },
  );

  handle(
    "inventory:adjustments",
    z.object({ productId: z.number().int().positive().optional() }).optional(),
    { auth: true },
    async (input, ctx) => {
      return inventoryRepo.listStockAdjustments(ctx.db, input?.productId);
    },
  );

  handle(
    "inventory:movements",
    z.object({ productId: z.number().int().positive() }),
    { auth: true },
    async (input, ctx) => {
      const includePurchaseCost = getSessionRole(ctx.session) === "owner";
      return inventoryRepo.listStockMovements(ctx.db, input.productId, { includePurchaseCost });
    },
  );

  handle(
    "inventory:importCsv",
    importCsvSchema,
    { auth: true, roles: ["owner"] },
    async (input, ctx) => {
      const res = inventoryRepo.importProductsCsv(ctx.db, input.rows, input.defaultSupplierId);
      recordAuditSafe(ctx.db, ctx.session, {
        action: "INVENTORY_CSV_IMPORT",
        entityType: "product",
        summary: `Imported CSV: ${res.created} created, ${res.updated} updated`,
      });
      return res;
    },
  );
}
