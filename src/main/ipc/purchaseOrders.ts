import { z } from "zod";
import type BetterSqlite3 from "better-sqlite3";
import { handle } from "./handle";
import { recordAuditSafe } from "../db/repositories/audit";
import * as purchaseOrdersRepo from "../db/repositories/purchaseOrders";

const statusSchema = z.enum(["DRAFT", "ORDERED", "RECEIVED", "CANCELLED"]);

export function register(_db: BetterSqlite3.Database): void {
  handle(
    "po:list",
    z
      .object({
        supplierId: z.number().int().positive().optional(),
        status: statusSchema.optional(),
      })
      .optional(),
    { auth: true, roles: ["owner"] },
    async (input, ctx) => {
      return purchaseOrdersRepo.listPurchaseOrders(ctx.db, input ?? undefined);
    },
  );

  handle(
    "po:suggestLowStock",
    z.void(),
    { auth: true, roles: ["owner"] },
    async (_input, ctx) => {
      return purchaseOrdersRepo.suggestLowStockBySupplier(ctx.db);
    },
  );

  handle(
    "po:create",
    z.object({
      supplierId: z.number().int().positive(),
      orderDate: z.string(),
      expectedDate: z.string().nullable().optional(),
      notes: z.string().max(240).nullable().optional(),
      status: z.enum(["DRAFT", "ORDERED"]).optional(),
      items: z.array(
        z.object({
          productId: z.number().int().positive(),
          quantity: z.number().positive(),
          unitCost: z.number().int().nonnegative(),
        }),
      ),
    }),
    { auth: true, roles: ["owner"] },
    async (input, ctx) => {
      const po = purchaseOrdersRepo.createPurchaseOrder(ctx.db, input);
      recordAuditSafe(ctx.db, ctx.session, {
        action: "PURCHASE_ORDER_CREATED",
        entityType: "supplier",
        entityId: po.supplierId,
        summary: `Created ${po.poNo} (${po.status}) for ${po.supplierName}`,
      });
      return po;
    },
  );

  handle(
    "po:updateStatus",
    z.object({
      id: z.number().int().positive(),
      status: z.enum(["DRAFT", "ORDERED", "CANCELLED"]),
    }),
    { auth: true, roles: ["owner"] },
    async (input, ctx) => {
      const po = purchaseOrdersRepo.updatePurchaseOrderStatus(ctx.db, input);
      recordAuditSafe(ctx.db, ctx.session, {
        action: "PURCHASE_ORDER_STATUS_UPDATED",
        entityType: "supplier",
        entityId: po.supplierId,
        summary: `Updated ${po.poNo} status to ${po.status}`,
      });
      return po;
    },
  );

  handle(
    "po:convertToInvoice",
    z.object({
      poId: z.number().int().positive(),
      invoiceNo: z.string(),
      invoiceDate: z.string(),
      paidNow: z.number().int().nonnegative(),
    }),
    { auth: true, roles: ["owner"] },
    async (input, ctx) => {
      const result = purchaseOrdersRepo.convertPurchaseOrderToInvoice(ctx.db, input);
      recordAuditSafe(ctx.db, ctx.session, {
        action: "PURCHASE_ORDER_RECEIVED",
        entityType: "supplier",
        entityId: result.po.supplierId,
        summary: `Converted ${result.po.poNo} into invoice ${result.invoice.invoiceNo}`,
      });
      return result;
    },
  );
}
