import type BetterSqlite3 from "better-sqlite3";
import { z } from "zod";
import { isValidDate } from "../domain/dates";
import { createHandler, handle } from "./handle";
import { getDashboardData, getLowStockMonitor } from "../db/repositories/dashboard";
import { getSessionRole } from "../session";

const getDashboardInputSchema = z.object({
  date: z.string().refine((val) => isValidDate(val), {
    message: "Enter a valid date.",
  }),
});

export const getLowStockInputSchema = z.object({
  threshold: z.number().int().min(0).max(100_000).optional(),
  save: z.boolean().optional(),
});

function scopeDashboardByRole(
  data: ReturnType<typeof getDashboardData>,
  role: ReturnType<typeof getSessionRole>,
) {
  if (role === "cashier") {
    return {
      ...data,
      profit: 0,
      supplierDue: 0,
      recentInvoices: [],
      week: data.week.map((w) => ({ ...w, profit: 0 })),
    };
  }
  return data;
}

function scopeLowStockByRole(
  data: ReturnType<typeof getLowStockMonitor>,
  role: ReturnType<typeof getSessionRole>,
) {
  if (role === "cashier") {
    return {
      ...data,
      items: data.items.map((item) => ({
        ...item,
        supplierId: null,
        supplierName: null,
      })),
    };
  }
  return data;
}

export const getDashboardHandler = createHandler(
  getDashboardInputSchema,
  { auth: true },
  (input, ctx) => {
    return scopeDashboardByRole(getDashboardData(ctx.db, input.date), getSessionRole(ctx.session));
  }
);

export const getLowStockHandler = createHandler(
  getLowStockInputSchema,
  { auth: true },
  (input, ctx) => {
    const role = getSessionRole(ctx.session);
    const data = getLowStockMonitor(ctx.db, {
      threshold: input.threshold,
      save: role === "owner" ? input.save : false,
    });
    return scopeLowStockByRole(data, role);
  },
);

export function register(_db: BetterSqlite3.Database): void {
  handle("dashboard:get", getDashboardInputSchema, { auth: true }, (input, ctx) => {
    return scopeDashboardByRole(getDashboardData(ctx.db, input.date), getSessionRole(ctx.session));
  });
  handle("dashboard:getLowStock", getLowStockInputSchema, { auth: true }, (input, ctx) => {
    const role = getSessionRole(ctx.session);
    const data = getLowStockMonitor(ctx.db, {
      threshold: input.threshold,
      save: role === "owner" ? input.save : false,
    });
    return scopeLowStockByRole(data, role);
  });
}
