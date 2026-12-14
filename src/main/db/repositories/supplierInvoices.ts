import type BetterSqlite3 from "better-sqlite3";
import { isFractionalUnit, isValidUnitQty, lineAmount, roundQty } from "@shared/units";
import { DomainError } from "../../domain/errors";
import { nowDbDateTime, isValidDate } from "../../domain/dates";
import { formatCard } from "../../domain/money";
import { getSupplierDetail } from "./suppliersAdmin";
import type { InvoiceDto, InvoiceInput, SupplierDetailDto } from "@shared/ipc/suppliers";

export function createInvoice(
  db: BetterSqlite3.Database,
  input: InvoiceInput
): InvoiceDto {
  const supp = db
    .prepare<[number], { id: number; name: string; archived: number }>(
      "SELECT id, name, archived FROM suppliers WHERE id = ?"
    )
    .get(input.supplierId);

  if (!supp || supp.archived === 1) {
    throw new DomainError("NOT_FOUND", "Supplier not found.");
  }

  const invoiceNo = input.invoiceNo?.trim() ?? "";
  if (invoiceNo.length === 0 || invoiceNo.length > 40) {
    throw new DomainError("VALIDATION", "Invoice number is required.", {
      invoiceNo: "Invoice number is required.",
    });
  }

  const existingInv = db
    .prepare<[number, string], { id: number }>(
      "SELECT id FROM supplier_invoices WHERE supplier_id = ? AND invoice_no = ?"
    )
    .get(input.supplierId, invoiceNo);
  if (existingInv) {
    throw new DomainError(
      "CONFLICT",
      "This supplier already has an invoice with that number.",
      { invoiceNo: "This supplier already has an invoice with that number." }
    );
  }

  if (!input.invoiceDate || !isValidDate(input.invoiceDate)) {
    throw new DomainError("VALIDATION", "Enter a valid date.", {
      invoiceDate: "Enter a valid date.",
    });
  }

  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new DomainError("VALIDATION", "Add at least one item.", {
      items: "Add at least one item.",
    });
  }

  const getProductPreStmt = db.prepare<
    [number],
    { name: string; unit: string | null; archived: number }
  >("SELECT name, unit, archived FROM products WHERE id = ?");
  const preloadedProducts = new Map<number, { name: string; unit: string | null; archived: number }>();

  const productIdsSeen = new Set<number>();
  for (const item of input.items) {
    if (productIdsSeen.has(item.productId)) {
      throw new DomainError(
        "VALIDATION",
        "Each product can appear only once per invoice.",
        { items: "Each product can appear only once per invoice." }
      );
    }
    productIdsSeen.add(item.productId);

    const prod = getProductPreStmt.get(item.productId);
    if (!prod || prod.archived === 1) {
      throw new DomainError("NOT_FOUND", "Product not found.");
    }
    preloadedProducts.set(item.productId, prod);

    if (!isValidUnitQty(item.quantity, prod.unit, { positive: true })) {
      const msg = isFractionalUnit(prod.unit)
        ? "Enter a quantity greater than 0 (up to 3 decimals)."
        : "Enter a whole number of 1 or more.";
      throw new DomainError("VALIDATION", msg, {
        quantity: msg,
      });
    }

    if (
      typeof item.unitCost !== "number" ||
      !Number.isInteger(item.unitCost) ||
      item.unitCost < 0
    ) {
      throw new DomainError(
        "VALIDATION",
        "Enter an amount of 0 or more, with at most 2 decimals.",
        { unitCost: "Enter an amount of 0 or more, with at most 2 decimals." }
      );
    }

    const expiryStr = item.expiryDate?.trim() ?? "";
    if (expiryStr.length > 0 && !isValidDate(expiryStr)) {
      throw new DomainError("VALIDATION", "Enter a valid expiry date (YYYY-MM-DD).", {
        items: "Enter a valid expiry date (YYYY-MM-DD).",
      });
    }
  }

  let total = 0;
  for (const item of input.items) {
    total += lineAmount(roundQty(item.quantity), item.unitCost);
  }

  if (
    typeof input.paidNow !== "number" ||
    !Number.isInteger(input.paidNow) ||
    input.paidNow < 0 ||
    input.paidNow > total
  ) {
    throw new DomainError(
      "VALIDATION",
      "Amount paid cannot be more than the invoice total.",
      { paidNow: "Amount paid cannot be more than the invoice total." }
    );
  }

  const runTransaction = db.transaction(() => {
    const createdAt = nowDbDateTime();
    const info = db
      .prepare(`
        INSERT INTO supplier_invoices (supplier_id, invoice_no, invoice_date, total, paid_amount, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(input.supplierId, invoiceNo, input.invoiceDate, total, input.paidNow, createdAt);

    const invoiceId = Number(info.lastInsertRowid);

    const itemsDto: InvoiceDto["items"] = [];

    const insertItemStmt = db.prepare(`
      INSERT INTO supplier_invoice_items (invoice_id, product_id, quantity, unit_cost, batch_no, expiry_date)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const updateProductStmt = db.prepare(`
      UPDATE products
      SET
        quantity = ROUND(quantity + ?, 3),
        cost = ?,
        batch_no = COALESCE(?, batch_no),
        expiry_date = COALESCE(?, expiry_date)
      WHERE id = ? AND archived = 0
    `);

    const insertLinkStmt = db.prepare<[number, number]>(
      "INSERT OR IGNORE INTO supplier_products (supplier_id, product_id) VALUES (?, ?)",
    );
    const backfillPrimaryStmt = db.prepare<[number, number]>(
      "UPDATE products SET supplier_id = COALESCE(supplier_id, ?) WHERE id = ?",
    );

    for (const item of input.items) {
      const prod = preloadedProducts.get(item.productId)!;
      const qty = roundQty(item.quantity);

      const batchNo = item.batchNo?.trim() ? item.batchNo.trim().slice(0, 40) : null;
      const expiryDate = item.expiryDate?.trim() ? item.expiryDate.trim() : null;

      insertItemStmt.run(
        invoiceId,
        item.productId,
        qty,
        item.unitCost,
        batchNo,
        expiryDate,
      );
      const updateResult = updateProductStmt.run(
        qty,
        item.unitCost,
        batchNo,
        expiryDate,
        item.productId,
      );
      if (updateResult.changes === 0) {
        throw new DomainError("NOT_FOUND", "Product not found.");
      }
      insertLinkStmt.run(input.supplierId, item.productId);
      backfillPrimaryStmt.run(input.supplierId, item.productId);

      itemsDto.push({
        productId: item.productId,
        productName: prod.name,
        quantity: qty,
        unitCost: item.unitCost,
        unit: prod.unit ?? "pcs",
        batchNo,
        expiryDate,
      });
    }

    const invoiceDto: InvoiceDto = {
      id: invoiceId,
      supplierId: input.supplierId,
      supplierName: supp.name,
      invoiceNo,
      invoiceDate: input.invoiceDate,
      total,
      paidAmount: input.paidNow,
      status: input.paidNow >= total ? "PAID" : "DUE",
      items: itemsDto,
    };

    return invoiceDto;
  });

  return runTransaction();
}

