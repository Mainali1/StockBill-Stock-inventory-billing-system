import type BetterSqlite3 from "better-sqlite3";
import type {
  DaySalesDto,
  PaymentMethod,
  SaleBillDto,
  SaleBillItemDto,
  SalePickerProductDto,
  SaleReturnDto,
  SaleReturnItemDto,
  SaleRowDto,
  SalesCreateReturnInput,
  SalesSaveInput,
} from "@shared/ipc/sales";
import { isFractionalUnit, isValidUnitQty, lineAmount, roundQty } from "@shared/units";
import { addDays, hourOf, isValidDateTime, nowDbDateTime } from "../../domain/dates";
import { DomainError } from "../../domain/errors";
import * as settingsRepo from "./settings";
import { getById, listForPicker, type ProductRecord } from "./products";

export function getPickerData(
  db: BetterSqlite3.Database,
  filter: { search?: string; category?: string | null },
): { products: SalePickerProductDto[]; categories: string[] } {
  const products = listForPicker(db, filter);
  const catRows = db
    .prepare<[], { category: string }>(
      "SELECT DISTINCT category FROM products WHERE archived = 0 ORDER BY category COLLATE NOCASE ASC",
    )
    .all();

  return { products, categories: catRows.map((r) => r.category) };
}

function getReturnsForBillId(db: BetterSqlite3.Database, billId: number): SaleReturnDto[] {
  const returnRows = db
    .prepare<
      [number],
      {
        id: number;
        returnNo: string;
        billId: number;
        billNo: string;
        returnedAt: string;
        refundMethod: "CASH" | "QR" | "CREDIT_NOTE";
        totalRefund: number;
        reason: string | null;
      }
    >(
      `SELECT
         id,
         return_no AS returnNo,
         bill_id AS billId,
         bill_no AS billNo,
         returned_at AS returnedAt,
         refund_method AS refundMethod,
         total_refund AS totalRefund,
         reason
       FROM sale_returns
       WHERE bill_id = ?
       ORDER BY id DESC`,
    )
    .all(billId);

  const itemStmt = db.prepare<[number], SaleReturnItemDto>(
    `SELECT
       ri.product_id AS productId,
       p.name AS productName,
       COALESCE(p.unit, 'pcs') AS unit,
       ri.quantity,
       ri.unit_price AS unitPrice,
       CAST(ROUND(ri.quantity * ri.unit_price) AS INTEGER) AS lineTotal
     FROM sale_return_items ri
     JOIN products p ON p.id = ri.product_id
     WHERE ri.return_id = ?
     ORDER BY ri.id ASC`,
  );

  return returnRows.map((r) => ({
    ...r,
    items: itemStmt.all(r.id),
  }));
}

