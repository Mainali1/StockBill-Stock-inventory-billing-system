import type BetterSqlite3 from "better-sqlite3";
import { parseFallbackBarcodeId } from "@shared/barcode";
import { roundQty } from "@shared/units";
import { escapeLike } from "../sql";
import { DomainError } from "../../domain/errors";
import type { SalePickerProductDto } from "@shared/ipc/sales";

export interface ProductRecord {
  id: number;
  name: string;
  code: string | null;
  category: string;
  supplier_id: number | null;
  cost: number;
  price: number;
  quantity: number;
  reorder_level: number;
  unit: string | null;
  archived: number;
}

export function getById(db: BetterSqlite3.Database, id: number): ProductRecord | null {
  const stmt = db.prepare<[number], ProductRecord>(
    "SELECT id, name, code, category, supplier_id, cost, price, quantity, reorder_level, unit, archived FROM products WHERE id = ?"
  );
  return stmt.get(id) ?? null;
}

export function listForPicker(
  db: BetterSqlite3.Database,
  filter: { search?: string; category?: string | null }
): SalePickerProductDto[] {
  let query = `
    SELECT id, name, code, category, quantity, price, cost, unit
    FROM products
    WHERE archived = 0
  `;
  const params: (string | number)[] = [];

  if (filter.search && filter.search.trim().length > 0) {
    const trimmed = filter.search.trim();
    const escaped = escapeLike(trimmed);
    const pattern = `%${escaped}%`;
    const fallbackId = parseFallbackBarcodeId(trimmed);
    if (fallbackId !== null) {
      query += ` AND (name LIKE ? ESCAPE '\\' OR code LIKE ? ESCAPE '\\' OR id = ?)`;
      params.push(pattern, pattern, fallbackId);
    } else {
      query += ` AND (name LIKE ? ESCAPE '\\' OR code LIKE ? ESCAPE '\\')`;
      params.push(pattern, pattern);
    }
  }

  if (filter.category && filter.category.trim().length > 0) {
    query += ` AND category = ?`;
    params.push(filter.category.trim());
  }

  query += ` ORDER BY name COLLATE NOCASE ASC`;

  const stmt = db.prepare(query);
  const rows = stmt.all(...params) as {
    id: number;
    name: string;
    code: string | null;
    category: string;
    quantity: number;
    price: number;
    cost: number;
    unit: string | null;
  }[];

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    code: r.code,
    category: r.category,
    quantity: r.quantity,
    price: r.price,
    cost: r.cost,
    unit: r.unit ?? "pcs",
  }));
}

export function adjustStock(
  db: BetterSqlite3.Database,
  productId: number,
  delta: number
): void {
  const product = getById(db, productId);
  if (!product) {
    throw new DomainError("NOT_FOUND", "Product not found.");
  }

  const newQty = roundQty(product.quantity + delta);
  if (newQty < -1e-9) {
    throw new DomainError("RULE", `Only ${product.quantity} of ${product.name} in stock.`);
  }

  const stmt = db.prepare<[number, number]>("UPDATE products SET quantity = ? WHERE id = ?");
  stmt.run(Math.max(0, newQty), productId);
}
