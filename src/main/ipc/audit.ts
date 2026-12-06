import type BetterSqlite3 from "better-sqlite3";
import { z } from "zod";
import { listAuditLogs } from "../db/repositories/audit";
import { createHandler, handle } from "./handle";

export const listAuditSchema = z
  .object({
    limit: z.number().int().min(1).max(500).optional(),
    entityType: z.string().max(40).optional(),
    actor: z.string().max(60).optional(),
  })
  .optional();

export const listAuditLogsHandler = createHandler(
  listAuditSchema,
  { auth: true, roles: ["owner"] },
  (input, ctx) => {
    return listAuditLogs(ctx.db, input);
  },
);

export function register(_db: BetterSqlite3.Database): void {
  handle("audit:list", listAuditSchema, { auth: true, roles: ["owner"] }, (input, ctx) => {
    return listAuditLogs(ctx.db, input);
  });
}
