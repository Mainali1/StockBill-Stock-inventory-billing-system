import type BetterSqlite3 from "better-sqlite3";
import { z } from "zod";
import { recordAuditSafe } from "../db/repositories/audit";
import * as shiftsRepo from "../db/repositories/shifts";
import { formatCard } from "../domain/money";
import { handle } from "./handle";

const openSchema = z.object({
  openingCash: z.number().int().nonnegative(),
  openedAt: z.string().optional(),
});

const closeSchema = z.object({
  countedCash: z.number().int().nonnegative(),
  notes: z.string().max(240).nullable().optional(),
  closedAt: z.string().optional(),
});

const historySchema = z
  .object({
    limit: z.number().int().min(1).max(200).optional(),
  })
  .optional();

export function register(_db: BetterSqlite3.Database): void {
  handle("shifts:current", z.void(), { auth: true }, (_input, ctx) => {
    return shiftsRepo.getCurrentShift(ctx.db);
  });

  handle("shifts:open", openSchema, { auth: true }, (input, ctx) => {
    const shift = shiftsRepo.openShift(ctx.db, input, ctx.session?.username ?? "owner");
    recordAuditSafe(ctx.db, ctx.session, {
      action: "SHIFT_OPENED",
      entityType: "shift",
      entityId: shift.id,
      summary: `Opened cash shift #${shift.id} with ${formatCard(shift.openingCash)}`,
    });
    return shift;
  });

  handle("shifts:close", closeSchema, { auth: true }, (input, ctx) => {
    const closed = shiftsRepo.closeShift(ctx.db, input, ctx.session?.username ?? "owner");
    recordAuditSafe(ctx.db, ctx.session, {
      action: "SHIFT_CLOSED",
      entityType: "shift",
      entityId: closed.id,
      summary: `Closed shift #${closed.id} — variance ${formatCard(Number(closed.variance ?? 0))}`,
    });
    return closed;
  });

  handle("shifts:history", historySchema, { auth: true }, (input, ctx) => {
    return shiftsRepo.listShiftHistory(ctx.db, input?.limit ?? 30);
  });
}
