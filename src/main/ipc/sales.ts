import type BetterSqlite3 from "better-sqlite3";
import { z } from "zod";
import { recordAuditSafe } from "../db/repositories/audit";
import {
  createSaleReturn,
  deleteSale,
  getBillByNo,
  getDaySales,
  getPickerData,
  saveSale,
  updateSale,
  voidSaleBill,
} from "../db/repositories/sales";
import { getSessionRole } from "../session";
import { createHandler, handle } from "./handle";

const pickerInputSchema = z.object({
  search: z.string().optional(),
  category: z.string().nullable().optional(),
});

const updateSaleInputSchema = z.object({
  id: z.number().int().positive(),
  quantity: z.number().finite().positive(),
  unitPrice: z.number().int().nonnegative(),
  soldAt: z.string(),
});

const deleteSaleInputSchema = z.object({
  id: z.number().int().positive(),
});

const saleLineInputSchema = z.object({
  productId: z.number().int().positive(),
  quantity: z.number().finite().positive("Enter a quantity greater than 0."),
  unitPrice: z.number().int().nonnegative("Enter an amount of 0 or more, with at most 2 decimals."),
});

const saveSaleInputSchema = z.object({
  soldAt: z.string(),
  lines: z.array(saleLineInputSchema),
  customerId: z.number().int().positive().nullable().optional(),
  paymentMethod: z.enum(["CASH", "QR", "CREDIT", "SPLIT"]).optional(),
  cashAmount: z.number().int().nonnegative().optional(),
  qrAmount: z.number().int().nonnegative().optional(),
  creditAmount: z.number().int().nonnegative().optional(),
  discount: z.number().int().nonnegative().optional(),
  applyTax: z.boolean().optional(),
  taxRate: z.number().min(0).max(100).optional(),
});

const daySalesInputSchema = z.object({
  date: z.string(),
});

const getBillInputSchema = z.object({
  billNo: z.string().min(1),
});

const createReturnInputSchema = z.object({
  billNo: z.string().min(1),
  returnedAt: z.string(),
  refundMethod: z.enum(["CASH", "QR", "CREDIT_NOTE"]),
  reason: z.string().max(200).nullable().optional(),
  items: z.array(
    z.object({
      productId: z.number().int().positive(),
      quantity: z.number().finite().positive(),
    }),
  ),
});

const voidBillInputSchema = z.object({
  billNo: z.string().min(1),
  reason: z.string().trim().min(3, "Enter a reason (at least 3 characters).").max(200),
});

export const pickerHandler = createHandler(pickerInputSchema, { auth: true }, (input, ctx) => {
  const data = getPickerData(ctx.db, input);
  if (getSessionRole(ctx.session) === "cashier") {
    return {
      ...data,
      products: data.products.map(({ cost: _c, ...rest }) => rest),
    };
  }
  return data;
});

export const saveSaleHandler = createHandler(saveSaleInputSchema, { auth: true }, (input, ctx) => {
  const result = saveSale(ctx.db, input);
  recordAuditSafe(ctx.db, ctx.session, {
    action: "SALE_SAVED",
    entityType: "sale",
    summary: `Saved sale (${input.lines.length} line(s), ${input.paymentMethod ?? "CASH"}) at ${input.soldAt}`,
  });
  return result;
});

export const getDaySalesHandler = createHandler(daySalesInputSchema, { auth: true }, (input, ctx) => {
  const data = getDaySales(ctx.db, input.date);
  if (getSessionRole(ctx.session) === "cashier") {
    return {
      ...data,
      profit: 0,
      rows: data.rows.map((r) => ({ ...r, unitCost: 0, profit: 0 })),
    };
  }
  return data;
});

export const updateSaleHandler = createHandler(
  updateSaleInputSchema,
  { auth: true, roles: ["owner"] },
  (input, ctx) => {
    const res = updateSale(ctx.db, input);
    recordAuditSafe(ctx.db, ctx.session, {
      action: "SALE_UPDATED",
      entityType: "sale",
      entityId: input.id,
      summary: `Updated sale #${input.id} (qty ${input.quantity})`,
    });
    return res;
  },
);

export const deleteSaleHandler = createHandler(
  deleteSaleInputSchema,
  { auth: true, roles: ["owner"] },
  (input, ctx) => {
    const res = deleteSale(ctx.db, input.id);
    recordAuditSafe(ctx.db, ctx.session, {
      action: "SALE_DELETED",
      entityType: "sale",
      entityId: input.id,
      summary: `Deleted sale #${input.id}`,
    });
    return res;
  },
);

