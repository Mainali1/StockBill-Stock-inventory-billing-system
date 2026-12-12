import { describe, expect, it } from "vitest";
import { openDatabase } from "../db/connection";
import * as suppliersAdminRepo from "../db/repositories/suppliersAdmin";
import * as inventoryRepo from "../db/repositories/inventory";
import * as purchaseOrdersRepo from "../db/repositories/purchaseOrders";

describe("Purchase Orders (PO-1..PO-3)", () => {
  it("PO-1: creates multi-item purchase orders, tracks statuses, and guards received POs", () => {
    const db = openDatabase(":memory:");
    const sup = suppliersAdminRepo.saveSupplier(db, {
      name: "Koshi Wholesale",
      contactName: null,
      phone: "9800000001",
      address: null,
      supplies: "Grocery",
    });

    const p1 = inventoryRepo.saveProduct(db, {
      name: "Basmati Rice 5kg",
      code: "RICE5",
      category: "Grocery",
      supplierId: sup.id,
      cost: 95000,
      price: 115000,
      quantity: 4,
      reorderLevel: 10,
    }).product;

    const p2 = inventoryRepo.saveProduct(db, {
      name: "Lentils 1kg",
      code: "LENT1",
      category: "Grocery",
      supplierId: sup.id,
      cost: 14000,
      price: 17000,
      quantity: 2,
      reorderLevel: 8,
    }).product;

    const po = purchaseOrdersRepo.createPurchaseOrder(db, {
      supplierId: sup.id,
      orderDate: "2026-12-10",
      expectedDate: "2026-12-12",
      notes: "Urgent weekend stock",
      status: "DRAFT",
      items: [
        { productId: p1.id, quantity: 10, unitCost: 96000 },
        { productId: p2.id, quantity: 20, unitCost: 14500 },
      ],
    });

    expect(po.poNo).toBe("PO-0001");
    expect(po.status).toBe("DRAFT");
    expect(po.total).toBe(10 * 96000 + 20 * 14500);
    expect(po.items).toHaveLength(2);

    const ordered = purchaseOrdersRepo.updatePurchaseOrderStatus(db, {
      id: po.id,
      status: "ORDERED",
    });
    expect(ordered.status).toBe("ORDERED");

    expect(() =>
      purchaseOrdersRepo.createPurchaseOrder(db, {
        supplierId: sup.id,
        orderDate: "2026-12-10",
        items: [],
      }),
    ).toThrow("Add at least one item.");

    expect(() =>
      purchaseOrdersRepo.createPurchaseOrder(db, {
        supplierId: sup.id,
        orderDate: "2026-12-10",
        items: [
          { productId: p1.id, quantity: 1, unitCost: 1000 },
          { productId: p1.id, quantity: 2, unitCost: 1000 },
        ],
      }),
    ).toThrow("Each product can appear only once per purchase order.");
  });

  it("PO-2: groups low and out-of-stock products by supplier with suggested order quantities", () => {
    const db = openDatabase(":memory:");
    const s1 = suppliersAdminRepo.saveSupplier(db, {
      name: "Everest Oil Depot",
      contactName: null,
      phone: "9800000002",
      address: null,
      supplies: "Oil",
    });
    const s2 = suppliersAdminRepo.saveSupplier(db, {
      name: "Himal Traders",
      contactName: null,
      phone: "9800000003",
      address: null,
      supplies: "Tea",
    });

    inventoryRepo.saveProduct(db, {
      name: "Sunflower Oil 1L",
      code: "OIL1",
      category: "Grocery",
      supplierId: s1.id,
      cost: 27000,
      price: 32000,
      quantity: 3,
      reorderLevel: 10,
    });
    inventoryRepo.saveProduct(db, {
      name: "Mustard Oil 1L",
      code: "MOIL1",
      category: "Grocery",
      supplierId: s1.id,
      cost: 30000,
      price: 35000,
      quantity: 30,
      reorderLevel: 10,
    });
    inventoryRepo.saveProduct(db, {
      name: "Tea 250g",
      code: "TEA250",
      category: "Grocery",
      supplierId: s2.id,
      cost: 23500,
      price: 28000,
      quantity: 0,
      reorderLevel: 6,
    });

    const groups = purchaseOrdersRepo.suggestLowStockBySupplier(db);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.supplierName).toBe("Everest Oil Depot");
    expect(groups[0]?.items).toHaveLength(1);
    expect(groups[0]?.items[0]?.suggestedQty).toBe(17);
    expect(groups[1]?.supplierName).toBe("Himal Traders");
    expect(groups[1]?.items[0]?.suggestedQty).toBe(12);
  });

  it("PO-3: converts purchase order to supplier invoice transactionally and blocks re-receiving", () => {
    const db = openDatabase(":memory:");
    const sup = suppliersAdminRepo.saveSupplier(db, {
      name: "Sagarmatha Stationers",
      contactName: null,
      phone: null,
      address: null,
      supplies: "Paper",
    });
    const prod = inventoryRepo.saveProduct(db, {
      name: "Notebook A4",
      code: "NB04",
      category: "Stationery",
      supplierId: sup.id,
      cost: 7000,
      price: 9000,
      quantity: 5,
      reorderLevel: 10,
    }).product;

    const po = purchaseOrdersRepo.createPurchaseOrder(db, {
      supplierId: sup.id,
      orderDate: "2026-12-10",
      status: "ORDERED",
      items: [{ productId: prod.id, quantity: 25, unitCost: 7200 }],
    });

    const converted = purchaseOrdersRepo.convertPurchaseOrderToInvoice(db, {
      poId: po.id,
      invoiceNo: "SS-PO-1",
      invoiceDate: "2026-12-11",
      paidNow: 50000,
    });

    expect(converted.po.status).toBe("RECEIVED");
    expect(converted.po.receivedInvoiceId).toBe(converted.invoice.id);
    expect(converted.po.receivedInvoiceNo).toBe("SS-PO-1");
    expect(converted.invoice.total).toBe(25 * 7200);
    expect(converted.invoice.paidAmount).toBe(50000);

    const updatedProd = inventoryRepo.getProductDtoById(db, prod.id);
    expect(updatedProd?.quantity).toBe(30);
    expect(updatedProd?.cost).toBe(7200);

    expect(() =>
      purchaseOrdersRepo.convertPurchaseOrderToInvoice(db, {
        poId: po.id,
        invoiceNo: "SS-PO-2",
        invoiceDate: "2026-12-11",
        paidNow: 0,
      }),
    ).toThrow("Purchase order has already been received.");

    expect(() =>
      purchaseOrdersRepo.updatePurchaseOrderStatus(db, {
        id: po.id,
        status: "CANCELLED",
      }),
    ).toThrow("Received purchase orders cannot be modified.");
  });
});
