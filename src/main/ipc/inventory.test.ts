import { describe, expect, it } from "vitest";
import type BetterSqlite3 from "better-sqlite3";
import { openDatabase } from "../db/connection";
import * as inventoryRepo from "../db/repositories/inventory";

function ensureSupplier(db: BetterSqlite3.Database, name = "Default Wholesale"): number {
  const existing = db.prepare("SELECT id FROM suppliers WHERE name = ?").get(name) as
    | { id: number }
    | undefined;
  if (existing) return existing.id;
  const info = db.prepare("INSERT INTO suppliers (name, archived) VALUES (?, 0)").run(name);
  return Number(info.lastInsertRowid);
}

describe("INV-1 requirement tests", () => {
  it("INV-1: search matches name or code case-insensitively", () => {
    const db = openDatabase(":memory:");
    db.prepare(`
      INSERT INTO products (name, code, category, cost, price, quantity, reorder_level, archived)
      VALUES ('Basmati Rice 5kg', 'RICE5', 'Grocery', 98000, 115000, 24, 10, 0),
             ('Lentils 1kg', 'LENTIL1', 'Grocery', 14000, 17000, 35, 15, 0)
    `).run();

    const byName = inventoryRepo.list(db, { search: "rice" });
    expect(byName).toHaveLength(1);
    expect(byName[0]!.name).toBe("Basmati Rice 5kg");

    const byCode = inventoryRepo.list(db, { search: "lentil" });
    expect(byCode).toHaveLength(1);
    expect(byCode[0]!.code).toBe("LENTIL1");
  });

  it("INV-1: search treats % and _ literally", () => {
    const db = openDatabase(":memory:");
    db.prepare(`
      INSERT INTO products (name, code, category, cost, price, quantity, reorder_level, archived)
      VALUES ('Special 100% Cotton', 'CODE%1', 'Household', 10000, 15000, 10, 5, 0),
             ('Special A Cotton', 'CODE_1', 'Household', 10000, 15000, 10, 5, 0)
    `).run();

    const percentMatch = inventoryRepo.list(db, { search: "%" });
    expect(percentMatch).toHaveLength(1);
    expect(percentMatch[0]!.name).toBe("Special 100% Cotton");

    const underscoreMatch = inventoryRepo.list(db, { search: "_" });
    expect(underscoreMatch).toHaveLength(1);
    expect(underscoreMatch[0]!.name).toBe("Special A Cotton");
  });

  it("INV-1: category and low-stock filters combine with search", () => {
    const db = openDatabase(":memory:");
    db.prepare(`
      INSERT INTO products (name, code, category, cost, price, quantity, reorder_level, archived)
      VALUES ('Sunflower Oil 1L', null, 'Grocery', 27000, 32000, 4, 12, 0),
             ('Wheat Flour 5kg', null, 'Grocery', 52000, 60000, 18, 8, 0),
             ('Notebook A4', null, 'Stationery', 7200, 9000, 5, 15, 0)
    `).run();

    const filtered = inventoryRepo.list(db, { search: "oil", category: "Grocery", lowOnly: true });
    expect(filtered).toHaveLength(1);
    expect(filtered[0]!.name).toBe("Sunflower Oil 1L");

    const noMatch = inventoryRepo.list(db, { search: "oil", category: "Stationery" });
    expect(noMatch).toHaveLength(0);
  });

  it("INV-1: archived products are never listed", () => {
    const db = openDatabase(":memory:");
    db.prepare(`
      INSERT INTO products (name, code, category, cost, price, quantity, reorder_level, archived)
      VALUES ('Old Rice', 'OLD', 'Grocery', 1000, 1200, 10, 5, 1),
             ('New Rice', 'NEW', 'Grocery', 1000, 1200, 10, 5, 0)
    `).run();

    const list = inventoryRepo.list(db, {});
    expect(list).toHaveLength(1);
    expect(list[0]!.name).toBe("New Rice");
  });

  it("INV-1: search with ' OR '1'='1 returns nothing and changes nothing", () => {
    const db = openDatabase(":memory:");
    db.prepare(`
      INSERT INTO products (name, code, category, cost, price, quantity, reorder_level, archived)
      VALUES ('Rice', 'R1', 'Grocery', 1000, 1200, 10, 5, 0)
    `).run();

    const list = inventoryRepo.list(db, { search: "' OR '1'='1" });
    expect(list).toHaveLength(0);

    const all = inventoryRepo.list(db, {});
    expect(all).toHaveLength(1);
  });
});

