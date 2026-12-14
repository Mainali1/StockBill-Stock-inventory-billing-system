import type BetterSqlite3 from "better-sqlite3";
import { app } from "electron";
import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  getAutoBackupConfig,
  getAutoBackupState,
  restoreDatabaseBackup,
  runDatabaseBackup,
  saveAutoBackupConfig,
} from "../backup/service";
import { recordAuditSafe } from "../db/repositories/audit";
import { MAX_RETENTION_COUNT, MIN_RETENTION_COUNT } from "../domain/backup";
import { todayDb } from "../domain/dates";
import { DomainError } from "../domain/errors";
import { syncManager } from "../sync/manager";
import { handle, setDatabase, type HandlerContext } from "./handle";

export const saveAutoBackupSchema = z.object({
  enabled: z.boolean(),
  directory: z.string().max(500),
  schedule: z.enum(["daily", "on_close", "both"]),
  retentionCount: z.number().int().min(MIN_RETENTION_COUNT).max(MAX_RETENTION_COUNT),
});

export const restoreAutoBackupSchema = z.object({
  filename: z.string().min(1).max(200),
});

export const importJsonBackupSchema = z.object({
  content: z.string().min(2).max(25_000_000),
});

const jsonBackupEnvelopeSchema = z.object({
  format: z.literal("stockbill-ledger"),
  version: z.literal(2),
  exportedAt: z.string(),
  tables: z.object({
    settings: z.array(z.object({ key: z.string(), value: z.string() })),
    suppliers: z.array(z.record(z.string(), z.unknown())),
    products: z.array(z.record(z.string(), z.unknown())),
    supplierProducts: z.array(z.record(z.string(), z.unknown())).optional().default([]),
    supplierInvoices: z.array(z.record(z.string(), z.unknown())),
    supplierInvoiceItems: z.array(z.record(z.string(), z.unknown())),
    supplierPayments: z.array(z.record(z.string(), z.unknown())),
    purchaseOrders: z.array(z.record(z.string(), z.unknown())).optional().default([]),
    purchaseOrderItems: z.array(z.record(z.string(), z.unknown())).optional().default([]),
    customers: z.array(z.record(z.string(), z.unknown())).optional().default([]),
    customerPayments: z.array(z.record(z.string(), z.unknown())).optional().default([]),
    saleBills: z.array(z.record(z.string(), z.unknown())).optional().default([]),
    saleBillItems: z.array(z.record(z.string(), z.unknown())).optional().default([]),
    sales: z.array(z.record(z.string(), z.unknown())),
    saleReturns: z.array(z.record(z.string(), z.unknown())).optional().default([]),
    saleReturnItems: z.array(z.record(z.string(), z.unknown())).optional().default([]),
    stockAdjustments: z.array(z.record(z.string(), z.unknown())).optional().default([]),
    expenses: z.array(z.record(z.string(), z.unknown())).optional().default([]),
    cashShifts: z.array(z.record(z.string(), z.unknown())).optional().default([]),
    auditLogs: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  }),
});

export interface DirectoryPickResult {
  canceled: boolean;
  directory: string | null;
}

export interface BackupHandlerDeps {
  getDefaultDir?: () => string;
  pickDirectory?: () => Promise<DirectoryPickResult>;
  onRestoredDb?: (newDb: BetterSqlite3.Database) => void;
}

export function getDefaultBackupDirectory(): string {
  try {
    if (typeof app?.getPath === "function") {
      return join(app.getPath("documents"), "StockBill Backups");
    }
  } catch {
    // Fallback when running in minimal test/mock environments
  }
  return "";
}

async function defaultPickDirectory(): Promise<DirectoryPickResult> {
  const { BrowserWindow, dialog } = await import("electron");
  const focused = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const options = {
    title: "Choose SQLite backup directory",
    properties: ["openDirectory", "createDirectory"] as Array<"openDirectory" | "createDirectory">,
  };
  const result = focused
    ? await dialog.showOpenDialog(focused, options)
    : await dialog.showOpenDialog(options);
  return {
    canceled: result.canceled,
    directory: result.filePaths[0] ?? null,
  };
}

