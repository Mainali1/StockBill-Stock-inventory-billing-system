import type BetterSqlite3 from "better-sqlite3";
import { lineAmount } from "@shared/units";
import { DomainError } from "../../domain/errors";
import { isValidDate, nowDbDateTime } from "../../domain/dates";
import { createInvoice } from "./supplierInvoices";
import type {
  InvoiceDto,
  LowStockReorderGroupDto,
  PurchaseOrderCreateInput,
  PurchaseOrderDto,
  PurchaseOrderItemDto,
  PurchaseOrderStatus,
} from "@shared/ipc/suppliers";

function loadItemsForPo(db: BetterSqlite3.Database, poId: number): PurchaseOrderItemDto[] {
  const rows = db
    .prepare<
      [number],
      {
        productId: number;
        productName: string;
        productCode: string | null;
        unit: string | null;
        quantity: number;
        unitCost: number;
      }
    >(
      `SELECT
         i.product_id AS productId,
         p.name AS productName,
         p.code AS productCode,
         p.unit AS unit,
         i.quantity AS quantity,
         i.unit_cost AS unitCost
       FROM purchase_order_items i
       JOIN products p ON p.id = i.product_id
       WHERE i.po_id = ?
       ORDER BY i.id ASC`,
    )
    .all(poId);

  return rows.map((r) => ({
    productId: r.productId,
    productName: r.productName,
    productCode: r.productCode,
    unit: r.unit ?? "pcs",
    quantity: r.quantity,
    unitCost: r.unitCost,
  }));
}

function hydratePo(
  db: BetterSqlite3.Database,
  row: {
    id: number;
    poNo: string;
    supplierId: number;
    supplierName: string;
    orderDate: string;
    expectedDate: string | null;
    status: PurchaseOrderStatus;
    notes: string | null;
    receivedInvoiceId: number | null;
    receivedInvoiceNo: string | null;
    createdAt: string;
  },
): PurchaseOrderDto {
  const items = loadItemsForPo(db, row.id);
  const total = items.reduce((acc, it) => acc + lineAmount(it.quantity, it.unitCost), 0);
  return {
    id: row.id,
    poNo: row.poNo,
    supplierId: row.supplierId,
    supplierName: row.supplierName,
    orderDate: row.orderDate,
    expectedDate: row.expectedDate,
    status: row.status,
    notes: row.notes,
    receivedInvoiceId: row.receivedInvoiceId,
    receivedInvoiceNo: row.receivedInvoiceNo,
    createdAt: row.createdAt,
    total,
    items,
  };
}

export function getPurchaseOrderById(
  db: BetterSqlite3.Database,
  id: number,
): PurchaseOrderDto | null {
  const row = db
    .prepare<
      [number],
      {
        id: number;
        poNo: string;
        supplierId: number;
        supplierName: string;
        orderDate: string;
        expectedDate: string | null;
        status: PurchaseOrderStatus;
        notes: string | null;
        receivedInvoiceId: number | null;
        receivedInvoiceNo: string | null;
        createdAt: string;
      }
    >(
      `SELECT
         po.id,
         po.po_no AS poNo,
         po.supplier_id AS supplierId,
         s.name AS supplierName,
         po.order_date AS orderDate,
         po.expected_date AS expectedDate,
         po.status,
         po.notes,
         po.received_invoice_id AS receivedInvoiceId,
         inv.invoice_no AS receivedInvoiceNo,
         po.created_at AS createdAt
       FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id
       LEFT JOIN supplier_invoices inv ON inv.id = po.received_invoice_id
       WHERE po.id = ?`,
    )
    .get(id);

  if (!row) return null;
  return hydratePo(db, row);
}

export function listPurchaseOrders(
  db: BetterSqlite3.Database,
  filter?: { supplierId?: number; status?: PurchaseOrderStatus },
): PurchaseOrderDto[] {
  let sql = `
    SELECT
      po.id,
      po.po_no AS poNo,
      po.supplier_id AS supplierId,
      s.name AS supplierName,
      po.order_date AS orderDate,
      po.expected_date AS expectedDate,
      po.status,
      po.notes,
      po.received_invoice_id AS receivedInvoiceId,
      inv.invoice_no AS receivedInvoiceNo,
      po.created_at AS createdAt
    FROM purchase_orders po
    JOIN suppliers s ON s.id = po.supplier_id
    LEFT JOIN supplier_invoices inv ON inv.id = po.received_invoice_id
    WHERE 1=1
  `;
  const params: (string | number)[] = [];
  if (filter?.supplierId && filter.supplierId > 0) {
    sql += " AND po.supplier_id = ?";
    params.push(filter.supplierId);
  }
  if (filter?.status) {
    sql += " AND po.status = ?";
    params.push(filter.status);
  }
  sql += " ORDER BY po.order_date DESC, po.id DESC";

  const rows = db.prepare(sql).all(...params) as {
    id: number;
    poNo: string;
    supplierId: number;
    supplierName: string;
    orderDate: string;
    expectedDate: string | null;
    status: PurchaseOrderStatus;
    notes: string | null;
    receivedInvoiceId: number | null;
    receivedInvoiceNo: string | null;
    createdAt: string;
  }[];

  return rows.map((r) => hydratePo(db, r));
}

