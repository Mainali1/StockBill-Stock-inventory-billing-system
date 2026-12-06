import type BetterSqlite3 from "better-sqlite3";
import { z } from "zod";
import { recordAuditSafe } from "../db/repositories/audit";
import * as expensesRepo from "../db/repositories/expenses";
import { handle } from "./handle";

const listSchema = z
  .object({
    from: z.string().optional(),
    to: z.string().optional(),
    category: z.string().optional(),
  })
  .optional();

const saveSchema = z.object({
  id: z.number().int().positive().optional(),
  expenseDate: z.string(),
  category: z.string(),
  description: z.string(),
  amount: z.number().int().positive(),
});

const deleteSchema = z.object({
  id: z.number().int().positive(),
});

export function register(_db: BetterSqlite3.Database): void {
  handle("expenses:list", listSchema, { auth: true, roles: ["owner"] }, (input, ctx) => {
    return expensesRepo.listExpenses(ctx.db, input);
  });

  handle("expenses:save", saveSchema, { auth: true, roles: ["owner"] }, (input, ctx) => {
    const saved = expensesRepo.saveExpense(ctx.db, input, ctx.session?.username ?? "owner");
    recordAuditSafe(ctx.db, ctx.session, {
      action: input.id ? "EXPENSE_UPDATED" : "EXPENSE_CREATED",
      entityType: "expense",
      entityId: saved.id,
      summary: `${saved.category}: ${saved.description} (${(saved.amount / 100).toFixed(2)})`,
    });
    return saved;
  });

  handle("expenses:delete", deleteSchema, { auth: true, roles: ["owner"] }, (input, ctx) => {
    const result = expensesRepo.deleteExpense(ctx.db, input.id);
    recordAuditSafe(ctx.db, ctx.session, {
      action: "EXPENSE_DELETED",
      entityType: "expense",
      entityId: input.id,
      summary: `Deleted expense #${input.id}`,
    });
    return result;
  });
}
