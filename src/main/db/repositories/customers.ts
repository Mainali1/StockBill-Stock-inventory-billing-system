import type BetterSqlite3 from "better-sqlite3";
import type {
  CustomerDetailDto,
  CustomerInput,
  CustomerPaymentDto,
  CustomerSummaryDto,
} from "@shared/ipc/customers";
import type { PaymentMethod, SaleBillDto, SaleBillItemDto } from "@shared/ipc/sales";
import { nowDbDateTime } from "../../domain/dates";
import { DomainError } from "../../domain/errors";
import { formatCard } from "../../domain/money";
import { escapeLike } from "../sql";

export function getCustomerDue(db: BetterSqlite3.Database, customerId: number): number {
  const creditRow = db
    .prepare<[number], { creditTotal: number }>(
      `SELECT COALESCE(SUM(
         CASE
           WHEN payment_method = 'CREDIT' THEN total
           WHEN payment_method = 'SPLIT' THEN credit_amount
           ELSE 0
         END
       ), 0) AS creditTotal
       FROM sale_bills
       WHERE customer_id = ? AND voided_at IS NULL`,
    )
    .get(customerId);

  const paidRow = db
    .prepare<[number], { paidTotal: number }>(
      `SELECT COALESCE(SUM(amount), 0) AS paidTotal
       FROM customer_payments
       WHERE customer_id = ?`,
    )
    .get(customerId);

  const creditNotesRow = db
    .prepare<[number], { noteTotal: number }>(
      `SELECT COALESCE(SUM(r.total_refund), 0) AS noteTotal
       FROM sale_returns r
       JOIN sale_bills b ON b.id = r.bill_id
       WHERE b.customer_id = ? AND b.voided_at IS NULL AND r.refund_method = 'CREDIT_NOTE'`,
    )
    .get(customerId);

  const creditTotal = creditRow?.creditTotal ?? 0;
  const paidTotal = paidRow?.paidTotal ?? 0;
  const noteTotal = creditNotesRow?.noteTotal ?? 0;
  return Math.max(0, creditTotal - paidTotal - noteTotal);
}

export function getTotalCustomerDue(db: BetterSqlite3.Database): number {
  const active = db
    .prepare<[], { id: number }>("SELECT id FROM customers WHERE archived = 0")
    .all();
  return active.reduce((acc, row) => acc + getCustomerDue(db, row.id), 0);
}

export function listActiveCustomers(
  db: BetterSqlite3.Database,
): { id: number; name: string; due: number }[] {
  const rows = db
    .prepare<[], { id: number; name: string }>(
      "SELECT id, name FROM customers WHERE archived = 0 ORDER BY name COLLATE NOCASE ASC",
    )
    .all();
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    due: getCustomerDue(db, r.id),
  }));
}

export function listCustomers(
  db: BetterSqlite3.Database,
  filter?: { search?: string },
): { customers: CustomerSummaryDto[]; totalDue: number } {
  let sql = `
    SELECT
      c.id,
      c.name,
      c.phone,
      c.address,
      (
        SELECT substr(MAX(b.sold_at), 1, 10)
        FROM sale_bills b
        WHERE b.customer_id = c.id AND b.voided_at IS NULL
      ) AS lastPurchaseDate
    FROM customers c
    WHERE c.archived = 0
  `;
  const params: string[] = [];

  if (filter?.search && filter.search.trim().length > 0) {
    const escaped = escapeLike(filter.search.trim());
    const pat = `%${escaped}%`;
    sql += ` AND (c.name LIKE ? ESCAPE '\\' OR COALESCE(c.phone, '') LIKE ? ESCAPE '\\' OR COALESCE(c.address, '') LIKE ? ESCAPE '\\')`;
    params.push(pat, pat, pat);
  }

  const rows = db.prepare(sql).all(...params) as {
    id: number;
    name: string;
    phone: string | null;
    address: string | null;
    lastPurchaseDate: string | null;
  }[];

  const customers: CustomerSummaryDto[] = rows
    .map((r) => ({
      id: r.id,
      name: r.name,
      phone: r.phone,
      address: r.address,
      due: getCustomerDue(db, r.id),
      lastPurchaseDate: r.lastPurchaseDate ?? null,
    }))
    .sort((a, b) => b.due - a.due || a.name.localeCompare(b.name));

  const totalDue = customers.reduce((acc, c) => acc + c.due, 0);
  return { customers, totalDue };
}