export function suggestLowStockBySupplier(
  db: BetterSqlite3.Database,
): LowStockReorderGroupDto[] {
  const lowProducts = db
    .prepare<
      [],
      {
        productId: number;
        productName: string;
        productCode: string | null;
        unit: string | null;
        onHand: number;
        reorderLevel: number;
        unitCost: number;
        primarySupplierId: number | null;
      }
    >(
      `SELECT
         p.id AS productId,
         p.name AS productName,
         p.code AS productCode,
         p.unit AS unit,
         p.quantity AS onHand,
         p.reorder_level AS reorderLevel,
         p.cost AS unitCost,
         p.supplier_id AS primarySupplierId
       FROM products p
       WHERE p.archived = 0 AND p.quantity <= p.reorder_level
       ORDER BY p.name COLLATE NOCASE ASC`,
    )
    .all();

  const getActiveSupplierStmt = db.prepare<
    [number],
    { id: number; name: string; phone: string | null }
  >("SELECT id, name, phone FROM suppliers WHERE id = ? AND archived = 0");

  const getFallbackLinkSupplierStmt = db.prepare<
    [number],
    { id: number; name: string; phone: string | null }
  >(
    `SELECT s.id, s.name, s.phone
     FROM supplier_products sp
     JOIN suppliers s ON s.id = sp.supplier_id
     WHERE sp.product_id = ? AND s.archived = 0
     ORDER BY s.id ASC
     LIMIT 1`,
  );

  const groupsMap = new Map<number, LowStockReorderGroupDto>();

  for (const prod of lowProducts) {
    let supplier =
      prod.primarySupplierId !== null
        ? getActiveSupplierStmt.get(prod.primarySupplierId)
        : undefined;
    if (!supplier) {
      supplier = getFallbackLinkSupplierStmt.get(prod.productId);
    }
    if (!supplier) continue;

    const targetLevel = prod.reorderLevel > 0 ? prod.reorderLevel * 2 : 5;
    const suggestedQty = Math.max(1, Math.ceil(targetLevel - prod.onHand));

    let group = groupsMap.get(supplier.id);
    if (!group) {
      group = {
        supplierId: supplier.id,
        supplierName: supplier.name,
        supplierPhone: supplier.phone ?? null,
        items: [],
        estimatedTotal: 0,
      };
      groupsMap.set(supplier.id, group);
    }

    group.items.push({
      productId: prod.productId,
      productName: prod.productName,
      productCode: prod.productCode,
      unit: prod.unit ?? "pcs",
      onHand: prod.onHand,
      reorderLevel: prod.reorderLevel,
      suggestedQty,
      unitCost: prod.unitCost,
    });
    group.estimatedTotal += lineAmount(suggestedQty, prod.unitCost);
  }

  return Array.from(groupsMap.values()).sort((a, b) =>
    a.supplierName.localeCompare(b.supplierName, undefined, { sensitivity: "base" }),
  );
}

function nextPoNumber(db: BetterSqlite3.Database): string {
  const row = db
    .prepare<[], { maxId: number | null }>("SELECT MAX(id) AS maxId FROM purchase_orders")
    .get();
  let seq = (row?.maxId ?? 0) + 1;
  const existsStmt = db.prepare<[string], { id: number }>(
    "SELECT id FROM purchase_orders WHERE po_no = ?",
  );
  while (existsStmt.get(`PO-${String(seq).padStart(4, "0")}`)) {
    seq += 1;
  }
  return `PO-${String(seq).padStart(4, "0")}`;
}