export function getBillByNo(db: BetterSqlite3.Database, billNo: string): SaleBillDto {
  const bill = db
    .prepare<
      [string],
      {
        id: number;
        billNo: string;
        soldAt: string;
        customerId: number | null;
        customerName: string | null;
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
         b.id,
         b.bill_no AS billNo,
         b.sold_at AS soldAt,
         b.customer_id AS customerId,
         c.name AS customerName,
         b.payment_method AS paymentMethod,
         b.cash_amount AS cashAmount,
         b.qr_amount AS qrAmount,
         b.credit_amount AS creditAmount,
         b.subtotal,
         b.discount,
         b.tax_rate AS taxRate,
         b.tax_amount AS taxAmount,
         b.total,
         b.voided_at AS voidedAt,
         b.voided_by AS voidedBy,
         b.void_reason AS voidReason
       FROM sale_bills b
       LEFT JOIN customers c ON c.id = b.customer_id
       WHERE b.bill_no = ?`,
    )
    .get(billNo);

  if (!bill) {
    throw new DomainError("NOT_FOUND", "Receipt not found.");
  }

  const items = db
    .prepare<[number], SaleBillItemDto>(
      `SELECT
         bi.product_id AS productId,
         p.name AS productName,
         COALESCE(p.unit, 'pcs') AS unit,
         bi.quantity,
         bi.unit_price AS unitPrice,
         CAST(ROUND(bi.quantity * bi.unit_price) AS INTEGER) AS lineTotal
       FROM sale_bill_items bi
       JOIN products p ON p.id = bi.product_id
       WHERE bi.bill_id = ?
       ORDER BY bi.id ASC`,
    )
    .all(bill.id);

  const returns = getReturnsForBillId(db, bill.id);
  const returnedAmount = returns.reduce((acc, r) => acc + r.totalRefund, 0);

  return {
    ...bill,
    items,
    returns,
    returnedAmount,
  };
}

export function getDaySales(db: BetterSqlite3.Database, date: string): DaySalesDto {
  const nextDate = addDays(date, 1);
  const start = `${date} 00:00`;
  const end = `${nextDate} 00:00`;

  const rows = db
    .prepare<
      [string, string],
      {
        id: number;
        product_id: number;
        product_name: string;
        unit: string | null;
        quantity: number;
        unit_price: number;
        unit_cost: number;
        sold_at: string;
        bill_no: string | null;
      }
    >(
      `SELECT s.id, s.product_id, p.name as product_name, p.unit, s.quantity, s.unit_price, s.unit_cost, s.sold_at, s.bill_no
       FROM sales s
       JOIN products p ON s.product_id = p.id
       LEFT JOIN sale_bills b ON b.bill_no = s.bill_no
       WHERE s.sold_at >= ? AND s.sold_at < ?
         AND (b.id IS NULL OR b.voided_at IS NULL)
       ORDER BY s.sold_at ASC, s.id ASC`,
    )
    .all(start, end);

  const billMap = new Map<
    string,
    { paymentMethod: PaymentMethod; customerName: string | null }
  >();
  const dayBillNos = db
    .prepare<[string, string], { billNo: string }>(
      `SELECT bill_no AS billNo FROM sale_bills WHERE sold_at >= ? AND sold_at < ? ORDER BY sold_at DESC, id DESC`,
    )
    .all(start, end);

  const bills: SaleBillDto[] = [];
  for (const row of dayBillNos) {
    const bill = getBillByNo(db, row.billNo);
    bills.push(bill);
    billMap.set(bill.billNo, {
      paymentMethod: bill.paymentMethod,
      customerName: bill.customerName,
    });
  }

  let total = 0;
  let profit = 0;
  const hourly = new Array<number>(24).fill(0);
  const saleRows: SaleRowDto[] = [];

  for (const r of rows) {
    const lineTotal = lineAmount(r.quantity, r.unit_price);
    const lineCost = lineAmount(r.quantity, r.unit_cost);
    const lineProfit = lineTotal - lineCost;

    total += lineTotal;
    profit += lineProfit;

    const hr = hourOf(r.sold_at);
    if (hr >= 0 && hr < 24) {
      hourly[hr] = (hourly[hr] ?? 0) + lineTotal;
    }

    const billMeta = r.bill_no ? billMap.get(r.bill_no) : undefined;
    saleRows.push({
      id: r.id,
      soldAt: r.sold_at,
      productId: r.product_id,
      productName: r.product_name,
      unit: r.unit ?? "pcs",
      quantity: r.quantity,
      unitPrice: r.unit_price,
      unitCost: r.unit_cost,
      lineTotal,
      profit: lineProfit,
      billNo: r.bill_no,
      paymentMethod: billMeta?.paymentMethod,
      customerName: billMeta?.customerName,
    });
  }

  const dayReturnIds = db
    .prepare<[string, string], { id: number; billId: number }>(
      `SELECT r.id, r.bill_id AS billId
       FROM sale_returns r
       JOIN sale_bills b ON b.id = r.bill_id
       WHERE r.returned_at >= ? AND r.returned_at < ? AND b.voided_at IS NULL
       ORDER BY r.id DESC`,
    )
    .all(start, end);

  const returns: SaleReturnDto[] = [];
  const seenReturnIds = new Set<number>();
  for (const dr of dayReturnIds) {
    const billReturns = getReturnsForBillId(db, dr.billId);
    for (const br of billReturns) {
      if (br.returnedAt >= start && br.returnedAt < end && !seenReturnIds.has(br.id)) {
        seenReturnIds.add(br.id);
        returns.push(br);
      }
    }
  }

  return {
    date,
    total,
    profit,
    count: rows.length,
    hourly,
    rows: saleRows,
    bills,
    returns,
  };
}

export function saveSale(db: BetterSqlite3.Database, input: SalesSaveInput): DaySalesDto {
  if (!isValidDateTime(input.soldAt)) {
    throw new DomainError("VALIDATION", "Enter a valid date and time.");
  }

  if (!input.lines || input.lines.length === 0) {
    throw new DomainError("VALIDATION", "Add at least one item.");
  }

  for (const line of input.lines) {
    if (typeof line.quantity !== "number" || !Number.isFinite(line.quantity) || line.quantity <= 0) {
      throw new DomainError("VALIDATION", "Enter a quantity greater than 0.");
    }
    if (!Number.isInteger(line.unitPrice) || line.unitPrice < 0) {
      throw new DomainError("VALIDATION", "Enter an amount of 0 or more, with at most 2 decimals.");
    }
  }

  const paymentMethod: PaymentMethod = input.paymentMethod ?? "CASH";
  const customerId = input.customerId ?? null;
  if (customerId !== null) {
    const cust = db
      .prepare<[number], { id: number; archived: number }>(
        "SELECT id, archived FROM customers WHERE id = ?",
      )
      .get(customerId);
    if (!cust || cust.archived === 1) {
      throw new DomainError("NOT_FOUND", "Customer not found.");
    }
  }

  const productCache = new Map<number, ProductRecord>();
  const requiredStockMap = new Map<number, number>();
  for (const line of input.lines) {
    let product = productCache.get(line.productId);
    if (!product) {
      const fetched = getById(db, line.productId);
      if (!fetched || fetched.archived === 1) {
        throw new DomainError("NOT_FOUND", "Product not found.");
      }
      product = fetched;
      productCache.set(line.productId, product);
    }
    if (!isValidUnitQty(line.quantity, product.unit, { positive: true })) {
      throw new DomainError(
        "VALIDATION",
        isFractionalUnit(product.unit)
          ? "Enter a quantity greater than 0 (up to 3 decimals)."
          : "Enter a whole number of 1 or more.",
      );
    }
    requiredStockMap.set(
      line.productId,
      roundQty((requiredStockMap.get(line.productId) ?? 0) + line.quantity),
    );
  }

  let subtotal = 0;
  for (const line of input.lines) {
    const product = productCache.get(line.productId)!;
    const needed = requiredStockMap.get(line.productId) ?? 0;
    if (needed > product.quantity + 1e-9) {
      throw new DomainError("RULE", `Only ${product.quantity} of ${product.name} in stock.`);
    }
    subtotal += lineAmount(line.quantity, line.unitPrice);
  }

  const discount = Math.max(0, Math.min(subtotal, Math.round(input.discount ?? 0)));
  const taxable = Math.max(0, subtotal - discount);
  const savedRate = Number(settingsRepo.get(db, "default_tax_rate") ?? "13");
  const defaultTaxRate = Number.isFinite(savedRate) ? savedRate : 13;
  const taxRate = input.applyTax ? (input.taxRate ?? defaultTaxRate) : 0;
  const taxAmount = taxRate > 0 ? Math.round((taxable * taxRate) / 100) : 0;
  const total = taxable + taxAmount;

  let cashAmount = 0;
  let qrAmount = 0;
  let creditAmount = 0;

  if (paymentMethod === "CASH") {
    cashAmount = total;
  } else if (paymentMethod === "QR") {
    qrAmount = total;
  } else if (paymentMethod === "CREDIT") {
    if (!customerId) {
      throw new DomainError("VALIDATION", "Select a customer to record a Credit (Khata) sale.");
    }
    creditAmount = total;
  } else {
    cashAmount = input.cashAmount ?? 0;
    qrAmount = input.qrAmount ?? 0;
    creditAmount = input.creditAmount ?? 0;
    if (
      !Number.isInteger(cashAmount) ||
      cashAmount < 0 ||
      !Number.isInteger(qrAmount) ||
      qrAmount < 0 ||
      !Number.isInteger(creditAmount) ||
      creditAmount < 0
    ) {
      throw new DomainError("VALIDATION", "Split payment amounts must be 0 or more.");
    }
    if (cashAmount + qrAmount + creditAmount !== total) {
      throw new DomainError("VALIDATION", "Split payments must equal the bill total.");
    }
    if (creditAmount > 0 && !customerId) {
      throw new DomainError("VALIDATION", "Select a customer when part of the split is on Credit.");
    }
  }

  const datePart = input.soldAt.slice(0, 10);

  const runTransaction = db.transaction(() => {
    const seqRow = db
      .prepare<[], { nextId: number }>("SELECT COALESCE(MAX(id), 0) + 1 AS nextId FROM sale_bills")
      .get();
    const nextSeq = seqRow?.nextId ?? 1;
    const billNo = `BILL-${String(nextSeq).padStart(4, "0")}`;

    const billInfo = db
      .prepare<
        [
          string,
          string,
          number | null,
          PaymentMethod,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
        ]
      >(
        `INSERT INTO sale_bills
           (bill_no, sold_at, customer_id, payment_method, cash_amount, qr_amount, credit_amount, subtotal, discount, tax_rate, tax_amount, total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        billNo,
        input.soldAt,
        customerId,
        paymentMethod,
        cashAmount,
        qrAmount,
        creditAmount,
        subtotal,
        discount,
        taxRate,
        taxAmount,
        total,
      );

    const billId = Number(billInfo.lastInsertRowid);
    const insertBillItemStmt = db.prepare<[number, number, number, number, number]>(
      `INSERT INTO sale_bill_items (bill_id, product_id, quantity, unit_price, unit_cost)
       VALUES (?, ?, ?, ?, ?)`,
    );

    const insertStmt = db.prepare<[number, number, number, number, string, string]>(
      `INSERT INTO sales (product_id, quantity, unit_price, unit_cost, sold_at, bill_no)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );

    const updateStockStmt = db.prepare<[number, number]>(
      "UPDATE products SET quantity = ROUND(MAX(0, quantity - ?), 3) WHERE id = ?",
    );

    for (const line of input.lines) {
      const product = productCache.get(line.productId)!;
      const qty = roundQty(line.quantity);
      insertBillItemStmt.run(billId, line.productId, qty, line.unitPrice, product.cost);
      insertStmt.run(line.productId, qty, line.unitPrice, product.cost, input.soldAt, billNo);
    }

    for (const [prodId, qty] of requiredStockMap.entries()) {
      updateStockStmt.run(roundQty(qty), prodId);
    }
  });

  runTransaction();

  return getDaySales(db, datePart);
}

export function createSaleReturn(
  db: BetterSqlite3.Database,
  input: SalesCreateReturnInput,
): SaleReturnDto {
  if (!isValidDateTime(input.returnedAt)) {
    throw new DomainError("VALIDATION", "Enter a valid return date and time.");
  }
  if (!input.items || input.items.length === 0) {
    throw new DomainError("VALIDATION", "Select at least one item to return.");
  }

  const bill = getBillByNo(db, input.billNo);
  if (bill.voidedAt) {
    throw new DomainError("RULE", "Voided bills cannot have returns recorded against them.");
  }
  if (input.refundMethod === "CREDIT_NOTE" && !bill.customerId) {
    throw new DomainError(
      "VALIDATION",
      "Credit note refunds require a customer attached to the original bill.",
    );
  }

  const billedQtyByProduct = new Map<number, { quantity: number; unitPrice: number; unit?: string }>();
  for (const item of bill.items) {
    const existing = billedQtyByProduct.get(item.productId);
    if (existing) {
      existing.quantity = roundQty(existing.quantity + item.quantity);
    } else {
      billedQtyByProduct.set(item.productId, {
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        unit: item.unit,
      });
    }
  }

  const alreadyReturnedMap = new Map<number, number>();
  for (const ret of bill.returns ?? []) {
    for (const item of ret.items) {
      alreadyReturnedMap.set(
        item.productId,
        roundQty((alreadyReturnedMap.get(item.productId) ?? 0) + item.quantity),
      );
    }
  }

  const consolidatedRequest = new Map<number, number>();
  for (const req of input.items) {
    const billed = billedQtyByProduct.get(req.productId);
    if (!billed) {
      throw new DomainError("RULE", "Returned item is not present on this bill.");
    }
    if (!isValidUnitQty(req.quantity, billed.unit, { positive: true })) {
      throw new DomainError(
        "VALIDATION",
        isFractionalUnit(billed.unit)
          ? "Return quantity must be greater than 0 (up to 3 decimals)."
          : "Return quantity must be 1 or more.",
      );
    }
    consolidatedRequest.set(
      req.productId,
      roundQty((consolidatedRequest.get(req.productId) ?? 0) + req.quantity),
    );
  }

  let rawReturnSubtotal = 0;
  const returnLines: { productId: number; quantity: number; unitPrice: number }[] = [];
  for (const [productId, reqQty] of consolidatedRequest.entries()) {
    const billed = billedQtyByProduct.get(productId);
    if (!billed) {
      throw new DomainError("RULE", "Returned item is not present on this bill.");
    }
    const maxReturnable = roundQty(billed.quantity - (alreadyReturnedMap.get(productId) ?? 0));
    if (reqQty > maxReturnable + 1e-9) {
      throw new DomainError(
        "RULE",
        `Cannot return ${reqQty} unit(s); only ${Math.max(0, maxReturnable)} unit(s) remaining on ${bill.billNo}.`,
      );
    }
    rawReturnSubtotal += lineAmount(reqQty, billed.unitPrice);
    returnLines.push({ productId, quantity: roundQty(reqQty), unitPrice: billed.unitPrice });
  }

  let isReturningAllRemaining = true;
  for (const [productId, billed] of billedQtyByProduct.entries()) {
    const returnedBefore = alreadyReturnedMap.get(productId) ?? 0;
    const returningNow = consolidatedRequest.get(productId) ?? 0;
    if (roundQty(billed.quantity - returnedBefore - returningNow) > 1e-6) {
      isReturningAllRemaining = false;
      break;
    }
  }

  const remainingBillRefundable = Math.max(0, bill.total - (bill.returnedAmount ?? 0));
  let totalRefund = rawReturnSubtotal;
  if (isReturningAllRemaining) {
    totalRefund = remainingBillRefundable;
  } else if (bill.subtotal > 0 && (bill.discount > 0 || bill.taxAmount > 0)) {
    totalRefund = Math.min(
      remainingBillRefundable,
      Math.max(0, Math.round((rawReturnSubtotal * bill.total) / bill.subtotal)),
    );
  } else {
    totalRefund = Math.min(remainingBillRefundable, rawReturnSubtotal);
  }

  const reason = input.reason?.trim() || null;

  const returnId = db.transaction(() => {
    const seqRow = db
      .prepare<[], { nextId: number }>("SELECT COALESCE(MAX(id), 0) + 1 AS nextId FROM sale_returns")
      .get();
    const returnNo = `RET-${String(seqRow?.nextId ?? 1).padStart(4, "0")}`;

    const info = db
      .prepare<[string, number, string, string, string, number, string | null]>(
        `INSERT INTO sale_returns (return_no, bill_id, bill_no, returned_at, refund_method, total_refund, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(returnNo, bill.id, bill.billNo, input.returnedAt, input.refundMethod, totalRefund, reason);
    const id = Number(info.lastInsertRowid);

    const insertReturnItem = db.prepare<[number, number, number, number]>(
      `INSERT INTO sale_return_items (return_id, product_id, quantity, unit_price)
       VALUES (?, ?, ?, ?)`,
    );
    const restoreStock = db.prepare<[number, number]>(
      "UPDATE products SET quantity = ROUND(quantity + ?, 3) WHERE id = ?",
    );

    for (const rl of returnLines) {
      insertReturnItem.run(id, rl.productId, rl.quantity, rl.unitPrice);
      restoreStock.run(rl.quantity, rl.productId);
    }

    return id;
  })();

  const created = getReturnsForBillId(db, bill.id).find((r) => r.id === returnId);
  if (!created) {
    throw new DomainError("INTERNAL", "Failed to save return record.");
  }
  return created;
}

export function voidSaleBill(
  db: BetterSqlite3.Database,
  input: { billNo: string; reason: string },
  actorUsername: string,
): SaleBillDto {
  const reason = input.reason?.trim() ?? "";
  if (reason.length < 3) {
    throw new DomainError("VALIDATION", "Enter a reason (at least 3 characters) to void this bill.", {
      reason: "Enter a reason (at least 3 characters).",
    });
  }

  const bill = getBillByNo(db, input.billNo);
  if (bill.voidedAt) {
    throw new DomainError("RULE", `Bill ${bill.billNo} has already been voided.`);
  }

  const alreadyReturnedMap = new Map<number, number>();
  for (const ret of bill.returns ?? []) {
    for (const item of ret.items) {
      alreadyReturnedMap.set(
        item.productId,
        roundQty((alreadyReturnedMap.get(item.productId) ?? 0) + item.quantity),
      );
    }
  }

  const restoreByProduct = new Map<number, number>();
  for (const item of bill.items) {
    restoreByProduct.set(
      item.productId,
      roundQty((restoreByProduct.get(item.productId) ?? 0) + item.quantity),
    );
  }
  for (const [productId, returnedQty] of alreadyReturnedMap.entries()) {
    const billedQty = restoreByProduct.get(productId) ?? 0;
    restoreByProduct.set(productId, Math.max(0, roundQty(billedQty - returnedQty)));
  }

  const voidedAt = nowDbDateTime();
  db.transaction(() => {
    const restoreStockStmt = db.prepare<[number, number]>(
      "UPDATE products SET quantity = ROUND(quantity + ?, 3) WHERE id = ?",
    );
    for (const [productId, restoreQty] of restoreByProduct.entries()) {
      if (restoreQty > 0) {
        restoreStockStmt.run(restoreQty, productId);
      }
    }

    db.prepare<[string, string, string, number]>(
      "UPDATE sale_bills SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?",
    ).run(voidedAt, actorUsername, reason, bill.id);
  })();

  return getBillByNo(db, bill.billNo);
}

export function updateSale(
  _db: BetterSqlite3.Database,
  _input: { id: number; quantity: number; unitPrice: number; soldAt: string },
): void {
  throw new DomainError(
    "RULE",
    "Finalized sales bills cannot be edited. Void the bill or record a sales return instead.",
  );
}

export function deleteSale(_db: BetterSqlite3.Database, _id: number): void {
  throw new DomainError(
    "RULE",
    "Finalized sales bills cannot be deleted. Void the bill or record a sales return instead.",
  );
}