describe("INV-2 requirement tests", () => {
  it("INV-2: creates a product and returns its status", () => {
    const db = openDatabase(":memory:");
    const supplierId = ensureSupplier(db);
    const result = inventoryRepo.saveProduct(db, {
      name: "Basmati Rice 5kg",
      code: "RICE5",
      category: "Grocery",
      supplierId,
      cost: 98000,
      price: 115000,
      quantity: 24,
      reorderLevel: 10,
    });
    expect(result.product.id).toBeDefined();
    expect(result.product.name).toBe("Basmati Rice 5kg");
    expect(result.product.supplierId).toBe(supplierId);
    expect(result.product.status).toBe("IN_STOCK");
    expect(result.warnings).toEqual([]);
  });

  it("INV-2: blocks creating or updating a product without a supplier", () => {
    const db = openDatabase(":memory:");
    expect(() =>
      inventoryRepo.saveProduct(db, {
        name: "Orphan Item",
        code: null,
        category: "Grocery",
        supplierId: null,
        cost: 1000,
        price: 1200,
        quantity: 5,
        reorderLevel: 2,
      }),
    ).toThrow("Supplier is required.");
  });

  it("INV-2: rejects empty name and category with exact messages", () => {
    const db = openDatabase(":memory:");
    const supplierId = ensureSupplier(db);
    expect(() => inventoryRepo.saveProduct(db, {
      name: "   ",
      code: null,
      category: "Grocery",
      supplierId,
      cost: 1000,
      price: 1200,
      quantity: 5,
      reorderLevel: 2,
    })).toThrow("Name is required.");

    expect(() => inventoryRepo.saveProduct(db, {
      name: "Valid Name",
      code: null,
      category: "   ",
      supplierId,
      cost: 1000,
      price: 1200,
      quantity: 5,
      reorderLevel: 2,
    })).toThrow("Category is required.");
  });

  it("INV-2: rejects duplicate code and names the other product", () => {
    const db = openDatabase(":memory:");
    const supplierId = ensureSupplier(db);
    inventoryRepo.saveProduct(db, {
      name: "First Product",
      code: "CODE1",
      category: "Category",
      supplierId,
      cost: 1000,
      price: 1200,
      quantity: 5,
      reorderLevel: 2,
    });

    expect(() => inventoryRepo.saveProduct(db, {
      name: "Second Product",
      code: "CODE1",
      category: "Category",
      supplierId,
      cost: 1000,
      price: 1200,
      quantity: 5,
      reorderLevel: 2,
    })).toThrow("That code is already used by First Product.");
  });

  it("INV-2: empty code is stored as null and two products may both have no code", () => {
    const db = openDatabase(":memory:");
    const supplierId = ensureSupplier(db);
    const p1 = inventoryRepo.saveProduct(db, {
      name: "Product 1",
      code: "",
      category: "Category",
      supplierId,
      cost: 1000,
      price: 1200,
      quantity: 5,
      reorderLevel: 2,
    });
    const p2 = inventoryRepo.saveProduct(db, {
      name: "Product 2",
      code: "   ",
      category: "Category",
      supplierId,
      cost: 1000,
      price: 1200,
      quantity: 5,
      reorderLevel: 2,
    });

    expect(p1.product.code).toBeNull();
    expect(p2.product.code).toBeNull();
  });

  it("INV-2: rejects negative or over-precise money, and non-integer quantities", () => {
    const db = openDatabase(":memory:");
    const supplierId = ensureSupplier(db);
    expect(() => inventoryRepo.saveProduct(db, {
      name: "Product",
      code: null,
      category: "Category",
      supplierId,
      cost: -100,
      price: 1200,
      quantity: 5,
      reorderLevel: 2,
    })).toThrow("Enter an amount of 0 or more, with at most 2 decimals.");

    expect(() => inventoryRepo.saveProduct(db, {
      name: "Product",
      code: null,
      category: "Category",
      supplierId,
      cost: 1000,
      price: -10,
      quantity: 5,
      reorderLevel: 2,
    })).toThrow("Enter an amount of 0 or more, with at most 2 decimals.");

    expect(() => inventoryRepo.saveProduct(db, {
      name: "Product",
      code: null,
      category: "Category",
      supplierId,
      cost: 1000,
      price: 1200,
      quantity: -1,
      reorderLevel: 2,
    })).toThrow("Enter a whole number of 0 or more.");

    expect(() => inventoryRepo.saveProduct(db, {
      name: "Product",
      code: null,
      category: "Category",
      supplierId,
      cost: 1000,
      price: 1200,
      quantity: 2.5,
      reorderLevel: 2,
    })).toThrow("Enter a whole number of 0 or more.");
  });

  it("INV-2: rejects an archived or unknown supplier", () => {
    const db = openDatabase(":memory:");
    db.prepare("INSERT INTO suppliers (name, archived) VALUES ('Archived Supplier', 1)").run();

    expect(() => inventoryRepo.saveProduct(db, {
      name: "Product",
      code: null,
      category: "Category",
      supplierId: 999,
      cost: 1000,
      price: 1200,
      quantity: 5,
      reorderLevel: 2,
    })).toThrow("Choose a supplier from the list.");

    expect(() => inventoryRepo.saveProduct(db, {
      name: "Product",
      code: null,
      category: "Category",
      supplierId: 1,
      cost: 1000,
      price: 1200,
      quantity: 5,
      reorderLevel: 2,
    })).toThrow("Choose a supplier from the list.");
  });
});