function defaultOnRestoredDb(next: BetterSqlite3.Database): void {
  setDatabase(next);
  syncManager.updateDatabase(next);
}

function exportLedgerJson(db: BetterSqlite3.Database): { filename: string; content: string } {
  // Never export password_hash or pairing secrets in portable JSON backups
  const settings = db
    .prepare<[], { key: string; value: string }>(
      "SELECT key, value FROM settings WHERE key != 'sync_pairing_key' ORDER BY key ASC",
    )
    .all();

  const tables = {
    settings,
    suppliers: db.prepare("SELECT * FROM suppliers ORDER BY id ASC").all(),
    products: db.prepare("SELECT * FROM products ORDER BY id ASC").all(),
    supplierProducts: db
      .prepare("SELECT * FROM supplier_products ORDER BY supplier_id ASC, product_id ASC")
      .all(),
    supplierInvoices: db.prepare("SELECT * FROM supplier_invoices ORDER BY id ASC").all(),
    supplierInvoiceItems: db.prepare("SELECT * FROM supplier_invoice_items ORDER BY id ASC").all(),
    supplierPayments: db.prepare("SELECT * FROM supplier_payments ORDER BY id ASC").all(),
    purchaseOrders: db.prepare("SELECT * FROM purchase_orders ORDER BY id ASC").all(),
    purchaseOrderItems: db.prepare("SELECT * FROM purchase_order_items ORDER BY id ASC").all(),
    customers: db.prepare("SELECT * FROM customers ORDER BY id ASC").all(),
    customerPayments: db.prepare("SELECT * FROM customer_payments ORDER BY id ASC").all(),
    saleBills: db.prepare("SELECT * FROM sale_bills ORDER BY id ASC").all(),
    saleBillItems: db.prepare("SELECT * FROM sale_bill_items ORDER BY id ASC").all(),
    sales: db.prepare("SELECT * FROM sales ORDER BY id ASC").all(),
    saleReturns: db.prepare("SELECT * FROM sale_returns ORDER BY id ASC").all(),
    saleReturnItems: db.prepare("SELECT * FROM sale_return_items ORDER BY id ASC").all(),
    stockAdjustments: db.prepare("SELECT * FROM stock_adjustments ORDER BY id ASC").all(),
    expenses: db.prepare("SELECT * FROM expenses ORDER BY id ASC").all(),
    cashShifts: db.prepare("SELECT * FROM cash_shifts ORDER BY id ASC").all(),
    auditLogs: db.prepare("SELECT * FROM audit_logs ORDER BY id ASC").all(),
  };

  const payload = {
    format: "stockbill-ledger",
    version: 2,
    exportedAt: new Date().toISOString(),
    tables,
  };

  return {
    filename: `stockbill-backup-${todayDb()}.json`,
    content: JSON.stringify(payload, null, 2),
  };
}

