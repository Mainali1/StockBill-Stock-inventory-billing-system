import type BetterSqlite3 from "better-sqlite3";
import { escapeLike } from "../sql";
import { addDays, isValidDate, nowDbDateTime, todayDb } from "../../domain/dates";
import {
  isNearingReorder,
  nearingReorderUpperBound,
  productStatus,
  stockAlertLevel,
} from "../../domain/stock";
import { DomainError } from "../../domain/errors";
import type {
  InventoryAlertSummaryDto,
  InventoryCsvRowInput,
  ProductDto,
  ProductInput,
  StockAdjustmentDto,
  StockAdjustmentReason,
  StockAlertFilter,
  StockMovementDto,
  StocktakeEntryInput,
  StocktakeResultDto,
} from "@shared/ipc/inventory";
import { isFractionalUnit, isValidUnitQty, roundQty } from "@shared/units";

export interface ListFilter {
  search?: string;
  category?: string | null;
  supplierId?: number | null;
  lowOnly?: boolean;
  expiringOnly?: boolean;
  stockAlert?: StockAlertFilter;
}

function normalizeUnit(unit?: string | null): string {
  const trimmed = unit?.trim().slice(0, 16) ?? "";
  return trimmed.length > 0 ? trimmed : "pcs";
}

function loadSupplierLinksMap(
  db: BetterSqlite3.Database,
  productIds: number[],
): Map<number, { supplierIds: number[]; supplierNames: string[] }> {
  const result = new Map<number, { supplierIds: number[]; supplierNames: string[] }>();
  if (productIds.length === 0) return result;

  const rows = db
    .prepare<[], { productId: number; supplierId: number; supplierName: string }>(
      `SELECT sp.product_id AS productId, s.id AS supplierId, s.name AS supplierName
       FROM supplier_products sp
       JOIN suppliers s ON s.id = sp.supplier_id
       WHERE s.archived = 0
       ORDER BY s.name COLLATE NOCASE ASC`,
    )
    .all();

  const idSet = new Set(productIds);
  for (const r of rows) {
    if (!idSet.has(r.productId)) continue;
    let entry = result.get(r.productId);
    if (!entry) {
      entry = { supplierIds: [], supplierNames: [] };
      result.set(r.productId, entry);
    }
    if (!entry.supplierIds.includes(r.supplierId)) {
      entry.supplierIds.push(r.supplierId);
      entry.supplierNames.push(r.supplierName);
    }
  }
  return result;
}

function enrichProductDto(
  r: {
    id: number;
    name: string;
    code: string | null;
    category: string;
    supplierId: number | null;
    supplierName: string | null;
    cost: number;
    price: number;
    quantity: number;
    reorderLevel: number;
    batchNo: string | null;
    expiryDate: string | null;
    unit: string | null;
  },
  links?: { supplierIds: number[]; supplierNames: string[] },
): ProductDto {
  const supplierIds: number[] = [];
  const supplierNames: string[] = [];

  if (r.supplierId !== null && r.supplierName) {
    supplierIds.push(r.supplierId);
    supplierNames.push(r.supplierName);
  } else if (r.supplierId !== null) {
    supplierIds.push(r.supplierId);
  }

  if (links) {
    links.supplierIds.forEach((sid, idx) => {
      if (!supplierIds.includes(sid)) {
        supplierIds.push(sid);
        const sname = links.supplierNames[idx];
        if (sname) supplierNames.push(sname);
      }
    });
  }

  return {
    id: r.id,
    name: r.name,
    code: r.code,
    category: r.category,
    supplierId: r.supplierId,
    supplierName: r.supplierName,
    supplierIds,
    supplierNames,
    cost: r.cost,
    price: r.price,
    quantity: r.quantity,
    reorderLevel: r.reorderLevel,
    batchNo: r.batchNo ?? null,
    expiryDate: r.expiryDate ?? null,
    unit: normalizeUnit(r.unit),
    status: productStatus(r.quantity, r.reorderLevel),
    alertLevel: stockAlertLevel(r.quantity, r.reorderLevel),
    nearingThreshold: nearingReorderUpperBound(r.reorderLevel),
  };
}