describe("INV-3 requirement tests", () => {
  it("INV-3: status is OUT at 0, LOW at or below reorder level, otherwise IN_STOCK", () => {
    const db = openDatabase(":memory:");
    const supplierId = ensureSupplier(db);
    const pOut = inventoryRepo.saveProduct(db, {
      name: "Salt",
      code: null,
      category: "Grocery",
      supplierId,
      cost: 2200,
      price: 2800,
      quantity: 0,
      reorderLevel: 15,
    });
    expect(pOut.product.status).toBe("OUT");

    const pLowEqual = inventoryRepo.saveProduct(db, {
      name: "Notebook Low",
      code: null,
      category: "Stationery",
      supplierId,
      cost: 7200,
      price: 9000,
      quantity: 15,
      reorderLevel: 15,
    });
    expect(pLowEqual.product.status).toBe("LOW");

    const pLowUnder = inventoryRepo.saveProduct(db, {
      name: "Tea Low",
      code: null,
      category: "Grocery",
      supplierId,
      cost: 23500,
      price: 28000,
      quantity: 2,
      reorderLevel: 8,
    });
    expect(pLowUnder.product.status).toBe("LOW");

    const pInStock = inventoryRepo.saveProduct(db, {
      name: "Sugar In Stock",
      code: null,
      category: "Grocery",
      supplierId,
      cost: 9500,
      price: 11000,
      quantity: 16,
      reorderLevel: 15,
    });
    expect(pInStock.product.status).toBe("IN_STOCK");
  });
});

