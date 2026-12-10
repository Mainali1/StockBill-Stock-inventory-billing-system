import type BetterSqlite3 from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../db/connection";
import {
  deleteCustomer,
  getCustomerDetail,
  listCustomers,
  recordCustomerPayment,
  saveCustomer,
} from "../db/repositories/customers";
import {
  deleteExpense,
  listExpenses,
  saveExpense,
} from "../db/repositories/expenses";
import {
  adjustProductStock,
  importProductsCsv,
  list as listInventory,
  listStockAdjustments,
  saveProduct,
} from "../db/repositories/inventory";
import {
  createSaleReturn,
  getBillByNo,
  saveSale,
} from "../db/repositories/sales";
import {
  closeShift,
  getCurrentShift,
  listShiftHistory,
  openShift,
} from "../db/repositories/shifts";
import type { Session } from "../session";
import { setSession } from "../session";
import { setDatabase } from "./handle";

vi.mock("electron", () => ({
  app: { getVersion: () => "0.0.0" },
  dialog: { showSaveDialog: vi.fn() },
  ipcMain: { handle: vi.fn() },
}));

import { listAuditLogsHandler } from "./audit";
import { reportsGetHandler } from "./reports";
import { createSaleReturnHandler, saveSaleHandler } from "./sales";

const ownerSession: Session = { userId: 1, username: "owner", role: "owner" };
const clerkSession: Session = { userId: 2, username: "clerk", role: "cashier" };

