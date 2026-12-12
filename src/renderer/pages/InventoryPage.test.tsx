import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { ToastProvider } from "../components/Toast";
import { InventoryPage } from "./InventoryPage";
import * as api from "../api";
import type { ProductDto } from "@shared/ipc/inventory";
import type { ChannelName, IpcChannels } from "@shared/ipc";

describe("InventoryPage component tests", () => {
  const dummyProducts: ProductDto[] = [
    {
      id: 1,
      name: "Basmati rice 5kg",
      code: "RICE5",
      category: "Grocery",
      supplierId: 1,
      supplierName: "Koshi Wholesale",
      cost: 98000,
      price: 115000,
      quantity: 24,
      reorderLevel: 10,
      status: "IN_STOCK",
    },
    {
      id: 2,
      name: "Salt 1kg",
      code: "SALT1",
      category: "Grocery",
      supplierId: null,
      supplierName: null,
      cost: 2200,
      price: 2800,
      quantity: 0,
      reorderLevel: 15,
      status: "OUT",
    },
  ];

  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.open = true;
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.open = false;
    });

    vi.spyOn(api, "call").mockImplementation(<C extends ChannelName>(channel: C): Promise<IpcChannels[C]["out"]> => {
      if (channel === "inventory:list") return Promise.resolve(dummyProducts as unknown as IpcChannels[C]["out"]);
      if (channel === "inventory:categories") return Promise.resolve(["Grocery"] as unknown as IpcChannels[C]["out"]);
      if (channel === "suppliers:listActive") return Promise.resolve([{ id: 1, name: "Koshi Wholesale" }] as unknown as IpcChannels[C]["out"]);
      if (channel === "auth:status")
        return Promise.resolve({
          hasUser: true,
          signedIn: true,
          username: "admin",
          shopName: "Demo Mart",
        } as unknown as IpcChannels[C]["out"]);
      return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
    });
  });

  it("INV-5: renders product list and shows appropriate stamps", async () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <InventoryPage />
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Basmati rice 5kg")).toBeInTheDocument();
      expect(screen.getByText("Salt 1kg")).toBeInTheDocument();
    });

    expect(screen.getByText("IN STOCK")).toBeInTheDocument();
    expect(screen.getByText("OUT")).toBeInTheDocument();
  });

  it("INV-5: selecting a row populates the edit form", async () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <InventoryPage />
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Basmati rice 5kg")).toBeInTheDocument();
    });

    const editBtns = screen.getAllByRole("button", { name: "Edit" });
    const firstEditBtn = editBtns[0];
    expect(firstEditBtn).toBeDefined();
    fireEvent.click(firstEditBtn!);

    expect(screen.getByDisplayValue("Basmati rice 5kg")).toBeInTheDocument();
    expect(screen.getByDisplayValue("RICE5")).toBeInTheDocument();
    expect(screen.getByDisplayValue("980.00")).toBeInTheDocument();
    expect(screen.getByDisplayValue("1150.00")).toBeInTheDocument();
  });

  it("INV-5: row selection fills the form, dirty-switch asks for confirmation, and ?product= preselects", async () => {
    render(
      <MemoryRouter initialEntries={["/inventory?product=2"]}>
        <ToastProvider>
          <Routes>
            <Route path="/inventory" element={<InventoryPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue("Salt 1kg")).toBeInTheDocument();
    });

    const nameInput = screen.getByDisplayValue("Salt 1kg");
    fireEvent.change(nameInput, { target: { value: "Dirty Salt" } });

    // Select row 1
    const editBtns = screen.getAllByRole("button", { name: "Edit" });
    const firstEditBtn = editBtns[0];
    expect(firstEditBtn).toBeDefined();
    fireEvent.click(firstEditBtn!);

    // Confirmation dialog should appear
    expect(screen.getByText("Discard unsaved changes?")).toBeInTheDocument();
    expect(
      screen.getByText("You have unsaved changes in this form. If you continue, your changes will be lost.")
    ).toBeInTheDocument();

    const discardBtn = screen.getByRole("button", { name: "Discard changes" });
    fireEvent.click(discardBtn);

    // Form switches to row 1
    await waitFor(() => {
      expect(screen.getByDisplayValue("Basmati rice 5kg")).toBeInTheDocument();
    });
  });

  it("INV-5: Delete asks for confirmation with ConfirmDialog", async () => {
    render(
      <MemoryRouter initialEntries={["/inventory?product=1"]}>
        <ToastProvider>
          <Routes>
            <Route path="/inventory" element={<InventoryPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue("Basmati rice 5kg")).toBeInTheDocument();
    });

    const deleteBtn = screen.getByRole("button", { name: "Delete" });
    fireEvent.click(deleteBtn);

    expect(screen.getByText("Delete product")).toBeInTheDocument();
    expect(screen.getByText("Are you sure you want to delete Basmati rice 5kg?")).toBeInTheDocument();
  });

  it("INV-6: filters by Expiring / expired chip and renders expiry badge", async () => {
    const expiringProduct: ProductDto = {
      id: 9,
      name: "Yogurt 200g",
      code: "YOG9",
      category: "Dairy",
      supplierId: 1,
      supplierName: "Koshi Wholesale",
      cost: 4000,
      price: 6000,
      quantity: 8,
      reorderLevel: 3,
      batchNo: "B-42",
      expiryDate: "2020-01-01",
      status: "IN_STOCK",
    };

    const callSpy = vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C, payload?: unknown): Promise<IpcChannels[C]["out"]> => {
        if (channel === "inventory:list") {
          const f = (payload ?? {}) as { expiringOnly?: boolean };
          return Promise.resolve(
            (f.expiringOnly ? [expiringProduct] : [...dummyProducts, expiringProduct]) as unknown as IpcChannels[C]["out"],
          );
        }
        if (channel === "inventory:categories") return Promise.resolve(["Grocery", "Dairy"] as unknown as IpcChannels[C]["out"]);
        if (channel === "suppliers:listActive") return Promise.resolve([{ id: 1, name: "Koshi Wholesale" }] as unknown as IpcChannels[C]["out"]);
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    render(
      <MemoryRouter>
        <ToastProvider>
          <InventoryPage />
        </ToastProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/EXPIRED/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Expiring / expired" }));

    await waitFor(() => {
      expect(callSpy).toHaveBeenCalledWith("inventory:list", expect.objectContaining({ expiringOnly: true }));
    });
  });

  it("INV-7: opens printable A4 barcode and price labels sheet modal and prints SVG barcodes", async () => {
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});

    render(
      <MemoryRouter>
        <ToastProvider>
          <InventoryPage />
        </ToastProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Basmati rice 5kg")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Print labels" }));

    const dialog = await screen.findByRole("dialog", { name: /Barcode & Price Labels/i });
    expect(dialog.querySelectorAll("svg").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Print labels sheet" }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains("printing-labels")).toBe(true);

    printSpy.mockRestore();
    document.body.classList.remove("printing-labels");
  });

  it("INV-8: shows KPI summary, live margin preview, Auto SKU, inline + New supplier creation, and Stock movement ledger", async () => {
    const callSpy = vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C, payload?: unknown): Promise<IpcChannels[C]["out"]> => {
        if (channel === "inventory:list") {
          return Promise.resolve(dummyProducts as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "inventory:categories") {
          return Promise.resolve(["Grocery"] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "suppliers:listActive") {
          return Promise.resolve([{ id: 1, name: "Koshi Wholesale" }] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "suppliers:save") {
          const input = payload as { name: string };
          return Promise.resolve({
            id: 2,
            name: input.name,
            contactName: null,
            phone: null,
            address: null,
            supplies: null,
            due: 0,
            invoices: [],
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "inventory:movements") {
          return Promise.resolve([
            {
              id: "purchase-1",
              type: "PURCHASE",
              delta: 10,
              unitCostOrPrice: 98000,
              reference: "INV-900",
              note: "Koshi Wholesale",
              occurredAt: "2026-11-01 00:00",
            },
          ] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "auth:status") {
          return Promise.resolve({
            hasUser: true,
            signedIn: true,
            username: "admin",
            role: "owner",
            shopName: "Demo Mart",
          } as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    render(
      <MemoryRouter>
        <ToastProvider>
          <InventoryPage />
        </ToastProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("SKUs")).toBeInTheDocument();
      expect(screen.getByText("Retail value")).toBeInTheDocument();
    });

    // Open Edit for Basmati rice 5kg -> loads movement ledger & margin preview
    const editBtns = screen.getAllByRole("button", { name: "Edit" });
    fireEvent.click(editBtns[0]!);

    await waitFor(() => {
      expect(screen.getByText(/Profit\/unit: Rs\. 170\.00/i)).toBeInTheDocument();
      expect(screen.getByText("Stock movement ledger")).toBeInTheDocument();
      expect(screen.getByText("INV-900")).toBeInTheDocument();
    });

    // Generate Auto SKU while keeping dirty form edits
    const codeInput = screen.getByDisplayValue("RICE5") as HTMLInputElement;
    fireEvent.click(screen.getByRole("button", { name: "Auto generate code" }));
    expect(codeInput.value).not.toBe("RICE5");

    // Quick-create supplier inline without losing edits
    fireEvent.click(screen.getByRole("button", { name: "Add new supplier" }));
    const suppDialog = await screen.findByRole("dialog", { name: /Quick add supplier/i });
    const suppNameInput = suppDialog.querySelector("input") as HTMLInputElement;
    fireEvent.change(suppNameInput, { target: { value: "Mechi Traders" } });
    fireEvent.click(screen.getByRole("button", { name: "Create supplier" }));

    await waitFor(() => {
      expect(callSpy).toHaveBeenCalledWith(
        "suppliers:save",
        expect.objectContaining({ name: "Mechi Traders" }),
      );
      expect(screen.queryByRole("dialog", { name: /Quick add supplier/i })).not.toBeInTheDocument();
    });
  });

  it("INV-9: shows alert notification banner, NEAR REORDER row stamp, filter chips, and blocks adding item without a supplier", async () => {
    const nearingProduct: ProductDto = {
      id: 12,
      name: "Oats 1kg",
      code: "OAT1",
      category: "Grocery",
      supplierId: 1,
      supplierName: "Koshi Wholesale",
      cost: 12000,
      price: 15000,
      quantity: 12,
      reorderLevel: 10,
      status: "IN_STOCK",
      alertLevel: "NEARING",
    };

    const callSpy = vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C, payload?: unknown): Promise<IpcChannels[C]["out"]> => {
        if (channel === "inventory:list") {
          const f = (payload ?? {}) as { stockAlert?: string };
          if (f.stockAlert === "nearing") {
            return Promise.resolve([nearingProduct] as unknown as IpcChannels[C]["out"]);
          }
          return Promise.resolve([...dummyProducts, nearingProduct] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "inventory:alertSummary") {
          return Promise.resolve({
            outCount: 1,
            lowCount: 0,
            nearingCount: 1,
            totalAlerts: 2,
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "inventory:categories") {
          return Promise.resolve(["Grocery"] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "suppliers:listActive") {
          return Promise.resolve([{ id: 1, name: "Koshi Wholesale" }] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "auth:status") {
          return Promise.resolve({
            hasUser: true,
            signedIn: true,
            username: "admin",
            role: "owner",
            shopName: "Demo Mart",
          } as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    render(
      <MemoryRouter>
        <ToastProvider>
          <InventoryPage />
        </ToastProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText("Low stock alert notification")).toBeInTheDocument();
      expect(screen.getByText("NEAR REORDER")).toBeInTheDocument();
      expect(screen.getByText(/\+2 above reorder/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Nearing reorder/i }));
    await waitFor(() => {
      expect(callSpy).toHaveBeenCalledWith(
        "inventory:list",
        expect.objectContaining({ stockAlert: "nearing" }),
      );
    });

    // Click Add product, clear supplier selection, attempt save -> blocked client-side
    fireEvent.click(screen.getByRole("button", { name: "Add product" }));
    const supplierSelect = screen.getByLabelText("Primary supplier") as HTMLSelectElement;
    fireEvent.change(supplierSelect, { target: { value: "" } });
    fireEvent.change(screen.getByPlaceholderText(/basmati rice 5kg/i), {
      target: { value: "No Supplier Test" },
    });
    fireEvent.change(screen.getByPlaceholderText("Category"), {
      target: { value: "Grocery" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(
        screen.getByText("Supplier is required. Add or select a supplier first."),
      ).toBeInTheDocument();
    });
    expect(callSpy).not.toHaveBeenCalledWith("inventory:save", expect.anything());
  });

  it("INV-11: opens Bulk Stocktake modal, computes variance on counted qty change, and submits changed rows", async () => {
    const callSpy = vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C, payload?: unknown): Promise<IpcChannels[C]["out"]> => {
        if (channel === "inventory:list") {
          return Promise.resolve(dummyProducts as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "inventory:categories") {
          return Promise.resolve(["Grocery"] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "suppliers:listActive") {
          return Promise.resolve([{ id: 1, name: "Koshi Wholesale" }] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "inventory:applyStocktake") {
          const inp = payload as { entries: { productId: number; countedQty: number }[] };
          return Promise.resolve({
            adjustedCount: inp.entries.length,
            unchangedCount: dummyProducts.length - inp.entries.length,
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "auth:status") {
          return Promise.resolve({
            hasUser: true,
            signedIn: true,
            username: "admin",
            role: "owner",
            shopName: "Demo Mart",
          } as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    render(
      <MemoryRouter>
        <ToastProvider>
          <InventoryPage />
        </ToastProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Basmati rice 5kg")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Stocktake" }));
    const dialog = await screen.findByRole("dialog", { name: /Bulk Physical Stocktake/i });

    const countInput = screen.getByLabelText("Counted Basmati rice 5kg") as HTMLInputElement;
    fireEvent.change(countInput, { target: { value: "21" } });

    expect(dialog).toHaveTextContent("-3");
    const applyBtn = screen.getByRole("button", { name: /Apply stocktake \(1 changed\)/i });
    fireEvent.click(applyBtn);

    await waitFor(() => {
      expect(callSpy).toHaveBeenCalledWith(
        "inventory:applyStocktake",
        expect.objectContaining({
          entries: [{ productId: 1, countedQty: 21 }],
        }),
      );
    });
  });
});