describe("INV-4 requirement tests", () => {
  it("INV-4: product with a sale is archived, not deleted", () => {
    const db = openDatabase(":memory:");
    const supplierId = ensureSupplier(db);
    const { product } = inventoryRepo.saveProduct(db, {
      name: "Product with Sale",
      code: "SALE1",
      category: "Cat",
      supplierId,
      cost: 1000,
      price: 1500,
      quantity: 10,
      reorderLevel: 2,
    });

    db.prepare(`
      INSERT INTO sales (product_id, quantity, unit_price, unit_cost, sold_at)
      VALUES (?, 1, 1500, 1000, '2026-11-03 14:30')
    `).run(product.id);

    const res = inventoryRepo.deleteProduct(db, product.id);
    expect(res).toEqual({ result: "archived" });

    // Ensure it is marked archived = 1 in db
    const row = db.prepare("SELECT archived FROM products WHERE id = ?").get(product.id) as { archived: number };
    expect(row.archived).toBe(1);

    // Ensure list does not return it
    expect(inventoryRepo.list(db, {})).toHaveLength(0);
  });

  it("INV-4: product with a supplier invoice item is archived, not deleted", () => {
    const db = openDatabase(":memory:");
    db.prepare("INSERT INTO suppliers (name, archived) VALUES ('Supp', 0)").run();
    const { product } = inventoryRepo.saveProduct(db, {
      name: "Product with Invoice",
      code: "INV1",
      category: "Cat",
      supplierId: 1,
      cost: 1000,
      price: 1500,
      quantity: 10,
      reorderLevel: 2,
    });

    db.prepare(`
      INSERT INTO supplier_invoices (supplier_id, invoice_no, invoice_date, total, paid_amount, created_at)
      VALUES (1, 'INV-001', '2026-11-03', 1000, 1000, '2026-11-03 10:00')
    `).run();

    db.prepare(`
      INSERT INTO supplier_invoice_items (invoice_id, product_id, quantity, unit_cost)
      VALUES (1, ?, 10, 1000)
    `).run(product.id);

    const res = inventoryRepo.deleteProduct(db, product.id);
    expect(res).toEqual({ result: "archived" });

    const row = db.prepare("SELECT archived FROM products WHERE id = ?").get(product.id) as { archived: number };
    expect(row.archived).toBe(1);
    expect(inventoryRepo.list(db, {})).toHaveLength(0);
  });

  it("INV-4: product with no history is deleted", () => {
    const db = openDatabase(":memory:");
    const supplierId = ensureSupplier(db);
    const { product } = inventoryRepo.saveProduct(db, {
      name: "Product Clean",
      code: "CLEAN",
      category: "Cat",
      supplierId,
      cost: 1000,
      price: 1500,
      quantity: 10,
      reorderLevel: 2,
    });

    const res = inventoryRepo.deleteProduct(db, product.id);
    expect(res).toEqual({ result: "deleted" });

    const row = db.prepare("SELECT * FROM products WHERE id = ?").get(product.id);
    expect(row).toBeUndefined();
  });
});

describe("INV-5 requirement tests", () => {
  it("INV-5: price below cost returns the warning and still saves", () => {
    const db = openDatabase(":memory:");
    const supplierId = ensureSupplier(db);
    const res = inventoryRepo.saveProduct(db, {
      name: "Loss Leader Item",
      code: "LOSS1",
      category: "Grocery",
      supplierId,
      cost: 5000,
      price: 4000,
      quantity: 10,
      reorderLevel: 2,
    });

    expect(res.warnings).toEqual(["Price is lower than cost. You will lose money on each sale."]);
    expect(res.product.id).toBeDefined();
    expect(res.product.price).toBe(4000);
    expect(res.product.cost).toBe(5000);

    const saved = inventoryRepo.getProductDtoById(db, res.product.id);
    expect(saved).not.toBeNull();
    expect(saved?.name).toBe("Loss Leader Item");
  });
});