function importLedgerJson(db: BetterSqlite3.Database, rawContent: string): void {
  let rawJson: unknown;
  try {
    rawJson = JSON.parse(rawContent);
  } catch {
    throw new DomainError("VALIDATION", "Invalid JSON backup file.");
  }

  const parsed = jsonBackupEnvelopeSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new DomainError("VALIDATION", "This file is not a valid StockBill backup.");
  }

  const t = parsed.data.tables;

  // Create safety file copy before modifying an on-disk database
  const dbPath = db.name;
  if (dbPath && dbPath !== ":memory:" && existsSync(dbPath)) {
    try {
      db.pragma("wal_checkpoint(TRUNCATE)");
      copyFileSync(dbPath, `${dbPath}.pre-import-${Date.now()}.db`);
    } catch {
      // Best-effort safety copy
    }
  }

  const runImport = db.transaction(() => {
    // Clear child tables before parents to honor foreign key constraints
    db.prepare("DELETE FROM sale_return_items").run();
    db.prepare("DELETE FROM sale_returns").run();
    db.prepare("DELETE FROM sale_bill_items").run();
    db.prepare("DELETE FROM sales").run();
    db.prepare("DELETE FROM sale_bills").run();
    db.prepare("DELETE FROM customer_payments").run();
    db.prepare("DELETE FROM customers").run();
    db.prepare("DELETE FROM purchase_order_items").run();
    db.prepare("DELETE FROM purchase_orders").run();
    db.prepare("DELETE FROM supplier_invoice_items").run();
    db.prepare("DELETE FROM supplier_payments").run();
    db.prepare("DELETE FROM supplier_invoices").run();
    db.prepare("DELETE FROM supplier_products").run();
    db.prepare("DELETE FROM stock_adjustments").run();
    db.prepare("DELETE FROM products").run();
    db.prepare("DELETE FROM suppliers").run();
    db.prepare("DELETE FROM expenses").run();
    db.prepare("DELETE FROM cash_shifts").run();
    db.prepare("DELETE FROM audit_logs").run();

    // Preserve active sync pairing key & user accounts; restore shop settings cleanly
    const upsertSetting = db.prepare<[string, string]>(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    );
    for (const s of t.settings) {
      if (s.key === "sync_pairing_key") continue;
      upsertSetting.run(s.key, s.value);
    }

    const insertSupplier = db.prepare(
      `INSERT INTO suppliers (id, name, contact_name, phone, address, supplies, archived)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of t.suppliers) {
      insertSupplier.run(
        row.id,
        row.name,
        row.contact_name ?? null,
        row.phone ?? null,
        row.address ?? null,
        row.supplies ?? null,
        row.archived ?? 0,
      );
    }

    const insertProduct = db.prepare(
      `INSERT INTO products (id, name, code, category, supplier_id, cost, price, quantity, reorder_level, archived, batch_no, expiry_date, unit)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of t.products) {
      insertProduct.run(
        row.id,
        row.name,
        row.code ?? null,
        row.category ?? "General",
        row.supplier_id ?? null,
        row.cost ?? 0,
        row.price ?? 0,
        row.quantity ?? 0,
        row.reorder_level ?? 0,
        row.archived ?? 0,
        row.batch_no ?? null,
        row.expiry_date ?? null,
        row.unit ?? "pcs",
      );
    }

    const insertSp = db.prepare(
      "INSERT OR IGNORE INTO supplier_products (supplier_id, product_id) VALUES (?, ?)",
    );
    for (const row of t.supplierProducts) {
      insertSp.run(row.supplier_id, row.product_id);
    }

    const insertInv = db.prepare(
      `INSERT INTO supplier_invoices (id, supplier_id, invoice_no, invoice_date, total, paid_amount, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of t.supplierInvoices) {
      insertInv.run(
        row.id,
        row.supplier_id,
        row.invoice_no,
        row.invoice_date,
        row.total,
        row.paid_amount ?? 0,
        row.created_at,
      );
    }

    const insertInvItem = db.prepare(
      `INSERT INTO supplier_invoice_items (id, invoice_id, product_id, quantity, unit_cost, batch_no, expiry_date)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of t.supplierInvoiceItems) {
      insertInvItem.run(
        row.id,
        row.invoice_id,
        row.product_id,
        row.quantity,
        row.unit_cost,
        row.batch_no ?? null,
        row.expiry_date ?? null,
      );
    }

    const insertSupPay = db.prepare(
      "INSERT INTO supplier_payments (id, supplier_id, amount, paid_at) VALUES (?, ?, ?, ?)",
    );
    for (const row of t.supplierPayments) {
      insertSupPay.run(row.id, row.supplier_id, row.amount, row.paid_at);
    }

    const insertPo = db.prepare(
      `INSERT INTO purchase_orders (id, po_no, supplier_id, order_date, expected_date, status, notes, received_invoice_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of t.purchaseOrders) {
      insertPo.run(
        row.id,
        row.po_no,
        row.supplier_id,
        row.order_date,
        row.expected_date ?? null,
        row.status ?? "DRAFT",
        row.notes ?? null,
        row.received_invoice_id ?? null,
        row.created_at,
      );
    }

    const insertPoItem = db.prepare(
      "INSERT INTO purchase_order_items (id, po_id, product_id, quantity, unit_cost) VALUES (?, ?, ?, ?, ?)",
    );
    for (const row of t.purchaseOrderItems) {
      insertPoItem.run(row.id, row.po_id, row.product_id, row.quantity, row.unit_cost);
    }

    const insertCustomer = db.prepare(
      "INSERT INTO customers (id, name, phone, address, notes, archived, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    for (const row of t.customers) {
      insertCustomer.run(
        row.id,
        row.name,
        row.phone ?? null,
        row.address ?? null,
        row.notes ?? null,
        row.archived ?? 0,
        row.created_at,
      );
    }

    const insertCustPay = db.prepare(
      "INSERT INTO customer_payments (id, customer_id, amount, note, paid_at) VALUES (?, ?, ?, ?, ?)",
    );
    for (const row of t.customerPayments) {
      insertCustPay.run(row.id, row.customer_id, row.amount, row.note ?? null, row.paid_at);
    }

    const insertBill = db.prepare(
      `INSERT INTO sale_bills (id, bill_no, sold_at, customer_id, payment_method, cash_amount, qr_amount, credit_amount, subtotal, discount, tax_rate, tax_amount, total, voided_at, voided_by, void_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of t.saleBills) {
      insertBill.run(
        row.id,
        row.bill_no,
        row.sold_at,
        row.customer_id ?? null,
        row.payment_method,
        row.cash_amount ?? 0,
        row.qr_amount ?? 0,
        row.credit_amount ?? 0,
        row.subtotal,
        row.discount ?? 0,
        row.tax_rate ?? 0,
        row.tax_amount ?? 0,
        row.total,
        row.voided_at ?? null,
        row.voided_by ?? null,
        row.void_reason ?? null,
      );
    }

    const insertBillItem = db.prepare(
      "INSERT INTO sale_bill_items (id, bill_id, product_id, quantity, unit_price, unit_cost) VALUES (?, ?, ?, ?, ?, ?)",
    );
    for (const row of t.saleBillItems) {
      insertBillItem.run(row.id, row.bill_id, row.product_id, row.quantity, row.unit_price, row.unit_cost);
    }

    const insertSale = db.prepare(
      "INSERT INTO sales (id, product_id, quantity, unit_price, unit_cost, sold_at, bill_no) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    for (const row of t.sales) {
      insertSale.run(
        row.id,
        row.product_id,
        row.quantity,
        row.unit_price,
        row.unit_cost,
        row.sold_at,
        row.bill_no ?? null,
      );
    }

    const insertReturn = db.prepare(
      "INSERT INTO sale_returns (id, return_no, bill_id, bill_no, returned_at, refund_method, total_refund, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    for (const row of t.saleReturns) {
      insertReturn.run(
        row.id,
        row.return_no,
        row.bill_id,
        row.bill_no,
        row.returned_at,
        row.refund_method,
        row.total_refund,
        row.reason ?? null,
      );
    }

    const insertReturnItem = db.prepare(
      "INSERT INTO sale_return_items (id, return_id, product_id, quantity, unit_price) VALUES (?, ?, ?, ?, ?)",
    );
    for (const row of t.saleReturnItems) {
      insertReturnItem.run(row.id, row.return_id, row.product_id, row.quantity, row.unit_price);
    }

    const insertAdj = db.prepare(
      "INSERT INTO stock_adjustments (id, product_id, delta, reason, note, actor_username, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    for (const row of t.stockAdjustments) {
      insertAdj.run(
        row.id,
        row.product_id,
        row.delta,
        row.reason,
        row.note ?? null,
        row.actor_username ?? null,
        row.created_at,
      );
    }

    const insertExpense = db.prepare(
      "INSERT INTO expenses (id, expense_date, category, description, amount, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    for (const row of t.expenses) {
      insertExpense.run(
        row.id,
        row.expense_date,
        row.category,
        row.description,
        row.amount,
        row.created_by ?? null,
        row.created_at,
      );
    }

    const insertShift = db.prepare(
      `INSERT INTO cash_shifts (id, opened_by, opened_at, opening_cash, closed_by, closed_at, expected_cash, counted_cash, variance, qr_total, credit_total, cash_refunds, notes, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of t.cashShifts) {
      insertShift.run(
        row.id,
        row.opened_by,
        row.opened_at,
        row.opening_cash,
        row.closed_by ?? null,
        row.closed_at ?? null,
        row.expected_cash ?? null,
        row.counted_cash ?? null,
        row.variance ?? null,
        row.qr_total ?? null,
        row.credit_total ?? null,
        row.cash_refunds ?? null,
        row.notes ?? null,
        row.status ?? "OPEN",
      );
    }

    const insertAudit = db.prepare(
      "INSERT INTO audit_logs (id, actor_username, actor_role, action, entity_type, entity_id, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    for (const row of t.auditLogs) {
      insertAudit.run(
        row.id,
        row.actor_username,
        row.actor_role,
        row.action,
        row.entity_type,
        row.entity_id ?? null,
        row.summary,
        row.created_at,
      );
    }
  });

  try {
    runImport();
  } catch (err) {
    if (err instanceof DomainError) throw err;
    throw new DomainError("VALIDATION", "Could not restore JSON backup. Ensure data is valid and intact.");
  }
}

export function buildBackupHandlers(deps: BackupHandlerDeps = {}) {
  const resolveDefaultDir = deps.getDefaultDir ?? getDefaultBackupDirectory;
  const pickDirectory = deps.pickDirectory ?? defaultPickDirectory;
  const onRestoredDb = deps.onRestoredDb ?? defaultOnRestoredDb;

  return {
    exportJson: (_input: void, ctx: HandlerContext) => {
      const exported = exportLedgerJson(ctx.db);
      recordAuditSafe(ctx.db, ctx.session, {
        action: "BACKUP_JSON_EXPORTED",
        entityType: "backup",
        summary: `Exported JSON ledger backup (${exported.filename})`,
      });
      return exported;
    },

    importJson: (input: z.infer<typeof importJsonBackupSchema>, ctx: HandlerContext) => {
      importLedgerJson(ctx.db, input.content);
      recordAuditSafe(ctx.db, ctx.session, {
        action: "BACKUP_JSON_IMPORTED",
        entityType: "backup",
        summary: "Restored ledger data from JSON backup",
      });
      return { restored: true };
    },

    resetDemo: (_input: void, ctx: HandlerContext) => {
      const allowReset = process.env.STOCKBILL_DEMO === "1" || (!app?.isPackaged && Boolean(process.env.VITEST));
      if (!allowReset) {
        throw new DomainError(
          "RULE",
          "Demo data reset is disabled in production mode. Use SQLite backup & restore instead.",
        );
      }
      ctx.db.transaction(() => {
        ctx.db.prepare("DELETE FROM sale_return_items").run();
        ctx.db.prepare("DELETE FROM sale_returns").run();
        ctx.db.prepare("DELETE FROM sale_bill_items").run();
        ctx.db.prepare("DELETE FROM sales").run();
        ctx.db.prepare("DELETE FROM sale_bills").run();
        ctx.db.prepare("DELETE FROM customer_payments").run();
        ctx.db.prepare("DELETE FROM customers").run();
        ctx.db.prepare("DELETE FROM purchase_order_items").run();
        ctx.db.prepare("DELETE FROM purchase_orders").run();
        ctx.db.prepare("DELETE FROM supplier_invoice_items").run();
        ctx.db.prepare("DELETE FROM supplier_payments").run();
        ctx.db.prepare("DELETE FROM supplier_invoices").run();
        ctx.db.prepare("DELETE FROM supplier_products").run();
        ctx.db.prepare("DELETE FROM stock_adjustments").run();
        ctx.db.prepare("DELETE FROM products").run();
        ctx.db.prepare("DELETE FROM suppliers").run();
        ctx.db.prepare("DELETE FROM expenses").run();
        ctx.db.prepare("DELETE FROM cash_shifts").run();
      })();
      recordAuditSafe(ctx.db, ctx.session, {
        action: "DEMO_RESET",
        entityType: "backup",
        summary: "Cleared store ledger records in demo mode",
      });
      return { reset: true };
    },

    getAutoConfig: (_input: void, ctx: HandlerContext) => {
      return getAutoBackupState(ctx.db, resolveDefaultDir());
    },

    saveAutoConfig: (
      input: z.infer<typeof saveAutoBackupSchema>,
      ctx: HandlerContext,
    ) => {
      saveAutoBackupConfig(ctx.db, input);
      recordAuditSafe(ctx.db, ctx.session, {
        action: "BACKUP_CONFIG_SAVED",
        entityType: "backup",
        summary: `Updated backup schedule (${input.enabled ? input.schedule : "disabled"})`,
      });
      return getAutoBackupState(ctx.db, resolveDefaultDir());
    },

    chooseDirectory: async () => {
      return pickDirectory();
    },

    runNow: async (_input: void, ctx: HandlerContext) => {
      const current = getAutoBackupConfig(ctx.db, resolveDefaultDir());
      await runDatabaseBackup(ctx.db, {
        directory: current.directory,
        retentionCount: current.retentionCount,
      });
      recordAuditSafe(ctx.db, ctx.session, {
        action: "BACKUP_CREATED",
        entityType: "backup",
        summary: `Created manual SQLite backup in ${current.directory}`,
      });
      return getAutoBackupState(ctx.db, resolveDefaultDir());
    },

    restoreAuto: async (
      input: z.infer<typeof restoreAutoBackupSchema>,
      ctx: HandlerContext,
    ) => {
      const current = getAutoBackupConfig(ctx.db, resolveDefaultDir());
      const { state, activeDb } = await restoreDatabaseBackup(ctx.db, {
        directory: current.directory,
        filename: input.filename,
        onRestoredDb,
      });
      recordAuditSafe(activeDb, ctx.session, {
        action: "BACKUP_RESTORED",
        entityType: "backup",
        entityId: input.filename,
        summary: `Restored SQLite database from ${input.filename}`,
      });
      return state;
    },
  };
}

/** Registers SQLite and JSON backup IPC handlers. */
export function register(_db: BetterSqlite3.Database): void {
  const handlers = buildBackupHandlers();

  handle("backup:export", z.void(), { auth: true, roles: ["owner"] }, handlers.exportJson);
  handle(
    "backup:import",
    importJsonBackupSchema,
    { auth: true, roles: ["owner"] },
    handlers.importJson,
  );
  handle("backup:resetDemo", z.void(), { auth: true, roles: ["owner"] }, handlers.resetDemo);
  handle("backup:getAutoConfig", z.void(), { auth: true, roles: ["owner"] }, handlers.getAutoConfig);
  handle(
    "backup:saveAutoConfig",
    saveAutoBackupSchema,
    { auth: true, roles: ["owner"] },
    handlers.saveAutoConfig,
  );
  handle(
    "backup:chooseDirectory",
    z.void(),
    { auth: true, roles: ["owner"] },
    handlers.chooseDirectory,
  );
  handle("backup:runNow", z.void(), { auth: true, roles: ["owner"] }, handlers.runNow);
  handle(
    "backup:restoreAuto",
    restoreAutoBackupSchema,
    { auth: true, roles: ["owner"] },
    handlers.restoreAuto,
  );
}