export function list(db: BetterSqlite3.Database, filter: ListFilter): ProductDto[] {
  let query = `
    SELECT
      p.id,
      p.name,
      p.code,
      p.category,
      p.supplier_id AS supplierId,
      s.name AS supplierName,
      p.cost,
      p.price,
      p.quantity,
      p.reorder_level AS reorderLevel,
      p.batch_no AS batchNo,
      p.expiry_date AS expiryDate,
      p.unit AS unit
    FROM products p
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.archived = 0
  `;
  const params: (string | number)[] = [];

  if (filter.search && filter.search.trim().length > 0) {
    const escaped = escapeLike(filter.search.trim());
    query += ` AND (p.name LIKE ? ESCAPE '\\' OR p.code LIKE ? ESCAPE '\\')`;
    const pattern = `%${escaped}%`;
    params.push(pattern, pattern);
  }

  if (filter.category && filter.category.trim().length > 0) {
    query += ` AND p.category = ?`;
    params.push(filter.category.trim());
  }

  if (typeof filter.supplierId === "number" && filter.supplierId > 0) {
    query += ` AND (p.supplier_id = ? OR EXISTS (SELECT 1 FROM supplier_products sp WHERE sp.product_id = p.id AND sp.supplier_id = ?))`;
    params.push(filter.supplierId, filter.supplierId);
  }

  if (filter.lowOnly) {
    query += ` AND p.quantity <= p.reorder_level`;
  }

  if (filter.expiringOnly) {
    const horizon = addDays(todayDb(), 30);
    query += ` AND p.expiry_date IS NOT NULL AND p.expiry_date <= ?`;
    params.push(horizon);
  }

  query += ` ORDER BY p.name COLLATE NOCASE ASC`;

  const stmt = db.prepare(query);
  const rows = stmt.all(...params) as {
    id: number;
    name: string;
    code: string | null;
    category: string;
    supplierId: number | null;
    supplierName: string | null;
    cost: number;
    price: number;
    quantity: number;
    reorderLevel: number;
    batchNo: string | null;
    expiryDate: string | null;
    unit: string | null;
  }[];

  const linksMap = loadSupplierLinksMap(
    db,
    rows.map((r) => r.id),
  );

  let mapped = rows.map((r) => enrichProductDto(r, linksMap.get(r.id)));

  if (filter.stockAlert && filter.stockAlert !== "all") {
    mapped = mapped.filter((item) => {
      if (filter.stockAlert === "out") return item.quantity <= 0;
      if (filter.stockAlert === "low") return item.quantity > 0 && item.quantity <= item.reorderLevel;
      if (filter.stockAlert === "nearing") return isNearingReorder(item.quantity, item.reorderLevel);
      if (filter.stockAlert === "alerts") {
        return item.quantity <= item.reorderLevel || isNearingReorder(item.quantity, item.reorderLevel);
      }
      return true;
    });
  }

  return mapped;
}

export function getAlertSummary(db: BetterSqlite3.Database): InventoryAlertSummaryDto {
  const rows = db
    .prepare<[], { quantity: number; reorderLevel: number }>(
      "SELECT quantity, reorder_level AS reorderLevel FROM products WHERE archived = 0",
    )
    .all();

  let outCount = 0;
  let lowCount = 0;
  let nearingCount = 0;

  for (const r of rows) {
    const level = stockAlertLevel(r.quantity, r.reorderLevel);
    if (level === "OUT") outCount += 1;
    else if (level === "LOW") lowCount += 1;
    else if (level === "NEARING") nearingCount += 1;
  }

  return {
    outCount,
    lowCount,
    nearingCount,
    totalAlerts: outCount + lowCount + nearingCount,
  };
}

export function listCategories(db: BetterSqlite3.Database): string[] {
  const stmt = db.prepare(`
    SELECT DISTINCT category
    FROM products
    WHERE archived = 0
    ORDER BY category COLLATE NOCASE ASC
  `);
  const rows = stmt.all() as { category: string }[];
  return rows.map((r) => r.category);
}