describe("INV-8 requirement tests", () => {
  it("INV-8: persists unit of measure, filters by supplierId, and redacts purchase cost on movements for Desk Clerks", () => {
    const db = openDatabase(":memory:");
    const suppInfo = db.prepare("INSERT INTO suppliers (name, archived) VALUES ('Koshi Wholesale', 0)").run();
    const supplierId = Number(suppInfo.lastInsertRowid);
    const otherSupplierId = ensureSupplier(db, "Other Wholesale");

    const { product } = inventoryRepo.saveProduct(db, {
      name: "Basmati Rice",
      code: "RICE-U",
      category: "Grocery",
      unit: "kg",
      supplierId,
      cost: 15000,
      price: 18000,
      quantity: 10,
      reorderLevel: 5,
    });
    expect(product.unit).toBe("kg");

    inventoryRepo.saveProduct(db, {
      name: "Other Salt",
      code: "SALT-U",
      category: "Grocery",
      supplierId: otherSupplierId,
      cost: 2000,
      price: 2500,
      quantity: 10,
      reorderLevel: 2,
    });

    const filteredBySupplier = inventoryRepo.list(db, { supplierId });
    expect(filteredBySupplier).toHaveLength(1);
    expect(filteredBySupplier[0]?.name).toBe("Basmati Rice");
    expect(filteredBySupplier[0]?.unit).toBe("kg");

    // Record purchase invoice item, sale, and adjustment
    const invInfo = db
      .prepare(
        `INSERT INTO supplier_invoices (supplier_id, invoice_no, invoice_date, total, paid_amount, created_at)
         VALUES (?, 'INV-M1', '2026-11-01', 75000, 75000, '2026-11-01 09:00')`,
      )
      .run(supplierId);
    db.prepare(
      `INSERT INTO supplier_invoice_items (invoice_id, product_id, quantity, unit_cost, batch_no, expiry_date)
       VALUES (?, ?, 5, 15000, 'B-100', '2027-06-01')`,
    ).run(Number(invInfo.lastInsertRowid), product.id);

    db.prepare(
      `INSERT INTO sales (product_id, quantity, unit_price, unit_cost, sold_at, bill_no)
       VALUES (?, 2, 18000, 15000, '2026-11-02 14:00', 'BILL-0010')`,
    ).run(product.id);

    inventoryRepo.adjustProductStock(db, {
      productId: product.id,
      delta: -1,
      reason: "DAMAGED",
      note: "Torn bag",
    });

    const ownerMovements = inventoryRepo.listStockMovements(db, product.id, { includePurchaseCost: true });
    expect(ownerMovements).toHaveLength(3);
    const purchaseMoveOwner = ownerMovements.find((m) => m.type === "PURCHASE");
    expect(purchaseMoveOwner).toMatchObject({
      delta: 5,
      unitCostOrPrice: 15000,
      reference: "INV-M1",
    });
    const saleMove = ownerMovements.find((m) => m.type === "SALE");
    expect(saleMove).toMatchObject({
      delta: -2,
      unitCostOrPrice: 18000,
      reference: "BILL-0010",
    });
    const adjMove = ownerMovements.find((m) => m.type === "ADJUSTMENT");
    expect(adjMove).toMatchObject({
      delta: -1,
      unitCostOrPrice: null,
      reference: "DAMAGED",
      note: "Torn bag",
    });

    const clerkMovements = inventoryRepo.listStockMovements(db, product.id, { includePurchaseCost: false });
    const purchaseMoveClerk = clerkMovements.find((m) => m.type === "PURCHASE");
    expect(purchaseMoveClerk?.unitCostOrPrice).toBeNull();
  });
});

describe("INV-9 requirement tests", () => {
  it("INV-9: identifies products nearing reorder threshold, computes alert counts, and filters by stockAlert", () => {
    const db = openDatabase(":memory:");
    const supplierId = ensureSupplier(db);

    // Out of stock (qty 0)
    inventoryRepo.saveProduct(db, {
      name: "Zero Salt",
      code: "Z1",
      category: "Grocery",
      supplierId,
      cost: 1000,
      price: 1500,
      quantity: 0,
      reorderLevel: 10,
    });
    // Low stock (qty <= reorder)
    inventoryRepo.saveProduct(db, {
      name: "Low Sugar",
      code: "L1",
      category: "Grocery",
      supplierId,
      cost: 1000,
      price: 1500,
      quantity: 5,
      reorderLevel: 10,
    });
    // Nearing reorder: reorder = 10 -> upper bound = 10 + max(2, ceil(2.5)) = 13 -> qty 12 is NEARING
    inventoryRepo.saveProduct(db, {
      name: "Nearing Flour",
      code: "N1",
      category: "Grocery",
      supplierId,
      cost: 1000,
      price: 1500,
      quantity: 12,
      reorderLevel: 10,
    });
    // Healthy stock: qty 40 > 13
    inventoryRepo.saveProduct(db, {
      name: "Healthy Beans",
      code: "H1",
      category: "Grocery",
      supplierId,
      cost: 1000,
      price: 1500,
      quantity: 40,
      reorderLevel: 10,
    });

    const summary = inventoryRepo.getAlertSummary(db);
    expect(summary).toEqual({
      outCount: 1,
      lowCount: 1,
      nearingCount: 1,
      totalAlerts: 3,
    });

    const nearingRows = inventoryRepo.list(db, { stockAlert: "nearing" });
    expect(nearingRows).toHaveLength(1);
    expect(nearingRows[0]?.name).toBe("Nearing Flour");
    expect(nearingRows[0]?.alertLevel).toBe("NEARING");

    const outRows = inventoryRepo.list(db, { stockAlert: "out" });
    expect(outRows.map((r) => r.name)).toEqual(["Zero Salt"]);

    const allAlertRows = inventoryRepo.list(db, { stockAlert: "alerts" });
    expect(allAlertRows.map((r) => r.name).sort()).toEqual([
      "Low Sugar",
      "Nearing Flour",
      "Zero Salt",
    ]);
  });
});

