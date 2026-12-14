import { z } from "zod";
import type BetterSqlite3 from "better-sqlite3";
import { handle } from "./handle";
import { recordAuditSafe } from "../db/repositories/audit";
import * as suppliersRepo from "../db/repositories/suppliers";
import * as suppliersAdminRepo from "../db/repositories/suppliersAdmin";
import * as supplierInvoicesRepo from "../db/repositories/supplierInvoices";
import { formatCard } from "../domain/money";

export function register(_db: BetterSqlite3.Database): void {
  handle(
    "suppliers:listActive",
    z.void(),
    { auth: true, roles: ["owner"] },
    async (_input, ctx) => {
      return suppliersRepo.listActive(ctx.db);
    },
  );

  handle(
    "suppliers:productOptions",
    z.void(),
    { auth: true, roles: ["owner"] },
    async (_input, ctx) => {
      const stmt = ctx.db.prepare<
        [],
        { id: number; name: string; code: string | null; cost: number; unit: string | null }
      >(`
        SELECT id, name, code, cost, unit
        FROM products
        WHERE archived = 0
        ORDER BY name COLLATE NOCASE ASC
      `);
      return stmt.all().map((r) => ({ ...r, unit: r.unit ?? "pcs" }));
    }
  );

  handle(
    "suppliers:list",
    z.object({ search: z.string().optional() }),
    { auth: true, roles: ["owner"] },
    async (input, ctx) => {
      return suppliersAdminRepo.listSuppliers(ctx.db, input);
    }
  );

  handle(
    "suppliers:get",
    z.object({ id: z.number().int().positive() }),
    { auth: true, roles: ["owner"] },
    async (input, ctx) => {
      return suppliersAdminRepo.getSupplierDetail(ctx.db, input.id);
    }
  );

  handle(
    "suppliers:save",
    z.object({
      id: z.number().int().positive().optional(),
      name: z.string(),
      contactName: z.string().nullable().optional(),
      phone: z.string().nullable().optional(),
      address: z.string().nullable().optional(),
      supplies: z.string().nullable().optional(),
    }),
    { auth: true, roles: ["owner"] },
    async (input, ctx) => {
      return suppliersAdminRepo.saveSupplier(ctx.db, {
        id: input.id,
        name: input.name,
        contactName: input.contactName ?? null,
        phone: input.phone ?? null,
        address: input.address ?? null,
        supplies: input.supplies ?? null,
      });
    }
  );

  handle(
    "suppliers:delete",
    z.object({ id: z.number().int().positive() }),
    { auth: true, roles: ["owner"] },
    async (input, ctx) => {
      return suppliersAdminRepo.deleteSupplier(ctx.db, input.id);
    }
  );

  handle(
    "suppliers:setProducts",
    z.object({
      supplierId: z.number().int().positive(),
      productIds: z.array(z.number().int().positive()),
    }),
    { auth: true, roles: ["owner"] },
    async (input, ctx) => {
      const detail = suppliersAdminRepo.setSupplierProducts(
        ctx.db,
        input.supplierId,
        input.productIds,
      );
      recordAuditSafe(ctx.db, ctx.session, {
        action: "SUPPLIER_PRODUCTS_UPDATED",
        entityType: "supplier",
        entityId: detail.id,
        summary: `Updated supplied items for ${detail.name} (${detail.suppliedProducts?.length ?? 0} items)`,
      });
      return detail;
    }
  );

  handle(
    "invoices:create",
    z.object({
      supplierId: z.number().int().positive(),
      invoiceNo: z.string().trim().min(1).max(40),
      invoiceDate: z.string().min(1),
      items: z
        .array(
          z.object({
            productId: z.number().int().positive(),
            quantity: z.number().finite().positive(),
            unitCost: z.number().int().nonnegative(),
            batchNo: z.string().max(40).nullable().optional(),
            expiryDate: z.string().max(20).nullable().optional(),
          }),
        )
        .min(1),
      paidNow: z.number().int().nonnegative(),
    }),
    { auth: true, roles: ["owner"] },
    async (input, ctx) => {
      const invoice = supplierInvoicesRepo.createInvoice(ctx.db, input);
      recordAuditSafe(ctx.db, ctx.session, {
        action: "SUPPLIER_INVOICE_CREATED",
        entityType: "supplier",
        entityId: invoice.supplierId,
        summary: `Recorded invoice ${invoice.invoiceNo} from ${invoice.supplierName}`,
      });
      return invoice;
    }
  );

  handle(
    "payments:record",
    z.object({
      supplierId: z.number().int().positive(),
      amount: z.number().int().positive(),
    }),
    { auth: true, roles: ["owner"] },
    async (input, ctx) => {
      const detail = supplierInvoicesRepo.recordPayment(ctx.db, input);
      recordAuditSafe(ctx.db, ctx.session, {
        action: "SUPPLIER_PAYMENT_RECORDED",
        entityType: "supplier",
        entityId: detail.id,
        summary: `Paid ${formatCard(input.amount)} to ${detail.name}`,
      });
      return detail;
    }
  );
}
