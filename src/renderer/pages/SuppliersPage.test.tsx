import { describe, expect, it, vi, beforeEach } from "vitest";
import React from "react";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { ToastProvider } from "../components/Toast";
import { SuppliersPage } from "./SuppliersPage";
import * as api from "../api";
import type { ChannelName, IpcChannels } from "@shared/ipc";
import type { SupplierDetailDto, SupplierSummaryDto } from "@shared/ipc/suppliers";

describe("SuppliersPage component tests", () => {
  const dummySuppliers: SupplierSummaryDto[] = [
    {
      id: 1,
      name: "Koshi Wholesale",
      supplies: "Grocery staples",
      lastInvoiceDate: "2026-10-20",
      due: 4500000,
    },
    {
      id: 2,
      name: "Everest Oil Depot",
      supplies: "Cooking oil",
      lastInvoiceDate: "2026-10-12",
      due: 0,
    },
  ];

  const dummyDetail: SupplierDetailDto = {
    id: 1,
    name: "Koshi Wholesale",
    contactName: "Hari Prasad",
    phone: "9800000001",
    address: "Biratnagar",
    supplies: "Grocery staples",
    due: 4500000,
    invoices: [
      {
        id: 101,
        supplierId: 1,
        supplierName: "Koshi Wholesale",
        invoiceNo: "KW-101",
        invoiceDate: "2026-10-20",
        total: 3000000,
        paidAmount: 0,
        status: "DUE",
        items: [
          {
            productId: 1,
            productName: "Basmati Rice 5kg",
            quantity: 20,
            unitCost: 150000,
          },
        ],
      },
      {
        id: 100,
        supplierId: 1,
        supplierName: "Koshi Wholesale",
        invoiceNo: "KW-100",
        invoiceDate: "2026-10-02",
        total: 2000000,
        paidAmount: 2000000,
        status: "PAID",
        items: [
          {
            productId: 2,
            productName: "Lentils 1kg",
            quantity: 50,
            unitCost: 40000,
          },
        ],
      },
    ],
  };

  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.open = true;
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.open = false;
    });

    vi.spyOn(api, "call").mockImplementation(<C extends ChannelName>(channel: C, payload?: unknown): Promise<IpcChannels[C]["out"]> => {
      if (channel === "suppliers:list") {
        return Promise.resolve({
          suppliers: dummySuppliers,
          totalDue: 4500000,
        } as unknown as IpcChannels[C]["out"]);
      }
      if (channel === "suppliers:get") {
        return Promise.resolve(dummyDetail as unknown as IpcChannels[C]["out"]);
      }
      if (channel === "suppliers:productOptions") {
        return Promise.resolve([
          { id: 1, name: "Basmati Rice 5kg", code: "RICE5", cost: 98000 },
        ] as unknown as IpcChannels[C]["out"]);
      }
      if (channel === "payments:record") {
        const input = payload as { supplierId: number; amount: number };
        return Promise.resolve({
          ...dummyDetail,
          due: dummyDetail.due - input.amount,
        } as unknown as IpcChannels[C]["out"]);
      }
      if (channel === "invoices:create") {
        return Promise.resolve(dummyDetail.invoices[0] as unknown as IpcChannels[C]["out"]);
      }
      return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
    });
  });

  it("SUP-5: row selection loads detail", async () => {
    render(
      <MemoryRouter initialEntries={["/suppliers"]}>
        <ToastProvider>
          <Routes>
            <Route path="/suppliers" element={<SuppliersPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getAllByText("Koshi Wholesale").length).toBeGreaterThan(0);
      expect(screen.getByText("Everest Oil Depot")).toBeInTheDocument();
    });

    expect(screen.getByText("Invoice history")).toBeInTheDocument();
    expect(screen.getByText("Hari Prasad")).toBeInTheDocument();
  });

  it("SUP-5: expand shows items and stamps PAID and DUE are correct", async () => {
    render(
      <MemoryRouter initialEntries={["/suppliers"]}>
        <ToastProvider>
          <Routes>
            <Route path="/suppliers" element={<SuppliersPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("KW-101")).toBeInTheDocument();
      expect(screen.getByText("KW-100")).toBeInTheDocument();
    });

    expect(screen.getByText("DUE")).toBeInTheDocument();
    expect(screen.getByText("PAID")).toBeInTheDocument();

    const expandBtn = screen.getByRole("button", { name: "Toggle details for KW-101" });
    fireEvent.click(expandBtn);

    await waitFor(() => {
      expect(screen.getByText("Basmati Rice 5kg")).toBeInTheDocument();
    });
  });

  it("SUP-4: Record payment shows Pay full balance and records payment", async () => {
    render(
      <MemoryRouter initialEntries={["/suppliers"]}>
        <ToastProvider>
          <Routes>
            <Route path="/suppliers" element={<SuppliersPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getAllByText("Koshi Wholesale").length).toBeGreaterThan(0);
    });

    const recordPayBtn = screen.getByRole("button", { name: "Record payment" });
    fireEvent.click(recordPayBtn);

    await waitFor(() => {
      expect(screen.getByText("Pay full balance")).toBeInTheDocument();
    });

    const payFullBtn = screen.getByText("Pay full balance");
    fireEvent.click(payFullBtn);

    const amountInput = screen.getByDisplayValue("45000.00");
    expect(amountInput).toBeInTheDocument();
  });

  it("SUP-4: closes Record payment overlay on Escape", async () => {
    render(
      <MemoryRouter initialEntries={["/suppliers"]}>
        <ToastProvider>
          <Routes>
            <Route path="/suppliers" element={<SuppliersPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getAllByText("Koshi Wholesale").length).toBeGreaterThan(0);
    });

    const recordPayBtn = screen.getByRole("button", { name: "Record payment" });
    fireEvent.click(recordPayBtn);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Record payment" })).toBeInTheDocument();
    });

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("heading", { name: "Record payment" })).not.toBeInTheDocument();
    });
  });

  it("SUP-3: invoice form computes total live", async () => {
    render(
      <MemoryRouter initialEntries={["/suppliers"]}>
        <ToastProvider>
          <Routes>
            <Route path="/suppliers" element={<SuppliersPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getAllByText("Koshi Wholesale").length).toBeGreaterThan(0);
    });

    const newInvoiceBtn = screen.getByRole("button", { name: "New invoice" });
    fireEvent.click(newInvoiceBtn);

    await waitFor(() => {
      expect(screen.getByText("New invoice")).toBeInTheDocument();
      expect(screen.getByText("Total (computed)")).toBeInTheDocument();
    });
  });

  it("SUP-3: closes New invoice form on Escape", async () => {
    render(
      <MemoryRouter initialEntries={["/suppliers"]}>
        <ToastProvider>
          <Routes>
            <Route path="/suppliers" element={<SuppliersPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getAllByText("Koshi Wholesale").length).toBeGreaterThan(0);
    });

    const newInvoiceBtn = screen.getByRole("button", { name: "New invoice" });
    fireEvent.click(newInvoiceBtn);

    await waitFor(() => {
      expect(screen.getByText("New invoice")).toBeInTheDocument();
    });

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("heading", { name: "New invoice" })).not.toBeInTheDocument();
      expect(screen.getByText("Invoice history")).toBeInTheDocument();
    });
  });

  it("DASH-7: opens pre-filled New invoice form when navigated with restockProduct and qty params", async () => {
    render(
      <MemoryRouter initialEntries={["/suppliers?supplier=1&restockProduct=1&qty=6"]}>
        <ToastProvider>
          <Routes>
            <Route path="/suppliers" element={<SuppliersPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "New invoice" })).toBeInTheDocument();
    });

    expect(screen.getByDisplayValue("6")).toBeInTheDocument();
    expect(screen.getByDisplayValue("980.00")).toBeInTheDocument();
  });

  it("SUP-6: allows quick-creating a product with 0 initial stock inside New invoice when Inventory is empty and prints purchase invoice", async () => {
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});
    const createdProducts: { id: number; name: string; code: string | null; cost: number; unit: string }[] = [];
    const invoicePayloads: unknown[] = [];

    const callSpy = vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C, payload?: unknown): Promise<IpcChannels[C]["out"]> => {
        if (channel === "suppliers:list") {
          return Promise.resolve({
            suppliers: dummySuppliers,
            totalDue: 4500000,
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "suppliers:get") {
          return Promise.resolve(dummyDetail as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "suppliers:productOptions") {
          return Promise.resolve(createdProducts as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "inventory:categories") {
          return Promise.resolve(["Beverages"] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "inventory:save") {
          const input = payload as { name: string; code: string | null; cost: number; unit?: string };
          const prod = {
            id: 55,
            name: input.name,
            code: input.code,
            category: "Beverages",
            supplierId: 1,
            supplierName: "Koshi Wholesale",
            cost: input.cost,
            price: 30000,
            quantity: 0,
            reorderLevel: 5,
            unit: input.unit ?? "pcs",
            status: "OUT" as const,
          };
          createdProducts.push({
            id: prod.id,
            name: prod.name,
            code: prod.code,
            cost: prod.cost,
            unit: prod.unit,
          });
          return Promise.resolve({ product: prod, warnings: [] } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "invoices:create") {
          invoicePayloads.push(payload);
          return Promise.resolve(dummyDetail.invoices[0] as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    render(
      <MemoryRouter initialEntries={["/suppliers"]}>
        <ToastProvider>
          <Routes>
            <Route path="/suppliers" element={<SuppliersPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>,
    );

    // Test printing an invoice from expanded history
    await waitFor(() => {
      expect(screen.getByText("KW-101")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: "Toggle details for KW-101" }));
    fireEvent.click(await screen.findByRole("button", { name: "Print invoice" }));
    const printDialog = await screen.findByRole("dialog", { name: /Purchase Invoice Preview/i });
    expect(printDialog).toHaveTextContent("PURCHASE INVOICE");
    fireEvent.click(screen.getByRole("button", { name: "Print / Save PDF" }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains("printing-supplier-invoice")).toBe(true);
    printSpy.mockRestore();
    document.body.classList.remove("printing-supplier-invoice");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    // Open New invoice when inventory has 0 products
    fireEvent.click(screen.getByRole("button", { name: "New invoice" }));
    expect(
      await screen.findByText(/No products in Inventory yet\. Create a product below/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "+ Create new product" }));
    const quickModal = await screen.findByRole("dialog", { name: /Create product for invoice/i });
    const inputs = quickModal.querySelectorAll("input");
    fireEvent.change(inputs[0]!, { target: { value: "Green Tea 100g" } });
    fireEvent.change(inputs[5]!, { target: { value: "250" } });
    fireEvent.change(inputs[6]!, { target: { value: "300" } });
    fireEvent.click(screen.getByRole("button", { name: /Create & add to invoice/i }));

    await waitFor(() => {
      expect(callSpy).toHaveBeenCalledWith(
        "inventory:save",
        expect.objectContaining({
          name: "Green Tea 100g",
          supplierId: 1,
          quantity: 0,
        }),
      );
      expect(screen.getByPlaceholderText("Batch no. (optional)")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText("e.g. INV-1002"), {
      target: { value: "KW-NEW-9" },
    });
    fireEvent.change(screen.getByPlaceholderText("Batch no. (optional)"), {
      target: { value: "B-GT-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save invoice" }));

    await waitFor(() => {
      expect(invoicePayloads.length).toBe(1);
    });
    expect(invoicePayloads[0]).toMatchObject({
      invoiceNo: "KW-NEW-9",
      items: [
        expect.objectContaining({
          productId: 55,
          batchNo: "B-GT-1",
        }),
      ],
    });
  });

  it("SUP-7: displays Supplied items section in detail panel and assigns multiple products via Assign items modal", async () => {
    let assignedDetail: SupplierDetailDto = {
      ...dummyDetail,
      suppliedProducts: [
        {
          id: 1,
          name: "Basmati Rice 5kg",
          code: "RICE5",
          category: "Grocery",
          cost: 98000,
          price: 115000,
          quantity: 24,
          reorderLevel: 10,
          unit: "pcs",
          isPrimary: true,
        },
      ],
    };

    const callSpy = vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C, payload?: unknown): Promise<IpcChannels[C]["out"]> => {
        if (channel === "suppliers:list") {
          return Promise.resolve({
            suppliers: dummySuppliers.map((s) =>
              s.id === 1
                ? { ...s, suppliedCount: assignedDetail.suppliedProducts?.length ?? 0 }
                : { ...s, suppliedCount: 0 },
            ),
            totalDue: 4500000,
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "suppliers:get") {
          return Promise.resolve(assignedDetail as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "suppliers:productOptions") {
          return Promise.resolve([
            { id: 1, name: "Basmati Rice 5kg", code: "RICE5", cost: 98000, unit: "pcs" },
            { id: 2, name: "Lentils 1kg", code: "LENTIL1", cost: 14000, unit: "pcs" },
          ] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "suppliers:setProducts") {
          const input = payload as { supplierId: number; productIds: number[] };
          assignedDetail = {
            ...assignedDetail,
            suppliedProducts: [
              {
                id: 1,
                name: "Basmati Rice 5kg",
                code: "RICE5",
                category: "Grocery",
                cost: 98000,
                price: 115000,
                quantity: 24,
                reorderLevel: 10,
                unit: "pcs",
                isPrimary: true,
              },
              {
                id: 2,
                name: "Lentils 1kg",
                code: "LENTIL1",
                category: "Grocery",
                cost: 14000,
                price: 17000,
                quantity: 12,
                reorderLevel: 5,
                unit: "pcs",
                isPrimary: false,
              },
            ].filter((p) => input.productIds.includes(p.id)),
          };
          return Promise.resolve(assignedDetail as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    render(
      <MemoryRouter initialEntries={["/suppliers"]}>
        <ToastProvider>
          <Routes>
            <Route path="/suppliers" element={<SuppliersPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Supplied items (1)")).toBeInTheDocument();
      expect(screen.getByText("1 item")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Assign items" }));
    const assignDialog = await screen.findByRole("dialog", {
      name: /Assign supplied items — Koshi Wholesale/i,
    });
    const lentilsCheckbox = assignDialog.querySelectorAll('input[type="checkbox"]')[1] as HTMLInputElement;
    fireEvent.click(lentilsCheckbox);
    fireEvent.click(screen.getByRole("button", { name: "Save assigned items" }));

    await waitFor(() => {
      expect(callSpy).toHaveBeenCalledWith("suppliers:setProducts", {
        supplierId: 1,
        productIds: [1, 2],
      });
      expect(screen.getByText("Supplied items (2)")).toBeInTheDocument();
      expect(screen.getByText("2 items")).toBeInTheDocument();
    });
  });

  it("PO-2: opens Grouped Low-Stock Reorder modal and creates a PO for a supplier", async () => {
    const poListState: unknown[] = [];
    const callSpy = vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C, payload?: unknown): Promise<IpcChannels[C]["out"]> => {
        if (channel === "suppliers:list") {
          return Promise.resolve({
            suppliers: dummySuppliers,
            totalDue: 4500000,
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "suppliers:get") {
          return Promise.resolve(dummyDetail as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "suppliers:productOptions") {
          return Promise.resolve([
            { id: 1, name: "Basmati Rice 5kg", code: "RICE5", cost: 98000, unit: "pcs" },
          ] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "po:list") {
          return Promise.resolve(poListState as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "po:suggestLowStock") {
          return Promise.resolve([
            {
              supplierId: 1,
              supplierName: "Koshi Wholesale",
              supplierPhone: "9800000001",
              estimatedTotal: 1568000,
              items: [
                {
                  productId: 1,
                  productName: "Basmati Rice 5kg",
                  productCode: "RICE5",
                  unit: "bag",
                  onHand: 4,
                  reorderLevel: 10,
                  suggestedQty: 16,
                  unitCost: 98000,
                },
              ],
            },
          ] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "po:create") {
          const input = payload as { supplierId: number; orderDate: string; status?: string };
          const created = {
            id: 1,
            poNo: "PO-0001",
            supplierId: input.supplierId,
            supplierName: "Koshi Wholesale",
            orderDate: input.orderDate,
            expectedDate: null,
            status: input.status ?? "ORDERED",
            notes: null,
            receivedInvoiceId: null,
            receivedInvoiceNo: null,
            createdAt: "2026-12-11 09:00",
            total: 1568000,
            items: [
              {
                productId: 1,
                productName: "Basmati Rice 5kg",
                productCode: "RICE5",
                unit: "bag",
                quantity: 16,
                unitCost: 98000,
              },
            ],
          };
          poListState.unshift(created);
          return Promise.resolve(created as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    render(
      <MemoryRouter initialEntries={["/suppliers"]}>
        <ToastProvider>
          <Routes>
            <Route path="/suppliers" element={<SuppliersPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getAllByText("Koshi Wholesale").length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole("button", { name: "Reorder low stock" }));
    const dialog = await screen.findByRole("dialog", { name: /Grouped Low-Stock Reorder/i });
    expect(dialog).toHaveTextContent("Basmati Rice 5kg");

    const qtyInput = screen.getByLabelText("Basmati Rice 5kg order quantity");
    fireEvent.change(qtyInput, { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Ordered PO" }));

    await waitFor(() => {
      expect(callSpy).toHaveBeenCalledWith(
        "po:create",
        expect.objectContaining({
          supplierId: 1,
          status: "ORDERED",
          items: [expect.objectContaining({ productId: 1, quantity: 20 })],
        }),
      );
      expect(screen.getByText("PO-0001")).toBeInTheDocument();
    });
  });

  it("SUP-5: displays FIFO payment allocations and opens printable Supplier Ledger & Account Statement modal", async () => {
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});
    const ledgerDetail: SupplierDetailDto = {
      ...dummyDetail,
      due: 1500000,
      invoices: [
        {
          ...dummyDetail.invoices[0]!,
          paidAmount: 1500000, // PARTIAL (30,000 billed, 15,000 paid via PAY-11)
          status: "DUE",
        },
        dummyDetail.invoices[1]!, // KW-100: 20,000 billed, 20,000 paid
      ],
      payments: [
        {
          id: 11,
          supplierId: 1,
          amount: 1500000,
          paidAt: "2026-10-22 14:15",
          allocations: [{ invoiceId: 101, invoiceNo: "KW-101", amount: 1500000 }],
        },
      ],
    };

    vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C): Promise<IpcChannels[C]["out"]> => {
        if (channel === "suppliers:list") {
          return Promise.resolve({
            suppliers: [{ ...dummySuppliers[0]!, due: 1500000 }],
            totalDue: 1500000,
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "suppliers:get") {
          return Promise.resolve(ledgerDetail as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "suppliers:productOptions") {
          return Promise.resolve([] as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    render(
      <MemoryRouter initialEntries={["/suppliers"]}>
        <ToastProvider>
          <Routes>
            <Route path="/suppliers" element={<SuppliersPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Payments & FIFO allocations (1)")).toBeInTheDocument();
    });

    expect(screen.getByText("PARTIAL")).toBeInTheDocument();
    expect(screen.getByText("PAY-11")).toBeInTheDocument();
    expect(screen.getByText("KW-101 (15,000.00)")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Ledger & Statement" })[0]!);
    const stmtDialog = await screen.findByRole("dialog", {
      name: /Supplier Ledger & FIFO Account Statement/i,
    });
    expect(stmtDialog).toHaveTextContent("Invoice FIFO Settlement Summary");
    expect(stmtDialog).toHaveTextContent("PAY-11");
    expect(stmtDialog).toHaveTextContent("Opening Balance");
    expect(stmtDialog).toHaveTextContent("Closing Balance:");

    fireEvent.click(screen.getByRole("button", { name: "Print / Save PDF" }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains("printing-statement")).toBe(true);
    printSpy.mockRestore();
    document.body.classList.remove("printing-statement");

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /Supplier Ledger & FIFO Account Statement/i }),
      ).not.toBeInTheDocument();
    });
  });
});




