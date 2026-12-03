import type BetterSqlite3 from "better-sqlite3";
import { describe, expect, it, vi } from "vitest";
import type { Session } from "../session";

vi.mock("electron", () => ({
  app: { getVersion: () => "0.0.0" },
  ipcMain: { handle: vi.fn() },
}));

import { getLowStockHandler } from "./dashboard";

interface FakeProduct {
  id: number;
  name: string;
  code: string | null;
  category: string;
  quantity: number;
  reorderLevel: number;
  supplierId: number | null;
  supplierName: string | null;
  archived: 0 | 1;
}

function createFakeLowStockDb(initialProducts: FakeProduct[]) {
  const settings = new Map<string, string>();
  const products = initialProducts.map((p) => ({ ...p }));

  const db = {
    prepare: vi.fn((sql: string) => ({
      get: vi.fn((...args: unknown[]) => {
        if (sql.includes("FROM settings WHERE key = ?")) {
          const key = String(args[0]);
          const val = settings.get(key);
          return val !== undefined ? { value: val } : undefined;
        }
        if (sql.includes("COUNT(*) AS totalCount") && sql.includes("FROM products")) {
          const threshold = Number(args[0]);
          const matched = products.filter((p) => p.archived === 0 && p.quantity <= threshold);
          return {
            totalCount: matched.length,
            outOfStockCount: matched.filter((p) => p.quantity <= 0).length,
          };
        }
        return undefined;
      }),
      all: vi.fn((...args: unknown[]) => {
        if (sql.includes("FROM products p") && sql.includes("WHERE p.archived = 0 AND p.quantity <= ?")) {
          const threshold = Number(args[0]);
          return products
            .filter((p) => p.archived === 0 && p.quantity <= threshold)
            .sort((a, b) => a.quantity - b.quantity || a.name.localeCompare(b.name))
            .slice(0, 50)
            .map((p) => ({
              productId: p.id,
              name: p.name,
              code: p.code,
              category: p.category,
              quantity: p.quantity,
              reorderLevel: p.reorderLevel,
              supplierId: p.supplierId,
              supplierName: p.supplierName,
            }));
        }
        return [];
      }),
      run: vi.fn((...args: unknown[]) => {
        if (sql.includes("INSERT INTO settings")) {
          const [key, value] = args as [string, string];
          settings.set(key, value);
          return { changes: 1 };
        }
        return { changes: 0 };
      }),
    })),
  } as unknown as BetterSqlite3.Database;

  return { db, settings };
}

const ownerSession: Session = { userId: 1, username: "owner", role: "owner" };
const cashierSession: Session = { userId: 2, username: "clerk", role: "cashier" };

const sampleProducts: FakeProduct[] = [
  {
    id: 1,
    name: "Salt 1kg",
    code: "SALT-1",
    category: "Grocery",
    quantity: 0,
    reorderLevel: 5,
    supplierId: 10,
    supplierName: "Koshi Wholesale",
    archived: 0,
  },
  {
    id: 2,
    name: "Tea 250g",
    code: "TEA-250",
    category: "Beverages",
    quantity: 6,
    reorderLevel: 5,
    supplierId: 11,
    supplierName: "Ilam Tea Co",
    archived: 0,
  },
  {
    id: 3,
    name: "Sugar 1kg",
    code: "SUG-1",
    category: "Grocery",
    quantity: 18,
    reorderLevel: 10,
    supplierId: 10,
    supplierName: "Koshi Wholesale",
    archived: 0,
  },
  {
    id: 4,
    name: "Archived Soap",
    code: null,
    category: "Personal Care",
    quantity: 1,
    reorderLevel: 5,
    supplierId: 10,
    supplierName: "Koshi Wholesale",
    archived: 1,
  },
];

describe("DASH-6: dashboard:getLowStock IPC handler", () => {
  it("DASH-6: filters active products by user-defined threshold and persists when owner saves", async () => {
    const { db, settings } = createFakeLowStockDb(sampleProducts);

    // Default threshold is 10 -> returns Salt (0) and Tea (6), ignores Sugar (18) and Archived (1)
    const initial = await getLowStockHandler({}, { db, session: ownerSession });
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;
    expect(initial.data.threshold).toBe(10);
    expect(initial.data.totalCount).toBe(2);
    expect(initial.data.outOfStockCount).toBe(1);
    expect(initial.data.items.map((i) => i.name)).toEqual(["Salt 1kg", "Tea 250g"]);
    expect(initial.data.items[0]?.supplierName).toBe("Koshi Wholesale");

    // Owner updates threshold to 20 and saves -> Sugar (18) is now included and threshold saved
    const updated = await getLowStockHandler(
      { threshold: 20, save: true },
      { db, session: ownerSession },
    );
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.data.threshold).toBe(20);
    expect(updated.data.totalCount).toBe(3);
    expect(updated.data.items.map((i) => i.name)).toEqual(["Salt 1kg", "Tea 250g", "Sugar 1kg"]);
    expect(settings.get("low_stock_threshold")).toBe("20");

    // Subsequent call without threshold reads saved value 20
    const reloaded = await getLowStockHandler({}, { db, session: ownerSession });
    expect(reloaded.ok).toBe(true);
    if (!reloaded.ok) return;
    expect(reloaded.data.threshold).toBe(20);
  });

  it("DASH-6: redacts supplier metadata and ignores save flag for cashier role", async () => {
    const { db, settings } = createFakeLowStockDb(sampleProducts);

    const res = await getLowStockHandler(
      { threshold: 15, save: true },
      { db, session: cashierSession },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.threshold).toBe(15);
    expect(res.data.items[0]?.supplierId).toBeNull();
    expect(res.data.items[0]?.supplierName).toBeNull();
    expect(settings.has("low_stock_threshold")).toBe(false);
  });

  it("DASH-6: rejects negative or non-integer thresholds", async () => {
    const { db } = createFakeLowStockDb(sampleProducts);
    const neg = await getLowStockHandler({ threshold: -1 }, { db, session: ownerSession });
    expect(neg.ok).toBe(false);
    if (!neg.ok) expect(neg.error.code).toBe("VALIDATION");
  });
});