describe("Commercial Suite Integration Tests (SQLite)", () => {
  let db: BetterSqlite3.Database;

  beforeEach(() => {
    db = openDatabase(":memory:");
    setDatabase(db);
    setSession(ownerSession);

    db.prepare("INSERT INTO suppliers (id, name) VALUES (1, 'Koshi Wholesale')").run();
    db.prepare(
      `INSERT INTO products (id, name, code, category, supplier_id, cost, price, quantity, reorder_level, archived, batch_no, expiry_date)
       VALUES (1, 'Basmati Rice 5kg', 'RICE5', 'Grocery', 1, 90000, 120000, 30, 10, 0, 'B-100', '2029-12-31'),
              (2, 'Milk Powder 500g', 'MILK5', 'Dairy', 1, 30000, 45000, 12, 5, 0, 'B-200', '2025-01-01')`,
    ).run();
  });

  it("AUD-1: records staff audit logs on actions and enforces owner-only access", async () => {
    const saveRes = await saveSaleHandler(
      {
        soldAt: "2026-11-10 11:00",
        lines: [{ productId: 1, quantity: 1, unitPrice: 120000 }],
        paymentMethod: "CASH",
      },
      { db, session: clerkSession },
    );
    expect(saveRes.ok).toBe(true);

    // Desk Clerk must be rejected with FORBIDDEN
    const forbiddenRes = await listAuditLogsHandler(undefined, { db, session: clerkSession });
    expect(forbiddenRes.ok).toBe(false);
    if (!forbiddenRes.ok) {
      expect(forbiddenRes.error.code).toBe("FORBIDDEN");
    }

    // Owner sees the recorded audit entry
    const ownerRes = await listAuditLogsHandler({ entityType: "sale" }, { db, session: ownerSession });
    expect(ownerRes.ok).toBe(true);
    if (ownerRes.ok) {
      expect(ownerRes.data.length).toBeGreaterThanOrEqual(1);
      expect(ownerRes.data[0]?.actorUsername).toBe("clerk");
      expect(ownerRes.data[0]?.actorRole).toBe("cashier");
      expect(ownerRes.data[0]?.action).toBe("SALE_SAVED");
    }
  });

  it("SAL-7: validates split payments, persists cash/qr/credit amounts, and updates Khata only by credit portion", async () => {
    const customer = saveCustomer(db, {
      name: "Sita Traders",
      phone: "9841000000",
      address: null,
      notes: null,
    });

    // Mismatched split sum must fail validation
    const mismatchRes = await saveSaleHandler(
      {
        soldAt: "2026-11-10 12:00",
        customerId: customer.id,
        paymentMethod: "SPLIT",
        cashAmount: 50000,
        qrAmount: 20000,
        creditAmount: 10000,
        lines: [{ productId: 1, quantity: 1, unitPrice: 120000 }],
      },
      { db, session: ownerSession },
    );
    expect(mismatchRes.ok).toBe(false);
    if (!mismatchRes.ok) {
      expect(mismatchRes.error.code).toBe("VALIDATION");
    }

    // Credit portion without customer must fail
    const noCustRes = await saveSaleHandler(
      {
        soldAt: "2026-11-10 12:00",
        customerId: null,
        paymentMethod: "SPLIT",
        cashAmount: 60000,
        qrAmount: 20000,
        creditAmount: 40000,
        lines: [{ productId: 1, quantity: 1, unitPrice: 120000 }],
      },
      { db, session: ownerSession },
    );
    expect(noCustRes.ok).toBe(false);

    // Valid split payment: total = 120000 (50000 cash + 30000 QR + 40000 credit)
    const validRes = await saveSaleHandler(
      {
        soldAt: "2026-11-10 12:15",
        customerId: customer.id,
        paymentMethod: "SPLIT",
        cashAmount: 50000,
        qrAmount: 30000,
        creditAmount: 40000,
        lines: [{ productId: 1, quantity: 1, unitPrice: 120000 }],
      },
      { db, session: ownerSession },
    );
    expect(validRes.ok).toBe(true);
    if (!validRes.ok) return;

    const bill = validRes.data.bills?.[0];
    expect(bill).toBeDefined();
    expect(bill?.paymentMethod).toBe("SPLIT");
    expect(bill?.cashAmount).toBe(50000);
    expect(bill?.qrAmount).toBe(30000);
    expect(bill?.creditAmount).toBe(40000);

    const detail = getCustomerDetail(db, customer.id);
    expect(detail.due).toBe(40000);
  });

  it("SAL-8: processes partial/full sales returns, restocks inventory, enforces remaining qty, and issues credit notes", async () => {
    const customer = saveCustomer(db, {
      name: "Ramesh Store",
      phone: null,
      address: null,
      notes: null,
    });
    const day = saveSale(db, {
      soldAt: "2026-11-10 13:00",
      customerId: customer.id,
      paymentMethod: "CREDIT",
      lines: [
        { productId: 1, quantity: 3, unitPrice: 120000 },
        { productId: 2, quantity: 2, unitPrice: 45000 },
      ],
    });
    const billNo = day.bills![0]!.billNo;

    // Stock decremented: product 1 -> 27, product 2 -> 10
    expect((db.prepare("SELECT quantity FROM products WHERE id = 1").get() as { quantity: number }).quantity).toBe(27);
    expect(getCustomerDetail(db, customer.id).due).toBe(450000);

    // Partial return via handler: 2 units of product 1 with CREDIT_NOTE
    const retRes = await createSaleReturnHandler(
      {
        billNo,
        returnedAt: "2026-11-10 15:00",
        refundMethod: "CREDIT_NOTE",
        reason: "Sealed bag damaged",
        items: [{ productId: 1, quantity: 2 }],
      },
      { db, session: ownerSession },
    );
    expect(retRes.ok).toBe(true);
    if (!retRes.ok) return;

    expect(retRes.data.totalRefund).toBe(240000);
    expect(retRes.data.refundMethod).toBe("CREDIT_NOTE");
    // Product 1 restocked to 29
    expect((db.prepare("SELECT quantity FROM products WHERE id = 1").get() as { quantity: number }).quantity).toBe(29);
    // Customer due reduced by 240000 -> 210000
    expect(getCustomerDetail(db, customer.id).due).toBe(210000);

    // Attempting to return 2 more of product 1 (only 1 remaining) fails with RULE
    const overRetRes = await createSaleReturnHandler(
      {
        billNo,
        returnedAt: "2026-11-10 16:00",
        refundMethod: "CASH",
        items: [{ productId: 1, quantity: 2 }],
      },
      { db, session: ownerSession },
    );
    expect(overRetRes.ok).toBe(false);
    if (!overRetRes.ok) {
      expect(overRetRes.error.code).toBe("RULE");
    }

    const fetchedBill = getBillByNo(db, billNo);
    expect(fetchedBill.returnedAmount).toBe(240000);
  });

  it("CUS-1: tracks customer ledger balance across credit sales, payments, and safe archiving", () => {
    const c1 = saveCustomer(db, {
      name: "Nabin Kirana",
      phone: "9801112233",
      address: "Lalitpur",
      notes: null,
    });
    const c2 = saveCustomer(db, {
      name: "Zero History Walkin",
      phone: null,
      address: null,
      notes: null,
    });

    saveSale(db, {
      soldAt: "2026-11-01 10:00",
      customerId: c1.id,
      paymentMethod: "CREDIT",
      lines: [{ productId: 1, quantity: 2, unitPrice: 120000 }],
    });

    const summary = listCustomers(db, { search: "Nabin" });
    expect(summary.totalDue).toBe(240000);
    expect(summary.customers[0]?.due).toBe(240000);

    // Refuse delete while due > 0
    expect(() => deleteCustomer(db, c1.id)).toThrow(/unpaid credit balance/i);

    // Partial payment
    const afterPay = recordCustomerPayment(db, {
      customerId: c1.id,
      amount: 140000,
      note: "QR transfer",
    });
    expect(afterPay.due).toBe(100000);

    // Overpayment refused
    expect(() => recordCustomerPayment(db, { customerId: c1.id, amount: 150000 })).toThrow(/exceeds balance due/i);

    // Settle remaining balance, then delete archives because bills exist
    recordCustomerPayment(db, { customerId: c1.id, amount: 100000 });
    expect(deleteCustomer(db, c1.id).result).toBe("archived");

    // Clean customer with no bills hard-deletes
    expect(deleteCustomer(db, c2.id).result).toBe("deleted");
  });

  it("INV-6: persists batch/expiry, filters expiring products, records stock adjustments, and imports CSV rows", () => {
    const saved = saveProduct(db, {
      name: "Yogurt Cup 200g",
      code: "YOG1",
      category: "Dairy",
      supplierId: 1,
      cost: 4000,
      price: 6000,
      quantity: 10,
      reorderLevel: 3,
      batchNo: "Y-901",
      expiryDate: "2026-01-15",
    });
    expect(saved.product.batchNo).toBe("Y-901");
    expect(saved.product.expiryDate).toBe("2026-01-15");

    // Expiring filter picks up expired / near-expiry products, excludes far-future dates
    const expiring = listInventory(db, { expiringOnly: true });
    const names = expiring.map((p) => p.name);
    expect(names).toContain("Milk Powder 500g");
    expect(names).toContain("Yogurt Cup 200g");
    expect(names).not.toContain("Basmati Rice 5kg");

    // Stock adjustment decrements qty atomically and logs reason
    const adj = adjustProductStock(db, {
      productId: saved.product.id,
      delta: -3,
      reason: "EXPIRED",
      note: "Damaged chill pack",
      actorUsername: "owner",
    });
    expect(adj.product.quantity).toBe(7);
    expect(listStockAdjustments(db, saved.product.id)[0]?.delta).toBe(-3);

    // CSV import without a supplier for new rows is rejected
    expect(() =>
      importProductsCsv(db, [
        {
          name: "Oats 1kg",
          code: "OAT1",
          category: "Grocery",
          cost: 22000,
          price: 28000,
          quantity: 15,
          reorderLevel: 4,
        },
      ]),
    ).toThrow(/choose a default supplier/i);

    // CSV import creates new and updates existing by code when defaultSupplierId is provided
    const imported = importProductsCsv(
      db,
      [
        {
          name: "Yogurt Cup 200g",
          code: "YOG1",
          category: "Dairy",
          cost: 4200,
          price: 6500,
          quantity: 20,
          reorderLevel: 5,
        },
        {
          name: "Oats 1kg",
          code: "OAT1",
          category: "Grocery",
          cost: 22000,
          price: 28000,
          quantity: 15,
          reorderLevel: 4,
        },
      ],
      1,
    );
    expect(imported).toEqual({ created: 1, updated: 1 });
  });

  it("EXP-1: saves expenses and subtracts operating expenses from gross profit to compute net profit", async () => {
    saveSale(db, {
      soldAt: "2026-11-10 10:00",
      paymentMethod: "CASH",
      lines: [{ productId: 1, quantity: 5, unitPrice: 120000 }], // Sales 600000, Cost 450000, Gross 150000
    });

    const exp1 = saveExpense(
      db,
      { expenseDate: "2026-11-10", category: "Rent", description: "November rent", amount: 50000 },
      "owner",
    );
    const exp2 = saveExpense(
      db,
      { expenseDate: "2026-11-10", category: "Utilities", description: "Electricity bill", amount: 15000 },
      "owner",
    );

    const listed = listExpenses(db, { from: "2026-11-01", to: "2026-11-30" });
    expect(listed.total).toBe(65000);
    expect(listed.expenses.length).toBe(2);

    const profitRes = await reportsGetHandler(
      { tab: "profit", from: "2026-11-01", to: "2026-11-30" },
      { db, session: ownerSession },
    );
    expect(profitRes.ok).toBe(true);
    if (profitRes.ok && profitRes.data.tab === "profit") {
      expect(profitRes.data.grossProfit).toBe(150000);
      expect(profitRes.data.operatingExpenses).toBe(65000);
      expect(profitRes.data.netProfit).toBe(85000);
      expect(profitRes.data.expenseBreakdown).toEqual([
        { category: "Rent", total: 50000 },
        { category: "Utilities", total: 15000 },
      ]);
    }

    deleteExpense(db, exp2.id);
    expect(listExpenses(db, { from: "2026-11-01", to: "2026-11-30" }).total).toBe(exp1.amount);
  });

  it("ZREP-1: opens cash shift, aggregates single/split cash/QR/credit & cash refunds, and calculates variance on close", () => {
    const customer = saveCustomer(db, {
      name: "Bikash Mart",
      phone: null,
      address: null,
      notes: null,
    });

    const opened = openShift(db, { openingCash: 100000, openedAt: "2026-11-10 08:00" }, "clerk");
    expect(opened.status).toBe("OPEN");
    expect(opened.openingCash).toBe(100000);

    // Duplicate open shift refused
    expect(() =>
      openShift(db, { openingCash: 50000, openedAt: "2026-11-10 09:00" }, "owner"),
    ).toThrow(/already open/i);

    // Cash sale: 120000
    const cashDay = saveSale(db, {
      soldAt: "2026-11-10 09:30",
      paymentMethod: "CASH",
      lines: [{ productId: 1, quantity: 1, unitPrice: 120000 }],
    });
    // Split sale: 30000 cash + 20000 QR + 40000 credit = 90000
    saveSale(db, {
      soldAt: "2026-11-10 10:15",
      customerId: customer.id,
      paymentMethod: "SPLIT",
      cashAmount: 30000,
      qrAmount: 20000,
      creditAmount: 40000,
      lines: [{ productId: 2, quantity: 2, unitPrice: 45000 }],
    });
    // Cash refund of 45000
    createSaleReturn(db, {
      billNo: cashDay.bills![0]!.billNo,
      returnedAt: "2026-11-10 11:00",
      refundMethod: "CASH",
      items: [{ productId: 1, quantity: 1 }], // refunds 120000
    });

    // Expected drawer cash = 100000 + (120000 + 30000) - 120000 = 130000
    const live = getCurrentShift(db);
    expect(live).not.toBeNull();
    expect(live?.cashSales).toBe(150000);
    expect(live?.qrTotal).toBe(20000);
    expect(live?.creditTotal).toBe(40000);
    expect(live?.cashRefunds).toBe(120000);
    expect(live?.expectedCash).toBe(130000);

    // Close with counted 125000 -> -5000 short variance
    const closed = closeShift(
      db,
      { countedCash: 125000, notes: "Rs. 50 short", closedAt: "2026-11-10 18:00" },
      "clerk",
    );
    expect(closed.status).toBe("CLOSED");
    expect(closed.expectedCash).toBe(130000);
    expect(closed.countedCash).toBe(125000);
    expect(closed.variance).toBe(-5000);

    expect(getCurrentShift(db)).toBeNull();
    expect(listShiftHistory(db).length).toBe(1);
  });
});