export const createSaleReturnHandler = createHandler(
  createReturnInputSchema,
  { auth: true },
  (input, ctx) => {
    const ret = createSaleReturn(ctx.db, input);
    recordAuditSafe(ctx.db, ctx.session, {
      action: "SALE_RETURNED",
      entityType: "return",
      entityId: ret.returnNo,
      summary: `Return ${ret.returnNo} for ${ret.billNo} (${(ret.totalRefund / 100).toFixed(2)}, ${ret.refundMethod})`,
    });
    return ret;
  },
);

export const voidBillHandler = createHandler(
  voidBillInputSchema,
  { auth: true, roles: ["owner"] },
  (input, ctx) => {
    const voided = voidSaleBill(ctx.db, input, ctx.session?.username ?? "owner");
    recordAuditSafe(ctx.db, ctx.session, {
      action: "BILL_VOIDED",
      entityType: "bill",
      entityId: voided.billNo,
      summary: `Voided bill ${voided.billNo} (${input.reason.trim()})`,
    });
    return voided;
  },
);

export function register(_db: BetterSqlite3.Database): void {
  handle("sales:picker", pickerInputSchema, { auth: true }, (input, ctx) => {
    const data = getPickerData(ctx.db, input);
    if (getSessionRole(ctx.session) === "cashier") {
      return {
        ...data,
        products: data.products.map(({ cost: _c, ...rest }) => rest),
      };
    }
    return data;
  });

  handle("sales:save", saveSaleInputSchema, { auth: true }, (input, ctx) => {
    const res = saveSale(ctx.db, input);
    recordAuditSafe(ctx.db, ctx.session, {
      action: "SALE_SAVED",
      entityType: "sale",
      summary: `Saved sale (${input.lines.length} line(s), ${input.paymentMethod ?? "CASH"}) at ${input.soldAt}`,
    });
    return res;
  });

  handle("sales:day", daySalesInputSchema, { auth: true }, (input, ctx) => {
    const data = getDaySales(ctx.db, input.date);
    if (getSessionRole(ctx.session) === "cashier") {
      return {
        ...data,
        profit: 0,
        rows: data.rows.map((r) => ({ ...r, unitCost: 0, profit: 0 })),
      };
    }
    return data;
  });

  handle("sales:update", updateSaleInputSchema, { auth: true, roles: ["owner"] }, (input, ctx) => {
    updateSale(ctx.db, input);
    recordAuditSafe(ctx.db, ctx.session, {
      action: "SALE_UPDATED",
      entityType: "sale",
      entityId: input.id,
      summary: `Updated sale #${input.id} (qty ${input.quantity})`,
    });
  });

  handle("sales:delete", deleteSaleInputSchema, { auth: true, roles: ["owner"] }, (input, ctx) => {
    deleteSale(ctx.db, input.id);
    recordAuditSafe(ctx.db, ctx.session, {
      action: "SALE_DELETED",
      entityType: "sale",
      entityId: input.id,
      summary: `Deleted sale #${input.id}`,
    });
  });

  handle("sales:getBill", getBillInputSchema, { auth: true }, (input, ctx) => {
    return getBillByNo(ctx.db, input.billNo);
  });

  handle("sales:createReturn", createReturnInputSchema, { auth: true }, (input, ctx) => {
    const ret = createSaleReturn(ctx.db, input);
    recordAuditSafe(ctx.db, ctx.session, {
      action: "SALE_RETURNED",
      entityType: "return",
      entityId: ret.returnNo,
      summary: `Return ${ret.returnNo} for ${ret.billNo} (${(ret.totalRefund / 100).toFixed(2)}, ${ret.refundMethod})`,
    });
    return ret;
  });

  handle("sales:voidBill", voidBillInputSchema, { auth: true, roles: ["owner"] }, (input, ctx) => {
    const voided = voidSaleBill(ctx.db, input, ctx.session?.username ?? "owner");
    recordAuditSafe(ctx.db, ctx.session, {
      action: "BILL_VOIDED",
      entityType: "bill",
      entityId: voided.billNo,
      summary: `Voided bill ${voided.billNo} (${input.reason.trim()})`,
    });
    return voided;
  });
}