export function createPurchaseOrder(
  db: BetterSqlite3.Database,
  input: PurchaseOrderCreateInput,
): PurchaseOrderDto {
  const supp = db
    .prepare<[number], { id: number; name: string; archived: number }>(
      "SELECT id, name, archived FROM suppliers WHERE id = ?",
    )
    .get(input.supplierId);
  if (!supp || supp.archived === 1) {
    throw new DomainError("NOT_FOUND", "Supplier not found.");
  }

  if (!input.orderDate || !isValidDate(input.orderDate)) {
    throw new DomainError("VALIDATION", "Enter a valid date.", {
      orderDate: "Enter a valid date.",
    });
  }

  const expectedDate = input.expectedDate?.trim() || null;
  if (expectedDate !== null && !isValidDate(expectedDate)) {
    throw new DomainError("VALIDATION", "Enter a valid expected date (YYYY-MM-DD).", {
      expectedDate: "Enter a valid expected date (YYYY-MM-DD).",
    });
  }

  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new DomainError("VALIDATION", "Add at least one item.", {
      items: "Add at least one item.",
    });
  }

  const seenProducts = new Set<number>();
  const getProductStmt = db.prepare<[number], { id: number; archived: number }>(
    "SELECT id, archived FROM products WHERE id = ?",
  );

  for (const item of input.items) {
    if (seenProducts.has(item.productId)) {
      throw new DomainError(
        "VALIDATION",
        "Each product can appear only once per purchase order.",
        { items: "Each product can appear only once per purchase order." },
      );
    }
    seenProducts.add(item.productId);

    const prod = getProductStmt.get(item.productId);
    if (!prod || prod.archived === 1) {
      throw new DomainError("NOT_FOUND", "Product not found.");
    }

    if (typeof item.quantity !== "number" || !Number.isFinite(item.quantity) || item.quantity <= 0) {
      throw new DomainError("VALIDATION", "Enter a quantity greater than 0.", {
        quantity: "Enter a quantity greater than 0.",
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
        { unitCost: "Enter an amount of 0 or more, with at most 2 decimals." },
      );
    }
  }

  const status: "DRAFT" | "ORDERED" = input.status === "ORDERED" ? "ORDERED" : "DRAFT";
  const notes = input.notes?.trim() ? input.notes.trim().slice(0, 240) : null;

  const poId = db.transaction(() => {
    const poNo = nextPoNumber(db);
    const info = db
      .prepare<
        [string, number, string, string | null, string, string | null, string]
      >(
        `INSERT INTO purchase_orders (po_no, supplier_id, order_date, expected_date, status, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        poNo,
        input.supplierId,
        input.orderDate,
        expectedDate,
        status,
        notes,
        nowDbDateTime(),
      );
    const id = Number(info.lastInsertRowid);

    const insertItemStmt = db.prepare<[number, number, number, number]>(
      `INSERT INTO purchase_order_items (po_id, product_id, quantity, unit_cost)
       VALUES (?, ?, ?, ?)`,
    );
    for (const item of input.items) {
      const cleanQty = Math.round(item.quantity * 1000) / 1000;
      insertItemStmt.run(id, item.productId, cleanQty, item.unitCost);
    }
    return id;
  })();

  const created = getPurchaseOrderById(db, poId);
  if (!created) {
    throw new DomainError("INTERNAL", "Something went wrong. Please try again.");
  }
  return created;
}

export function updatePurchaseOrderStatus(
  db: BetterSqlite3.Database,
  input: { id: number; status: "DRAFT" | "ORDERED" | "CANCELLED" },
): PurchaseOrderDto {
  const existing = getPurchaseOrderById(db, input.id);
  if (!existing) {
    throw new DomainError("NOT_FOUND", "Purchase order not found.");
  }
  if (existing.status === "RECEIVED") {
    throw new DomainError("RULE", "Received purchase orders cannot be modified.");
  }

  db.prepare<[string, number]>("UPDATE purchase_orders SET status = ? WHERE id = ?").run(
    input.status,
    input.id,
  );

  const updated = getPurchaseOrderById(db, input.id);
  if (!updated) {
    throw new DomainError("INTERNAL", "Something went wrong. Please try again.");
  }
  return updated;
}

export function convertPurchaseOrderToInvoice(
  db: BetterSqlite3.Database,
  input: { poId: number; invoiceNo: string; invoiceDate: string; paidNow: number },
): { po: PurchaseOrderDto; invoice: InvoiceDto } {
  return db.transaction(() => {
    const existing = getPurchaseOrderById(db, input.poId);
    if (!existing) {
      throw new DomainError("NOT_FOUND", "Purchase order not found.");
    }
    if (existing.status === "RECEIVED") {
      throw new DomainError("RULE", "Purchase order has already been received.");
    }
    if (existing.status === "CANCELLED") {
      throw new DomainError("RULE", "Cancelled purchase orders cannot be received.");
    }

    const invoice = createInvoice(db, {
      supplierId: existing.supplierId,
      invoiceNo: input.invoiceNo,
      invoiceDate: input.invoiceDate,
      paidNow: input.paidNow,
      items: existing.items.map((it) => ({
        productId: it.productId,
        quantity: it.quantity,
        unitCost: it.unitCost,
      })),
    });

    db.prepare<[number, number]>(
      "UPDATE purchase_orders SET status = 'RECEIVED', received_invoice_id = ? WHERE id = ?",
    ).run(invoice.id, existing.id);

    const updatedPo = getPurchaseOrderById(db, existing.id);
    if (!updatedPo) {
      throw new DomainError("INTERNAL", "Something went wrong. Please try again.");
    }
    return { po: updatedPo, invoice };
  })();
}