export function getProductDtoById(db: BetterSqlite3.Database, id: number): ProductDto | null {
  const stmt = db.prepare(`
    SELECT
      p.id,
      p.name,
      p.code,
      p.category,
      p.supplier_id AS supplierId,
      s.name AS supplierName,
      p.cost,
      p.price,
      p.quantity,
      p.reorder_level AS reorderLevel,
      p.batch_no AS batchNo,
      p.expiry_date AS expiryDate,
      p.unit AS unit
    FROM products p
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.id = ? AND p.archived = 0
  `);
  const r = stmt.get(id) as
    | {
        id: number;
        name: string;
        code: string | null;
        category: string;
        supplierId: number | null;
        supplierName: string | null;
        cost: number;
        price: number;
        quantity: number;
        reorderLevel: number;
        batchNo: string | null;
        expiryDate: string | null;
        unit: string | null;
      }
    | undefined;

  if (!r) return null;

  const linksMap = loadSupplierLinksMap(db, [r.id]);
  return enrichProductDto(r, linksMap.get(r.id));
}

export function saveProduct(
  db: BetterSqlite3.Database,
  input: ProductInput,
): { product: ProductDto; warnings: string[] } {
  const fields: Record<string, string> = {};

  const name = input.name?.trim() ?? "";
  if (name.length === 0 || name.length > 80) {
    fields["name"] = "Name is required.";
  }

  const category = input.category?.trim() ?? "";
  if (category.length === 0 || category.length > 40) {
    fields["category"] = "Category is required.";
  }

  let code: string | null = input.code?.trim() ?? null;
  if (code !== null && code.length === 0) {
    code = null;
  }
  if (code !== null && code.length > 40) {
    fields["code"] = "Code must be at most 40 characters.";
  }

  const unit = normalizeUnit(input.unit);
  const batchNo = input.batchNo?.trim() ? input.batchNo.trim().slice(0, 40) : null;
  const expiryRaw = input.expiryDate?.trim() ?? "";
  let expiryDate: string | null = null;
  if (expiryRaw.length > 0) {
    if (!isValidDate(expiryRaw)) {
      fields["expiryDate"] = "Enter a valid date (YYYY-MM-DD).";
    } else {
      expiryDate = expiryRaw;
    }
  }

  if (
    typeof input.cost !== "number" ||
    !Number.isInteger(input.cost) ||
    input.cost < 0
  ) {
    fields["cost"] = "Enter an amount of 0 or more, with at most 2 decimals.";
  }

  if (
    typeof input.price !== "number" ||
    !Number.isInteger(input.price) ||
    input.price < 0
  ) {
    fields["price"] = "Enter an amount of 0 or more, with at most 2 decimals.";
  }

  if (!isValidUnitQty(input.quantity, unit, { min: 0 })) {
    fields["quantity"] = isFractionalUnit(unit)
      ? "Enter a quantity of 0 or more (up to 3 decimals)."
      : "Enter a whole number of 0 or more.";
  }

  if (!isValidUnitQty(input.reorderLevel, unit, { min: 0 })) {
    fields["reorderLevel"] = isFractionalUnit(unit)
      ? "Enter a quantity of 0 or more (up to 3 decimals)."
      : "Enter a whole number of 0 or more.";
  }

  const checkSupplierStmt = db.prepare<[number], { id: number; archived: number }>(
    "SELECT id, archived FROM suppliers WHERE id = ?",
  );

  let primarySupplierId: number | null = null;
  if (
    input.supplierId === null ||
    input.supplierId === undefined ||
    !Number.isInteger(input.supplierId) ||
    input.supplierId <= 0
  ) {
    fields["supplierId"] = "Supplier is required.";
  } else {
    const supp = checkSupplierStmt.get(input.supplierId);
    if (!supp || supp.archived === 1) {
      fields["supplierId"] = "Choose a supplier from the list.";
    } else {
      primarySupplierId = supp.id;
    }
  }

  const extraSupplierIds: number[] = [];
  if (Array.isArray(input.supplierIds)) {
    for (const sid of input.supplierIds) {
      if (!Number.isInteger(sid) || sid <= 0) {
        fields["supplierId"] = "Choose a supplier from the list.";
        break;
      }
      const supp = checkSupplierStmt.get(sid);
      if (!supp || supp.archived === 1) {
        fields["supplierId"] = "Choose a supplier from the list.";
        break;
      }
      if (!extraSupplierIds.includes(sid)) {
        extraSupplierIds.push(sid);
      }
    }
  }

  if (code !== null) {
    const existing = input.id
      ? db
          .prepare<[string, number], { name: string }>(
            "SELECT name FROM products WHERE code = ? AND id != ?",
          )
          .get(code, input.id)
      : db
          .prepare<[string], { name: string }>("SELECT name FROM products WHERE code = ?")
          .get(code);

    if (existing) {
      throw new DomainError(
        "CONFLICT",
        `That code is already used by ${existing.name}.`,
        { code: `That code is already used by ${existing.name}.` },
      );
    }
  }

  if (Object.keys(fields).length > 0) {
    const firstMessage = Object.values(fields)[0] ?? "Validation failed.";
    throw new DomainError("VALIDATION", firstMessage, fields);
  }

  const warnings: string[] = [];
  if (input.price < input.cost) {
    warnings.push("Price is lower than cost. You will lose money on each sale.");
  }

  const allLinkedSuppliers = Array.from(
    new Set([primarySupplierId as number, ...extraSupplierIds]),
  );

  const savedId = db.transaction(() => {
    let id: number;

    if (input.id) {
      const existing = db
        .prepare<[number], { archived: number }>("SELECT archived FROM products WHERE id = ?")
        .get(input.id);
      if (!existing || existing.archived === 1) {
        throw new DomainError("NOT_FOUND", "Product not found.");
      }

      const normalizedQty = roundQty(input.quantity);
      const normalizedReorder = roundQty(input.reorderLevel);

      db.prepare(`
        UPDATE products
        SET name = ?, code = ?, category = ?, supplier_id = ?, cost = ?, price = ?, quantity = ?, reorder_level = ?, batch_no = ?, expiry_date = ?, unit = ?
        WHERE id = ?
      `).run(
        name,
        code,
        category,
        primarySupplierId,
        input.cost,
        input.price,
        normalizedQty,
        normalizedReorder,
        batchNo,
        expiryDate,
        unit,
        input.id,
      );
      id = input.id;
    } else {
      const normalizedQty = roundQty(input.quantity);
      const normalizedReorder = roundQty(input.reorderLevel);

      const info = db
        .prepare(`
          INSERT INTO products (name, code, category, supplier_id, cost, price, quantity, reorder_level, batch_no, expiry_date, unit, archived)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
        `)
        .run(
          name,
          code,
          category,
          primarySupplierId,
          input.cost,
          input.price,
          normalizedQty,
          normalizedReorder,
          batchNo,
          expiryDate,
          unit,
        );
      id = Number(info.lastInsertRowid);
    }

    if (Array.isArray(input.supplierIds)) {
      db.prepare<[number]>("DELETE FROM supplier_products WHERE product_id = ?").run(id);
    }

    const linkStmt = db.prepare<[number, number]>(
      "INSERT OR IGNORE INTO supplier_products (supplier_id, product_id) VALUES (?, ?)",
    );
    for (const sid of allLinkedSuppliers) {
      linkStmt.run(sid, id);
    }

    return id;
  })();

  const product = getProductDtoById(db, savedId);
  if (!product) {
    throw new DomainError("INTERNAL", "Something went wrong. Please try again.");
  }

  return { product, warnings };
}

