import type BetterSqlite3 from "better-sqlite3";
import { z } from "zod";
import { recordAuditSafe } from "../db/repositories/audit";
import * as customersRepo from "../db/repositories/customers";
import { formatCard } from "../domain/money";
import { handle } from "./handle";

const saveSchema = z.object({
  id: z.number().int().positive().optional(),
  name: z.string(),
  phone: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
});

const recordPaymentSchema = z.object({
  customerId: z.number().int().positive(),
  amount: z.number().int().positive(),
  note: z.string().max(200).nullable().optional(),
});

export function register(_db: BetterSqlite3.Database): void {
  handle("customers:listActive", z.void(), { auth: true }, (_input, ctx) => {
    return customersRepo.listActiveCustomers(ctx.db);
  });

  handle(
    "customers:list",
    z.object({ search: z.string().optional() }).optional(),
    { auth: true },
    (input, ctx) => {
      return customersRepo.listCustomers(ctx.db, input ?? {});
    },
  );

  handle("customers:get", z.object({ id: z.number().int().positive() }), { auth: true }, (input, ctx) => {
    return customersRepo.getCustomerDetail(ctx.db, input.id);
  });

  handle("customers:save", saveSchema, { auth: true }, (input, ctx) => {
    const saved = customersRepo.saveCustomer(ctx.db, {
      id: input.id,
      name: input.name,
      phone: input.phone ?? null,
      address: input.address ?? null,
      notes: input.notes ?? null,
    });
    recordAuditSafe(ctx.db, ctx.session, {
      action: input.id ? "CUSTOMER_UPDATED" : "CUSTOMER_CREATED",
      entityType: "customer",
      entityId: saved.id,
      summary: `Saved customer ${saved.name}`,
    });
    return saved;
  });

  handle(
    "customers:delete",
    z.object({ id: z.number().int().positive() }),
    { auth: true, roles: ["owner"] },
    (input, ctx) => {
      const res = customersRepo.deleteCustomer(ctx.db, input.id);
      recordAuditSafe(ctx.db, ctx.session, {
        action: "CUSTOMER_DELETED",
        entityType: "customer",
        entityId: input.id,
        summary: `Customer #${input.id} ${res.result}`,
      });
      return res;
    },
  );

  handle("customers:recordPayment", recordPaymentSchema, { auth: true }, (input, ctx) => {
    const detail = customersRepo.recordCustomerPayment(ctx.db, input);
    recordAuditSafe(ctx.db, ctx.session, {
      action: "KHATA_PAYMENT",
      entityType: "customer",
      entityId: detail.id,
      summary: `Received ${formatCard(input.amount)} from ${detail.name}`,
    });
    return detail;
  });
}