export function recordPayment(
  db: BetterSqlite3.Database,
  input: { supplierId: number; amount: number }
): SupplierDetailDto {
  if (
    typeof input.amount !== "number" ||
    !Number.isInteger(input.amount) ||
    input.amount <= 0
  ) {
    throw new DomainError("VALIDATION", "Enter an amount greater than 0.", {
      amount: "Enter an amount greater than 0.",
    });
  }

  const supp = db
    .prepare<[number], { id: number; archived: number }>(
      "SELECT id, archived FROM suppliers WHERE id = ?"
    )
    .get(input.supplierId);

  if (!supp || supp.archived === 1) {
    throw new DomainError("NOT_FOUND", "Supplier not found.");
  }

  const runTransaction = db.transaction(() => {
    const dueRow = db.prepare<[number], { due: number }>(`
      SELECT COALESCE(SUM(total - paid_amount), 0) AS due
      FROM supplier_invoices
      WHERE supplier_id = ?
    `).get(input.supplierId);
    const due = dueRow?.due ?? 0;

    if (input.amount > due) {
      throw new DomainError(
        "RULE",
        `Payment is more than the balance due (${formatCard(due)}).`
      );
    }

    const unpaidInvoices = db.prepare<[number], {
      id: number;
      total: number;
      paid_amount: number;
    }>(`
      SELECT id, total, paid_amount
      FROM supplier_invoices
      WHERE supplier_id = ? AND paid_amount < total
      ORDER BY invoice_date ASC, id ASC
    `).all(input.supplierId);

    let remaining = input.amount;
    const updateInvoiceStmt = db.prepare(`
      UPDATE supplier_invoices
      SET paid_amount = paid_amount + ?
      WHERE id = ?
    `);

    const appliedAllocations: { invoiceId: number; amount: number }[] = [];
    for (const inv of unpaidInvoices) {
      if (remaining <= 0) break;
      const invoiceDue = inv.total - inv.paid_amount;
      const paymentForInv = Math.min(remaining, invoiceDue);
      if (paymentForInv > 0) {
        updateInvoiceStmt.run(paymentForInv, inv.id);
        appliedAllocations.push({ invoiceId: inv.id, amount: paymentForInv });
        remaining -= paymentForInv;
      }
    }

    const paymentInfo = db.prepare(`
      INSERT INTO supplier_payments (supplier_id, amount, paid_at)
      VALUES (?, ?, ?)
    `).run(input.supplierId, input.amount, nowDbDateTime());

    const paymentId = Number(paymentInfo.lastInsertRowid);
    const insertAllocStmt = db.prepare<[number, number, number]>(`
      INSERT INTO supplier_payment_allocations (payment_id, invoice_id, amount)
      VALUES (?, ?, ?)
    `);
    for (const alloc of appliedAllocations) {
      insertAllocStmt.run(paymentId, alloc.invoiceId, alloc.amount);
    }

    return getSupplierDetail(db, input.supplierId);
  });

  return runTransaction();
}