export function deleteProduct(
  db: BetterSqlite3.Database,
  id: number,
): { result: "deleted" | "archived" } {
  const existing = db
    .prepare<[number], { id: number; archived: number }>("SELECT id, archived FROM products WHERE id = ?")
    .get(id);

  if (!existing || existing.archived === 1) {
    throw new DomainError("NOT_FOUND", "Product not found.");
  }

  const salesCount =
    db
      .prepare<[number], { count: number }>("SELECT COUNT(*) AS count FROM sales WHERE product_id = ?")
      .get(id)?.count ?? 0;

  const invoiceItemsCount =
    db
      .prepare<[number], { count: number }>(
        "SELECT COUNT(*) AS count FROM supplier_invoice_items WHERE product_id = ?",
      )
      .get(id)?.count ?? 0;

  if (salesCount > 0 || invoiceItemsCount > 0) {
    db.prepare("UPDATE products SET archived = 1 WHERE id = ?").run(id);
    return { result: "archived" };
  }

  db.prepare("DELETE FROM supplier_products WHERE product_id = ?").run(id);
  db.prepare("DELETE FROM stock_adjustments WHERE product_id = ?").run(id);
  db.prepare("DELETE FROM products WHERE id = ?").run(id);
  return { result: "deleted" };
}

export function adjustProductStock(
  db: BetterSqlite3.Database,
  input: {
    productId: number;
    delta: number;
    reason: StockAdjustmentReason;
    note?: string | null;
    actorUsername?: string;
  },
): { product: ProductDto; adjustment: StockAdjustmentDto } {
  const productRow = db
    .prepare<[number], { id: number; name: string; quantity: number; unit: string | null; archived: number }>(
      "SELECT id, name, quantity, unit, archived FROM products WHERE id = ?",
    )
    .get(input.productId);

  if (!productRow || productRow.archived === 1) {
    throw new DomainError("NOT_FOUND", "Product not found.");
  }

  const normalizedDelta = roundQty(input.delta);
  if (
    typeof input.delta !== "number" ||
    !Number.isFinite(input.delta) ||
    Math.abs(normalizedDelta) < 1e-9 ||
    !isValidUnitQty(Math.abs(input.delta), productRow.unit, { positive: true })
  ) {
    throw new DomainError(
      "VALIDATION",
      isFractionalUnit(productRow.unit)
        ? "Adjustment quantity must be non-zero (up to 3 decimals)."
        : "Adjustment quantity must be a non-zero whole number.",
    );
  }

  const nextQty = roundQty(productRow.quantity + normalizedDelta);
  if (nextQty < 0) {
    throw new DomainError("RULE", `Cannot reduce below 0 (current stock: ${productRow.quantity}).`);
  }

  const createdAt = nowDbDateTime();
  const note = input.note?.trim() || null;

  const adjId = db.transaction(() => {
    db.prepare<[number, number]>("UPDATE products SET quantity = ? WHERE id = ?").run(
      nextQty,
      input.productId,
    );
    const info = db
      .prepare<[number, number, string, string | null, string | null, string]>(
        `INSERT INTO stock_adjustments (product_id, delta, reason, note, actor_username, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.productId,
        normalizedDelta,
        input.reason,
        note,
        input.actorUsername ?? null,
        createdAt,
      );
    return Number(info.lastInsertRowid);
  })();

  const updated = getProductDtoById(db, input.productId)!;
  return {
    product: updated,
    adjustment: {
      id: adjId,
      productId: input.productId,
      productName: productRow.name,
      delta: normalizedDelta,
      reason: input.reason,
      note,
      createdAt,
    },
  };
}

export function applyStocktake(
  db: BetterSqlite3.Database,
  input: {
    entries: StocktakeEntryInput[];
    note?: string | null;
    actorUsername?: string;
  },
): StocktakeResultDto {
  if (!Array.isArray(input.entries) || input.entries.length === 0) {
    throw new DomainError("VALIDATION", "Enter at least one stocktake count.");
  }

  const seenIds = new Set<number>();
  for (const entry of input.entries) {
    if (seenIds.has(entry.productId)) {
      throw new DomainError("VALIDATION", "Each product can appear only once per stocktake.");
    }
    seenIds.add(entry.productId);
  }

  const createdAt = nowDbDateTime();
  const note = input.note?.trim() || "Physical stocktake";
  const selectProdStmt = db.prepare<
    [number],
    { id: number; name: string; quantity: number; unit: string | null; archived: number }
  >("SELECT id, name, quantity, unit, archived FROM products WHERE id = ?");
  const updateQtyStmt = db.prepare<[number, number]>(
    "UPDATE products SET quantity = ? WHERE id = ?",
  );
  const insertAdjStmt = db.prepare<[number, number, string, string | null, string | null, string]>(
    `INSERT INTO stock_adjustments (product_id, delta, reason, note, actor_username, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );

  const txResult = db.transaction(() => {
    let adjustedCount = 0;
    let unchangedCount = 0;
    const adjustments: StockAdjustmentDto[] = [];
    const adjustedProductIds: number[] = [];

    for (const entry of input.entries) {
      const prod = selectProdStmt.get(entry.productId);
      if (!prod || prod.archived === 1) {
        throw new DomainError("NOT_FOUND", "Product not found.");
      }

      if (!isValidUnitQty(entry.countedQty, prod.unit, { min: 0 })) {
        throw new DomainError(
          "VALIDATION",
          isFractionalUnit(prod.unit)
            ? `Invalid counted quantity for ${prod.name} (enter 0 or more, up to 3 decimals).`
            : `Invalid counted quantity for ${prod.name} (enter a whole number of 0 or more).`,
        );
      }

      const counted = roundQty(entry.countedQty);
      const delta = roundQty(counted - prod.quantity);
      if (Math.abs(delta) < 0.0005) {
        unchangedCount += 1;
        continue;
      }

      updateQtyStmt.run(counted, prod.id);
      const info = insertAdjStmt.run(
        prod.id,
        delta,
        "COUNT_CORRECTION",
        note,
        input.actorUsername ?? null,
        createdAt,
      );
      adjustments.push({
        id: Number(info.lastInsertRowid),
        productId: prod.id,
        productName: prod.name,
        delta,
        reason: "COUNT_CORRECTION",
        note,
        createdAt,
      });
      adjustedProductIds.push(prod.id);
      adjustedCount += 1;
    }

    return { adjustedCount, unchangedCount, adjustments, adjustedProductIds };
  })();

  const updatedProducts = txResult.adjustedProductIds
    .map((id) => getProductDtoById(db, id))
    .filter((p): p is ProductDto => p !== null);

  return {
    adjustedCount: txResult.adjustedCount,
    unchangedCount: txResult.unchangedCount,
    adjustments: txResult.adjustments,
    products: updatedProducts,
  };
}

export function listStockAdjustments(
  db: BetterSqlite3.Database,
  productId?: number,
): StockAdjustmentDto[] {
  let sql = `
    SELECT
      sa.id,
      sa.product_id AS productId,
      p.name AS productName,
      sa.delta,
      sa.reason,
      sa.note,
      sa.created_at AS createdAt
    FROM stock_adjustments sa
    JOIN products p ON p.id = sa.product_id
  `;
  const params: number[] = [];
  if (productId !== undefined) {
    sql += " WHERE sa.product_id = ?";
    params.push(productId);
  }
  sql += " ORDER BY sa.id DESC LIMIT 200";
  return db.prepare(sql).all(...params) as StockAdjustmentDto[];
}

export function listStockMovements(
  db: BetterSqlite3.Database,
  productId: number,
  options?: { includePurchaseCost?: boolean },
): StockMovementDto[] {
  const includePurchaseCost = options?.includePurchaseCost ?? true;

  const purchaseRows = db
    .prepare<
      [number],
      {
        id: number;
        quantity: number;
        unitCost: number;
        invoiceNo: string;
        supplierName: string;
        batchNo: string | null;
        occurredAt: string;
      }
    >(
      `SELECT
         item.id,
         item.quantity,
         item.unit_cost AS unitCost,
         inv.invoice_no AS invoiceNo,
         s.name AS supplierName,
         item.batch_no AS batchNo,
         inv.invoice_date || ' 00:00' AS occurredAt
       FROM supplier_invoice_items item
       JOIN supplier_invoices inv ON inv.id = item.invoice_id
       JOIN suppliers s ON s.id = inv.supplier_id
       WHERE item.product_id = ?`,
    )
    .all(productId);

  const saleRows = db
    .prepare<
      [number],
      {
        id: number;
        quantity: number;
        unitPrice: number;
        billNo: string | null;
        occurredAt: string;
      }
    >(
      `SELECT
         id,
         quantity,
         unit_price AS unitPrice,
         bill_no AS billNo,
         sold_at AS occurredAt
       FROM sales
       WHERE product_id = ?`,
    )
    .all(productId);

  const returnRows = db
    .prepare<
      [number],
      {
        id: number;
        quantity: number;
        unitPrice: number;
        returnNo: string;
        reason: string | null;
        occurredAt: string;
      }
    >(
      `SELECT
         ri.id,
         ri.quantity,
         ri.unit_price AS unitPrice,
         sr.return_no AS returnNo,
         sr.reason,
         sr.returned_at AS occurredAt
       FROM sale_return_items ri
       JOIN sale_returns sr ON sr.id = ri.return_id
       WHERE ri.product_id = ?`,
    )
    .all(productId);

  const adjustmentRows = db
    .prepare<
      [number],
      {
        id: number;
        delta: number;
        reason: string;
        note: string | null;
        occurredAt: string;
      }
    >(
      `SELECT
         id,
         delta,
         reason,
         note,
         created_at AS occurredAt
       FROM stock_adjustments
       WHERE product_id = ?`,
    )
    .all(productId);

  const combined: StockMovementDto[] = [
    ...purchaseRows.map((p) => ({
      id: `purchase-${p.id}`,
      type: "PURCHASE" as const,
      delta: p.quantity,
      unitCostOrPrice: includePurchaseCost ? p.unitCost : null,
      reference: p.invoiceNo,
      note: p.batchNo ? `${p.supplierName} (Batch ${p.batchNo})` : p.supplierName,
      occurredAt: p.occurredAt,
    })),
    ...saleRows.map((s) => ({
      id: `sale-${s.id}`,
      type: "SALE" as const,
      delta: -s.quantity,
      unitCostOrPrice: s.unitPrice,
      reference: s.billNo ?? "POS",
      note: null,
      occurredAt: s.occurredAt,
    })),
    ...returnRows.map((r) => ({
      id: `return-${r.id}`,
      type: "RETURN" as const,
      delta: r.quantity,
      unitCostOrPrice: r.unitPrice,
      reference: r.returnNo,
      note: r.reason ?? null,
      occurredAt: r.occurredAt,
    })),
    ...adjustmentRows.map((a) => ({
      id: `adj-${a.id}`,
      type: "ADJUSTMENT" as const,
      delta: a.delta,
      unitCostOrPrice: null,
      reference: a.reason,
      note: a.note ?? null,
      occurredAt: a.occurredAt,
    })),
  ];

  combined.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  return combined.slice(0, 100);
}

export function importProductsCsv(
  db: BetterSqlite3.Database,
  rows: InventoryCsvRowInput[],
  defaultSupplierId?: number | null,
): { created: number; updated: number } {
  if (!rows || rows.length === 0) {
    throw new DomainError("VALIDATION", "No valid rows found to import.");
  }

  const getSupplierById = db.prepare<[number], { id: number; archived: number }>(
    "SELECT id, archived FROM suppliers WHERE id = ?",
  );
  const getSupplierByName = db.prepare<[string], { id: number }>(
    "SELECT id FROM suppliers WHERE archived = 0 AND LOWER(name) = LOWER(?)",
  );

  let fallbackSupplierId: number | null = null;
  if (defaultSupplierId !== undefined && defaultSupplierId !== null) {
    const sup = getSupplierById.get(defaultSupplierId);
    if (!sup || sup.archived === 1) {
      throw new DomainError("VALIDATION", "Choose an active default supplier.", {
        defaultSupplierId: "Choose an active supplier.",
      });
    }
    fallbackSupplierId = sup.id;
  }

  return db.transaction(() => {
    let created = 0;
    let updated = 0;

    const insertLinkStmt = db.prepare<[number, number]>(
      "INSERT OR IGNORE INTO supplier_products (supplier_id, product_id) VALUES (?, ?)",
    );

    for (const row of rows) {
      const name = row.name.trim();
      const category = row.category.trim() || "General";
      const code = row.code?.trim() || null;
      const unit = normalizeUnit(row.unit);
      if (!name) continue;

      let rowSupplierId: number | null = null;
      let rowSpecifiedSupplier = false;

      if (row.supplierId !== undefined && row.supplierId !== null) {
        rowSpecifiedSupplier = true;
        const sup = getSupplierById.get(row.supplierId);
        if (!sup || sup.archived === 1) {
          throw new DomainError("VALIDATION", `Unknown supplier for ${name}.`, {
            defaultSupplierId: `Unknown supplier ID for ${name}.`,
          });
        }
        rowSupplierId = sup.id;
      } else if (row.supplierName && row.supplierName.trim().length > 0) {
        rowSpecifiedSupplier = true;
        const sup = getSupplierByName.get(row.supplierName.trim());
        if (!sup) {
          throw new DomainError(
            "VALIDATION",
            `Supplier "${row.supplierName.trim()}" not found for ${name}. Create the supplier first or select a default supplier.`,
            {
              defaultSupplierId: `Supplier "${row.supplierName.trim()}" not found.`,
            },
          );
        }
        rowSupplierId = sup.id;
      }

      const existing = code
        ? db
            .prepare<[string], { id: number; supplier_id: number | null }>(
              "SELECT id, supplier_id FROM products WHERE archived = 0 AND LOWER(code) = LOWER(?)",
            )
            .get(code)
        : db
            .prepare<[string], { id: number; supplier_id: number | null }>(
              "SELECT id, supplier_id FROM products WHERE archived = 0 AND LOWER(name) = LOWER(?)",
            )
            .get(name);

      const normalizedRowQty = roundQty(row.quantity);
      const normalizedRowReorder = roundQty(row.reorderLevel);
      if (!isValidUnitQty(normalizedRowQty, unit, { min: 0 }) || !isValidUnitQty(normalizedRowReorder, unit, { min: 0 })) {
        throw new DomainError(
          "VALIDATION",
          isFractionalUnit(unit)
            ? `Invalid quantity for ${name} (enter 0 or more, up to 3 decimals).`
            : `Invalid quantity for ${name} (enter a whole number of 0 or more).`,
        );
      }

      if (existing) {
        const nextSupplierId =
          rowSupplierId ?? existing.supplier_id ?? fallbackSupplierId;
        if (nextSupplierId === null) {
          throw new DomainError(
            "VALIDATION",
            `Choose a supplier for ${name} before importing.`,
            { defaultSupplierId: "Supplier is required." },
          );
        }

        if (rowSpecifiedSupplier || existing.supplier_id === null) {
          db.prepare<[string, string, number, number, number, number, number, string, number]>(
            `UPDATE products SET name = ?, category = ?, supplier_id = ?, cost = ?, price = ?, quantity = ?, reorder_level = ?, unit = ? WHERE id = ?`,
          ).run(
            name,
            category,
            nextSupplierId,
            row.cost,
            row.price,
            normalizedRowQty,
            normalizedRowReorder,
            unit,
            existing.id,
          );
        } else {
          db.prepare<[string, string, number, number, number, number, string, number]>(
            `UPDATE products SET name = ?, category = ?, cost = ?, price = ?, quantity = ?, reorder_level = ?, unit = ? WHERE id = ?`,
          ).run(
            name,
            category,
            row.cost,
            row.price,
            normalizedRowQty,
            normalizedRowReorder,
            unit,
            existing.id,
          );
        }

        insertLinkStmt.run(nextSupplierId, existing.id);
        updated += 1;
      } else {
        const resolvedSupplierId = rowSupplierId ?? fallbackSupplierId;
        if (resolvedSupplierId === null) {
          throw new DomainError(
            "VALIDATION",
            "Choose a default supplier before importing new products.",
            { defaultSupplierId: "Supplier is required for new products." },
          );
        }

        const info = db
          .prepare<[string, string | null, string, number, number, number, number, number, string]>(
            `INSERT INTO products (name, code, category, supplier_id, cost, price, quantity, reorder_level, unit, archived)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          )
          .run(
            name,
            code,
            category,
            resolvedSupplierId,
            row.cost,
            row.price,
            normalizedRowQty,
            normalizedRowReorder,
            unit,
          );
        const newId = Number(info.lastInsertRowid);
        insertLinkStmt.run(resolvedSupplierId, newId);
        created += 1;
      }
    }

    return { created, updated };
  })();
}