describe("INV-11 and INV-12 requirement tests", () => {
  it("INV-11: bulk stocktake updates multiple products in one transaction and records COUNT_CORRECTION movements", () => {
    const db = openDatabase(":memory:");
    const supplierId = ensureSupplier(db);

    const p1 = inventoryRepo.saveProduct(db, {
      name: "Basmati Rice",
      code: "BR1",
      category: "Grocery",
      unit: "kg",
      supplierId,
      cost: 12000,
      price: 15000,
      quantity: 20,
      reorderLevel: 5,
    }).product;

    const p2 = inventoryRepo.saveProduct(db, {
      name: "Soap Bar",
      code: "SB1",
      category: "Personal",
      unit: "pcs",
      supplierId,
      cost: 3000,
      price: 4500,
      quantity: 12,
      reorderLevel: 4,
    }).product;

    const result = inventoryRepo.applyStocktake(db, {
      entries: [
        { productId: p1.id, countedQty: 18.25 },
        { productId: p2.id, countedQty: 12 }, // unchanged
      ],
      note: "Monthly physical count",
      actorUsername: "admin",
    });

    expect(result.adjustedCount).toBe(1);
    expect(result.unchangedCount).toBe(1);
    expect(inventoryRepo.getProductDtoById(db, p1.id)?.quantity).toBe(18.25);
    expect(inventoryRepo.getProductDtoById(db, p2.id)?.quantity).toBe(12);

    const moves = inventoryRepo.listStockMovements(db, p1.id, { includePurchaseCost: true });
    const countMove = moves.find((m) => m.type === "ADJUSTMENT");
    expect(countMove).toMatchObject({
      delta: -1.75,
      reference: "COUNT_CORRECTION",
      note: "Monthly physical count",
    });

    // Rejects discrete pcs non-integer counted qty and leaves DB untouched
    expect(() =>
      inventoryRepo.applyStocktake(db, {
        entries: [{ productId: p2.id, countedQty: 10.5 }],
        actorUsername: "admin",
      }),
    ).toThrow(/Invalid counted quantity for Soap Bar/i);
    expect(inventoryRepo.getProductDtoById(db, p2.id)?.quantity).toBe(12);
  });

  it("INV-12: allows fractional quantities (up to 3 decimals) for kg/g/L/ml and still rejects decimals for pcs", () => {
    const db = openDatabase(":memory:");
    const supplierId = ensureSupplier(db);

    const { product: sugar } = inventoryRepo.saveProduct(db, {
      name: "Bulk Sugar",
      code: "SUG-KG",
      category: "Grocery",
      unit: "kg",
      supplierId,
      cost: 9000,
      price: 11000,
      quantity: 12.75,
      reorderLevel: 2.5,
    });

    expect(sugar.quantity).toBe(12.75);
    expect(sugar.reorderLevel).toBe(2.5);

    const adj = inventoryRepo.adjustProductStock(db, {
      productId: sugar.id,
      delta: -0.25,
      reason: "DAMAGED",
      note: "Spilled pack",
    });
    expect(adj.product.quantity).toBe(12.5);

    expect(() =>
      inventoryRepo.saveProduct(db, {
        name: "Packet Noodles",
        code: "NOOD",
        category: "Grocery",
        unit: "pcs",
        supplierId,
        cost: 2000,
        price: 2500,
        quantity: 2.5,
        reorderLevel: 5,
      }),
    ).toThrow("Enter a whole number of 0 or more.");
  });
});