export function getCustomerDetail(db: BetterSqlite3.Database, id: number): CustomerDetailDto {
  const customer = db
    .prepare<
      [number],
      { id: number; name: string; phone: string | null; address: string | null; notes: string | null; archived: number }
    >("SELECT id, name, phone, address, notes, archived FROM customers WHERE id = ?")
    .get(id);

  if (!customer || customer.archived === 1) {
    throw new DomainError("NOT_FOUND", "Customer not found.");
  }

  const billRows = db
    .prepare<
      [number],
      {
        id: number;
        billNo: string;
        soldAt: string;
        customerId: number | null;
        paymentMethod: PaymentMethod;
        cashAmount: number;
        qrAmount: number;
        creditAmount: number;
        subtotal: number;
        discount: number;
        taxRate: number;
        taxAmount: number;
        total: number;
        voidedAt: string | null;
        voidedBy: string | null;
        voidReason: string | null;
      }
    >(
      `SELECT
         id,
         bill_no AS billNo,
         sold_at AS soldAt,
         customer_id AS customerId,
         payment_method AS paymentMethod,
         cash_amount AS cashAmount,
         qr_amount AS qrAmount,
         credit_amount AS creditAmount,
         subtotal,
         discount,
         tax_rate AS taxRate,
         tax_amount AS taxAmount,
         total,
         voided_at AS voidedAt,
         voided_by AS voidedBy,
         void_reason AS voidReason
       FROM sale_bills
       WHERE customer_id = ?
       ORDER BY sold_at DESC, id DESC`,
    )
    .all(id);

  const itemStmt = db.prepare<[number], SaleBillItemDto>(
    `SELECT
       bi.product_id AS productId,
       p.name AS productName,
       bi.quantity,
       bi.unit_price AS unitPrice,
       CAST(ROUND(bi.quantity * bi.unit_price) AS INTEGER) AS lineTotal
     FROM sale_bill_items bi
     JOIN products p ON p.id = bi.product_id
     WHERE bi.bill_id = ?
     ORDER BY bi.id ASC`,
  );

  const returnTotalStmt = db.prepare<[number], { returnedAmount: number }>(
    "SELECT COALESCE(SUM(total_refund), 0) AS returnedAmount FROM sale_returns WHERE bill_id = ?",
  );

  const bills: SaleBillDto[] = billRows.map((b) => ({
    ...b,
    customerName: customer.name,
    items: itemStmt.all(b.id),
    returnedAmount: returnTotalStmt.get(b.id)?.returnedAmount ?? 0,
  }));

  const payments = db
    .prepare<[number], CustomerPaymentDto>(
      `SELECT id, customer_id AS customerId, amount, note, paid_at AS paidAt
       FROM customer_payments
       WHERE customer_id = ?
       ORDER BY paid_at DESC, id DESC`,
    )
    .all(id);

  return {
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    address: customer.address,
    notes: customer.notes,
    due: getCustomerDue(db, id),
    bills,
    payments,
  };
}

export function saveCustomer(db: BetterSqlite3.Database, input: CustomerInput): CustomerDetailDto {
  const name = input.name?.trim() ?? "";
  if (!name) {
    throw new DomainError("VALIDATION", "Customer name is required.", {
      name: "Customer name is required.",
    });
  }

  const phone = input.phone?.trim() || null;
  const address = input.address?.trim() || null;
  const notes = input.notes?.trim() || null;

  if (input.id) {
    const existing = db
      .prepare<[number], { archived: number }>("SELECT archived FROM customers WHERE id = ?")
      .get(input.id);
    if (!existing || existing.archived === 1) {
      throw new DomainError("NOT_FOUND", "Customer not found.");
    }
    db.prepare<[string, string | null, string | null, string | null, number]>(
      "UPDATE customers SET name = ?, phone = ?, address = ?, notes = ? WHERE id = ?",
    ).run(name, phone, address, notes, input.id);
    return getCustomerDetail(db, input.id);
  }

  const info = db
    .prepare<[string, string | null, string | null, string | null, string]>(
      "INSERT INTO customers (name, phone, address, notes, archived, created_at) VALUES (?, ?, ?, ?, 0, ?)",
    )
    .run(name, phone, address, notes, nowDbDateTime());

  return getCustomerDetail(db, Number(info.lastInsertRowid));
}

export function deleteCustomer(
  db: BetterSqlite3.Database,
  id: number,
): { result: "deleted" | "archived" } {
  const existing = db
    .prepare<[number], { id: number; archived: number }>("SELECT id, archived FROM customers WHERE id = ?")
    .get(id);
  if (!existing || existing.archived === 1) {
    throw new DomainError("NOT_FOUND", "Customer not found.");
  }

  const due = getCustomerDue(db, id);
  if (due > 0) {
    throw new DomainError("RULE", "Cannot delete a customer with an unpaid credit balance.");
  }

  const hasBills =
    (db.prepare<[number], { cnt: number }>("SELECT COUNT(*) AS cnt FROM sale_bills WHERE customer_id = ?").get(id)?.cnt ??
      0) > 0;
  const hasPayments =
    (db
      .prepare<[number], { cnt: number }>("SELECT COUNT(*) AS cnt FROM customer_payments WHERE customer_id = ?")
      .get(id)?.cnt ?? 0) > 0;

  if (hasBills || hasPayments) {
    db.prepare("UPDATE customers SET archived = 1 WHERE id = ?").run(id);
    return { result: "archived" };
  }

  db.prepare("DELETE FROM customers WHERE id = ?").run(id);
  return { result: "deleted" };
}

export function recordCustomerPayment(
  db: BetterSqlite3.Database,
  input: { customerId: number; amount: number; note?: string | null },
): CustomerDetailDto {
  if (!Number.isInteger(input.amount) || input.amount <= 0) {
    throw new DomainError("VALIDATION", "Enter an amount greater than 0.", {
      amount: "Enter an amount greater than 0.",
    });
  }

  const existing = db
    .prepare<[number], { id: number; archived: number }>("SELECT id, archived FROM customers WHERE id = ?")
    .get(input.customerId);
  if (!existing || existing.archived === 1) {
    throw new DomainError("NOT_FOUND", "Customer not found.");
  }

  const due = getCustomerDue(db, input.customerId);
  if (input.amount > due) {
    throw new DomainError("RULE", `Payment exceeds balance due (${formatCard(due)}).`);
  }

  db.prepare<[number, number, string | null, string]>(
    "INSERT INTO customer_payments (customer_id, amount, note, paid_at) VALUES (?, ?, ?, ?)",
  ).run(input.customerId, input.amount, input.note?.trim() || null, nowDbDateTime());

  return getCustomerDetail(db, input.customerId);
}
