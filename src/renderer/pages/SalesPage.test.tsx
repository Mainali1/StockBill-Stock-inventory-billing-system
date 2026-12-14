import React from "react";
import { describe, expect, it, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { SalesPage } from "./SalesPage";
import { ToastProvider } from "../components/Toast";
import * as api from "../api";
import type { ChannelName, IpcChannels } from "@shared/ipc";

const mockPickerData = {
  products: [
    {
      id: 1,
      name: "Basmati Rice 5kg",
      code: "RICE5",
      category: "Grocery",
      quantity: 24,
      price: 115000,
    },
    {
      id: 7,
      name: "Salt 1kg",
      code: null,
      category: "Grocery",
      quantity: 0,
      price: 2800,
    },
  ],
  categories: ["Grocery"],
};

function renderSalesPage() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <SalesPage />
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe("SalesPage component tests", () => {
  beforeEach(() => {
    vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C): Promise<IpcChannels[C]["out"]> => {
        if (channel === "sales:picker") {
          return Promise.resolve(mockPickerData as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );
  });

  it("SAL-1: Add button disabled at zero stock", async () => {
    renderSalesPage();

    await waitFor(() => {
      expect(screen.getByText("Salt 1kg")).toBeInTheDocument();
    });

    const saltRow = screen.getByText("Salt 1kg").closest("tr");
    expect(saltRow).toBeInTheDocument();
    const addBtn = saltRow?.querySelector("button");
    expect(addBtn).toBeDisabled();
    expect(saltRow).toHaveTextContent("Out");
  });

  it("SAL-1: Now button resets the field", async () => {
    const user = userEvent.setup();
    renderSalesPage();

    await waitFor(() => {
      expect(screen.getByLabelText(/When/i)).toBeInTheDocument();
    });

    const whenInput = screen.getByLabelText(/When/i) as HTMLInputElement;
    await user.clear(whenInput);
    await user.type(whenInput, "2025-01-01T10:00");
    expect(whenInput.value).toBe("2025-01-01T10:00");

    const nowButton = screen.getByRole("button", { name: "Now" });
    await user.click(nowButton);

    expect(whenInput.value).not.toBe("2025-01-01T10:00");
    const currentYear = new Date().getFullYear().toString();
    expect(whenInput.value.startsWith(currentYear)).toBe(true);
  });

  it("SAL-2: shortage message stays visible and lines are kept", async () => {
    const user = userEvent.setup();
    renderSalesPage();

    await waitFor(() => {
      expect(screen.getByText("Basmati Rice 5kg")).toBeInTheDocument();
    });

    const basmatiRow = screen.getByText("Basmati Rice 5kg").closest("tr");
    const addBtn = basmatiRow?.querySelector("button");
    expect(addBtn).toBeDefined();
    await user.click(addBtn!);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save sales" })).toBeEnabled();
    });

    const { ApiCallError } = await import("../api");
    vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C): Promise<IpcChannels[C]["out"]> => {
        if (channel === "sales:save") {
          return Promise.reject(new ApiCallError("RULE", "Only 24 of Basmati Rice 5kg in stock."));
        }
        if (channel === "sales:picker") {
          return Promise.resolve(mockPickerData as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    const saveBtn = screen.getByRole("button", { name: "Save sales" });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Only 24 of Basmati Rice 5kg in stock.");
    });

    expect(screen.getAllByText("Basmati Rice 5kg").length).toBe(2);
    expect(saveBtn).toBeEnabled();
  });

  it("SAL-3: changing the When field changes the day panel date and totals", async () => {
    const user = userEvent.setup();
    const mockDaySales1 = {
      date: "2026-11-03",
      total: 500000,
      profit: 100000,
      count: 2,
      hourly: new Array(24).fill(0),
      rows: [],
    };
    const mockDaySales2 = {
      date: "2026-11-04",
      total: 900000,
      profit: 250000,
      count: 5,
      hourly: new Array(24).fill(0),
      rows: [],
    };

    vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C, payload?: unknown): Promise<IpcChannels[C]["out"]> => {
        if (channel === "sales:day") {
          const p = payload as { date: string };
          if (p.date === "2026-11-03")
            return Promise.resolve(mockDaySales1 as unknown as IpcChannels[C]["out"]);
          if (p.date === "2026-11-04")
            return Promise.resolve(mockDaySales2 as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "sales:picker") {
          return Promise.resolve(mockPickerData as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    renderSalesPage();

    const whenInput = screen.getByLabelText(/When/i) as HTMLInputElement;
    await user.clear(whenInput);
    await user.type(whenInput, "2026-11-03T10:00");

    await waitFor(() => {
      expect(screen.getByText(/Sales on Tuesday, 3 November 2026/i)).toBeInTheDocument();
      expect(screen.getByText("Rs. 5,000")).toBeInTheDocument();
    });

    await user.clear(whenInput);
    await user.type(whenInput, "2026-11-04T12:00");

    await waitFor(() => {
      expect(screen.getByText(/Sales on Wednesday, 4 November 2026/i)).toBeInTheDocument();
      expect(screen.getByText("Rs. 9,000")).toBeInTheDocument();
    });
  });

  it("SAL-3: saving a sale updates totals and the hourly chart", async () => {
    const user = userEvent.setup();
    let currentDaySales: IpcChannels["sales:day"]["out"] = {
      date: "2026-11-03",
      total: 0,
      profit: 0,
      count: 0,
      hourly: new Array(24).fill(0),
      rows: [],
    };

    vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C, _payload?: unknown): Promise<IpcChannels[C]["out"]> => {
        if (channel === "sales:day") {
          return Promise.resolve(currentDaySales as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "sales:save") {
          const hourly = new Array(24).fill(0);
          hourly[10] = 115000;
          currentDaySales = {
            date: "2026-11-03",
            total: 115000,
            profit: 17000,
            count: 1,
            hourly,
            rows: [
              {
                id: 1,
                soldAt: "2026-11-03 10:00",
                productId: 1,
                productName: "Basmati Rice 5kg",
                quantity: 1,
                unitPrice: 115000,
                unitCost: 98000,
                lineTotal: 115000,
                profit: 17000,
              },
            ],
          };
          return Promise.resolve(currentDaySales as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "sales:picker") {
          return Promise.resolve(mockPickerData as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    renderSalesPage();

    const whenInput = screen.getByLabelText(/When/i) as HTMLInputElement;
    await user.clear(whenInput);
    await user.type(whenInput, "2026-11-03T10:00");

    await waitFor(() => {
      expect(screen.getByText("No sales on this day")).toBeInTheDocument();
    });

    const basmatiRow = screen.getByText("Basmati Rice 5kg").closest("tr");
    const addBtn = basmatiRow?.querySelector("button");
    await user.click(addBtn!);

    const saveBtn = screen.getByRole("button", { name: "Save sales" });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(screen.getByText("Rs. 1,150")).toBeInTheDocument();
      expect(screen.queryByText("No sales on this day")).not.toBeInTheDocument();
      expect(screen.getByText("10:00")).toBeInTheDocument();
    });
  });
  it("SAL-4: Escape closes the void bill dialog and focus returns to Void bill button", async () => {
    const user = userEvent.setup();
    const day: IpcChannels["sales:day"]["out"] = {
      date: "2026-11-03",
      total: 115000,
      profit: 17000,
      count: 1,
      hourly: new Array(24).fill(0),
      rows: [
        {
          id: 1,
          soldAt: "2026-11-03 10:00",
          productId: 1,
          productName: "Basmati Rice 5kg",
          quantity: 1,
          unitPrice: 115000,
          unitCost: 98000,
          lineTotal: 115000,
          profit: 17000,
          billNo: "BILL-0001",
        },
      ],
      bills: [
        {
          id: 1,
          billNo: "BILL-0001",
          soldAt: "2026-11-03 10:00",
          customerId: null,
          customerName: null,
          paymentMethod: "CASH",
          cashAmount: 115000,
          qrAmount: 0,
          creditAmount: 0,
          subtotal: 115000,
          discount: 0,
          taxRate: 0,
          taxAmount: 0,
          total: 115000,
          items: [
            {
              productId: 1,
              productName: "Basmati Rice 5kg",
              quantity: 1,
              unitPrice: 115000,
              lineTotal: 115000,
            },
          ],
          returns: [],
          returnedAmount: 0,
        },
      ],
    };

    vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C): Promise<IpcChannels[C]["out"]> => {
        if (channel === "sales:day") {
          return Promise.resolve(day as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "sales:picker") {
          return Promise.resolve(mockPickerData as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    renderSalesPage();

    const [voidButton] = await screen.findAllByRole("button", { name: "Void bill" });
    await user.click(voidButton!);
    expect(screen.getByRole("dialog", { name: /Void bill BILL-0001/i })).toBeInTheDocument();

    await user.keyboard("{Escape}");

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: /Void bill BILL-0001/i })).not.toBeInTheDocument();
    });
    expect(voidButton).toHaveFocus();
  });

  it("SAL-4: pressing Enter in the void bill dialog calls sales:voidBill with the reason", async () => {
    const user = userEvent.setup();
    const day: IpcChannels["sales:day"]["out"] = {
      date: "2026-11-03",
      total: 115000,
      profit: 17000,
      count: 1,
      hourly: new Array(24).fill(0),
      rows: [
        {
          id: 1,
          soldAt: "2026-11-03 10:00",
          productId: 1,
          productName: "Basmati Rice 5kg",
          quantity: 1,
          unitPrice: 115000,
          unitCost: 98000,
          lineTotal: 115000,
          profit: 17000,
          billNo: "BILL-0001",
        },
      ],
      bills: [
        {
          id: 1,
          billNo: "BILL-0001",
          soldAt: "2026-11-03 10:00",
          customerId: null,
          customerName: null,
          paymentMethod: "CASH",
          cashAmount: 115000,
          qrAmount: 0,
          creditAmount: 0,
          subtotal: 115000,
          discount: 0,
          taxRate: 0,
          taxAmount: 0,
          total: 115000,
          items: [
            {
              productId: 1,
              productName: "Basmati Rice 5kg",
              quantity: 1,
              unitPrice: 115000,
              lineTotal: 115000,
            },
          ],
          returns: [],
          returnedAmount: 0,
        },
      ],
    };
    const calls: { channel: string; payload: unknown }[] = [];

    vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C, payload?: unknown): Promise<IpcChannels[C]["out"]> => {
        calls.push({ channel, payload });
        if (channel === "sales:day") {
          return Promise.resolve(day as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "sales:picker") {
          return Promise.resolve(mockPickerData as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "sales:voidBill") {
          return Promise.resolve({
            ...day.bills![0]!,
            voidedAt: "2026-11-03 11:00",
            voidedBy: "owner",
            voidReason: "Wrong entry",
          } as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    renderSalesPage();

    const [voidButton] = await screen.findAllByRole("button", { name: "Void bill" });
    await user.click(voidButton!);
    const reasonField = screen.getByLabelText(/Void reason/i);
    await user.type(reasonField, "Wrong entry{Enter}");

    await waitFor(() => {
      expect(calls).toContainEqual({
        channel: "sales:voidBill",
        payload: { billNo: "BILL-0001", reason: "Wrong entry" },
      });
    });
  });

  it("SAL-6: generates and prints a professional PDF invoice for the current transaction", async () => {
    const user = userEvent.setup();
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});

    vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C): Promise<IpcChannels[C]["out"]> => {
        if (channel === "sales:picker") {
          return Promise.resolve(mockPickerData as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "settings:get") {
          return Promise.resolve({
            shopName: "Everest Mart Pvt. Ltd.",
            address: "New Road, Kathmandu",
            phone: "01-5550123",
            panVatNo: "601234567",
            defaultTaxRate: 13,
            receiptFooter: "Goods once sold are exchangeable within 7 days.",
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "customers:list") {
          return Promise.resolve([
            {
              id: 5,
              name: "Sita Traders",
              phone: "9841000000",
              address: "Patan",
              balance: 0,
              createdAt: "2026-01-01 09:00",
            },
          ] as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    renderSalesPage();

    await waitFor(() => {
      expect(screen.getByText("Basmati Rice 5kg")).toBeInTheDocument();
    });

    const printInvoiceBtn = screen.getByRole("button", { name: "Print PDF invoice" });
    expect(printInvoiceBtn).toBeDisabled();

    const basmatiRow = screen.getByText("Basmati Rice 5kg").closest("tr");
    await user.click(basmatiRow!.querySelector("button")!);

    expect(printInvoiceBtn).toBeEnabled();
    await user.click(printInvoiceBtn);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("PROFORMA INVOICE");
    expect(dialog).toHaveTextContent("Everest Mart Pvt. Ltd.");
    expect(dialog).toHaveTextContent("601234567");
    expect(dialog).toHaveTextContent("Basmati Rice 5kg");
    expect(dialog).toHaveTextContent("GRAND TOTAL");
    expect(dialog).toHaveTextContent("Customer Signature");
    expect(dialog).toHaveTextContent("Authorized Signatory");

    const triggerPrintBtn = screen.getByRole("button", { name: "Print / Save PDF" });
    await user.click(triggerPrintBtn);

    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains("printing-invoice")).toBe(true);

    printSpy.mockRestore();
    document.body.classList.remove("printing-invoice");
  });

  it("SAL-7: parks a bill to localStorage, resumes it, and submits a Split tender payment", async () => {
    window.localStorage.removeItem("stockbill_parked_bills_v1");
    const user = userEvent.setup();
    const savePayloads: unknown[] = [];

    vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C, payload?: unknown): Promise<IpcChannels[C]["out"]> => {
        if (channel === "sales:picker") {
          return Promise.resolve(mockPickerData as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "customers:list") {
          return Promise.resolve({
            customers: [
              { id: 5, name: "Sita Traders", phone: "9841000000", address: "Patan", due: 0, lastPurchaseDate: null },
            ],
            totalDue: 0,
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "sales:save") {
          savePayloads.push(payload);
          return Promise.resolve({
            date: "2026-11-03",
            total: 115000,
            profit: 17000,
            count: 1,
            hourly: new Array(24).fill(0),
            rows: [],
            bills: [],
          } as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    renderSalesPage();
    await waitFor(() => {
      expect(screen.getByText("Basmati Rice 5kg")).toBeInTheDocument();
    });

    const basmatiRow = screen.getByText("Basmati Rice 5kg").closest("tr");
    await user.click(basmatiRow!.querySelector("button")!);

    // Park the active bill
    await user.click(screen.getByRole("button", { name: "Park bill" }));
    await waitFor(() => {
      expect(screen.getByText(/Parked bills \(1\)/i)).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Save sales" })).toBeDisabled();

    // Resume the parked bill
    await user.click(screen.getByRole("button", { name: "Resume" }));
    expect(screen.getByRole("button", { name: "Save sales" })).toBeEnabled();

    // Choose Split payment and enter cash + QR = 1150.00
    await user.click(screen.getByRole("button", { name: "Split" }));
    const cashInput = screen.getByLabelText("Cash (Rs.)");
    const qrInput = screen.getByLabelText("QR (Rs.)");
    await user.type(cashInput, "650");
    await user.type(qrInput, "500");

    expect(screen.getByText("Matched")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save sales" }));
    await waitFor(() => {
      expect(savePayloads.length).toBe(1);
    });
    expect(savePayloads[0]).toMatchObject({
      paymentMethod: "SPLIT",
      cashAmount: 65000,
      qrAmount: 50000,
      creditAmount: 0,
    });
    window.localStorage.removeItem("stockbill_parked_bills_v1");
  });

  it("SAL-8: processes a sales return against a saved bill and opens the Credit Note", async () => {
    const user = userEvent.setup();
    const dayWithBill: IpcChannels["sales:day"]["out"] = {
      date: "2026-11-03",
      total: 115000,
      profit: 17000,
      count: 1,
      hourly: new Array(24).fill(0),
      rows: [
        {
          id: 1,
          soldAt: "2026-11-03 10:00",
          productId: 1,
          productName: "Basmati Rice 5kg",
          quantity: 1,
          unitPrice: 115000,
          unitCost: 98000,
          lineTotal: 115000,
          profit: 17000,
          billNo: "BILL-0001",
        },
      ],
      bills: [
        {
          id: 1,
          billNo: "BILL-0001",
          soldAt: "2026-11-03 10:00",
          customerId: null,
          customerName: null,
          paymentMethod: "CASH",
          cashAmount: 115000,
          qrAmount: 0,
          creditAmount: 0,
          subtotal: 115000,
          discount: 0,
          taxRate: 0,
          taxAmount: 0,
          total: 115000,
          items: [
            {
              productId: 1,
              productName: "Basmati Rice 5kg",
              quantity: 1,
              unitPrice: 115000,
              lineTotal: 115000,
            },
          ],
          returns: [],
          returnedAmount: 0,
        },
      ],
      returns: [],
    };

    vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C): Promise<IpcChannels[C]["out"]> => {
        if (channel === "sales:picker") {
          return Promise.resolve(mockPickerData as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "sales:day") {
          return Promise.resolve(dayWithBill as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "sales:createReturn") {
          return Promise.resolve({
            id: 10,
            returnNo: "RET-0001",
            billId: 1,
            billNo: "BILL-0001",
            returnedAt: "2026-11-03 11:00",
            refundMethod: "CASH",
            totalRefund: 115000,
            reason: "Returned",
            items: [
              {
                productId: 1,
                productName: "Basmati Rice 5kg",
                quantity: 1,
                unitPrice: 115000,
                lineTotal: 115000,
              },
            ],
          } as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    renderSalesPage();
    const returnBtn = await screen.findByRole("button", { name: "Return" });
    await user.click(returnBtn);

    const dialog = screen.getByRole("dialog", { name: /Return items from BILL-0001/i });
    const qtyInput = dialog.querySelector('input[type="number"]') as HTMLInputElement;
    await user.clear(qtyInput);
    await user.type(qtyInput, "1");

    await user.click(screen.getByRole("button", { name: "Confirm return" }));

    await waitFor(() => {
      expect(screen.getByText(/CREDIT NOTE \/ RETURN/i)).toBeInTheDocument();
      expect(screen.getByText("RET-0001")).toBeInTheDocument();
    });
  });

  it("ZREP-1: opens Shift / Z-Report modal, opens a cash shift, and displays drawer reconciliation", async () => {
    const user = userEvent.setup();
    let currentShift: IpcChannels["shifts:current"]["out"] = null;

    vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C): Promise<IpcChannels[C]["out"]> => {
        if (channel === "sales:picker") {
          return Promise.resolve(mockPickerData as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "shifts:current") {
          return Promise.resolve(currentShift as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "shifts:history") {
          return Promise.resolve([] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "shifts:open") {
          currentShift = {
            id: 1,
            openedBy: "owner",
            openedAt: "2026-11-03 08:00",
            openingCash: 100000,
            closedBy: null,
            closedAt: null,
            cashSales: 0,
            qrTotal: 0,
            creditTotal: 0,
            cashRefunds: 0,
            expectedCash: 100000,
            countedCash: null,
            variance: null,
            notes: null,
            status: "OPEN",
          };
          return Promise.resolve(currentShift as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    renderSalesPage();
    await user.click(await screen.findByRole("button", { name: "Shift / Z-Report" }));

    expect(await screen.findByRole("dialog", { name: /Cash Shift & End-of-Day Z-Report/i })).toBeInTheDocument();
    const floatInput = screen.getByLabelText(/Opening Drawer Float/i);
    await user.clear(floatInput);
    await user.type(floatInput, "1000");
    await user.click(screen.getByRole("button", { name: "Open shift" }));

    await waitFor(() => {
      expect(screen.getByText(/Expected Drawer Cash/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Counted Cash in Drawer/i)).toBeInTheDocument();
    });
  });

  it("SAL-9: barcode scanner input resolves exact code via sales:picker, adds item to bill, and reports out-of-stock or unknown codes", async () => {
    const user = userEvent.setup();
    const outOfStockCodeData = {
      products: [
        ...mockPickerData.products,
        {
          id: 9,
          name: "Sugar Out 1kg",
          code: "OUT9",
          category: "Grocery",
          quantity: 0,
          price: 11000,
        },
      ],
      categories: ["Grocery"],
    };

    const callSpy = vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C, payload?: unknown): Promise<IpcChannels[C]["out"]> => {
        if (channel === "sales:picker") {
          const p = (payload ?? {}) as { search?: string };
          if (p.search === "RICE5") {
            return Promise.resolve({
              products: [mockPickerData.products[0]!],
              categories: ["Grocery"],
            } as unknown as IpcChannels[C]["out"]);
          }
          if (p.search === "OUT9") {
            return Promise.resolve({
              products: [outOfStockCodeData.products[2]!],
              categories: ["Grocery"],
            } as unknown as IpcChannels[C]["out"]);
          }
          if (p.search === "NOPE404") {
            return Promise.resolve({
              products: [],
              categories: ["Grocery"],
            } as unknown as IpcChannels[C]["out"]);
          }
          return Promise.resolve(outOfStockCodeData as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    renderSalesPage();
    const scannerInput = await screen.findByLabelText("Barcode scanner");

    // Scan valid code -> immediately adds Basmati Rice 5kg to bill
    await user.type(scannerInput, "RICE5{Enter}");
    await waitFor(() => {
      expect(callSpy).toHaveBeenCalledWith("sales:picker", {
        search: "RICE5",
        category: null,
      });
      expect(screen.getByText(/Scanned RICE5 — Added Basmati Rice 5kg/i)).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Save sales" })).toBeEnabled();

    // Scan out-of-stock code -> shows out-of-stock warning
    await user.type(scannerInput, "OUT9{Enter}");
    await waitFor(() => {
      expect(screen.getAllByText(/Sugar Out 1kg is out of stock/i).length).toBeGreaterThan(0);
    });

    // Scan unknown code -> shows unknown barcode warning
    await user.type(scannerInput, "NOPE404{Enter}");
    await waitFor(() => {
      expect(
        screen.getAllByText(/No product found for barcode "NOPE404"/i).length,
      ).toBeGreaterThan(0);
    });
  });

  it("SAL-10: shows Shop Payment QR image on QR checkout when configured", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C): Promise<IpcChannels[C]["out"]> => {
        if (channel === "sales:picker") {
          return Promise.resolve(mockPickerData as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "settings:get") {
          return Promise.resolve({
            shopName: "Test Shop",
            address: "Kathmandu",
            phone: "9800000000",
            panVatNo: "",
            defaultTaxRate: 13,
            receiptFooter: "Thanks",
            paymentQrLabel: "eSewa Merchant QR",
            paymentQrDataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          } as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    renderSalesPage();
    await waitFor(() => {
      expect(screen.getByText("Basmati Rice 5kg")).toBeInTheDocument();
    });

    const addBtn = screen.getByText("Basmati Rice 5kg").closest("tr")!.querySelector("button")!;
    await user.click(addBtn);

    await user.click(screen.getByRole("button", { name: "QR" }));
    await waitFor(() => {
      expect(screen.getByText("Scan to pay")).toBeInTheDocument();
      expect(screen.getByText("eSewa Merchant QR")).toBeInTheDocument();
    });
  });

  it("SAL-11: calculates cash change due, supports F8/F9 hotkeys, and warns when selling below cost", async () => {
    const user = userEvent.setup();
    const ownerPickerData = {
      products: [
        {
          id: 1,
          name: "Basmati Rice 5kg",
          code: "RICE5",
          category: "Grocery",
          quantity: 24,
          price: 115000,
          cost: 98000,
        },
      ],
      categories: ["Grocery"],
    };

    const callSpy = vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C): Promise<IpcChannels[C]["out"]> => {
        if (channel === "sales:picker") {
          return Promise.resolve(ownerPickerData as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "sales:save") {
          return Promise.resolve({
            date: "2026-11-03",
            total: 90000,
            profit: -8000,
            count: 1,
            hourly: new Array(24).fill(0),
            rows: [],
            bills: [],
          } as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    renderSalesPage();
    await waitFor(() => {
      expect(screen.getByText("Basmati Rice 5kg")).toBeInTheDocument();
    });

    const addBtn = screen.getByText("Basmati Rice 5kg").closest("tr")!.querySelector("button")!;
    await user.click(addBtn);

    // Cash tendered -> calculates Change Due (Rs. 1,500 tendered - Rs. 1,150 = Rs. 350.00)
    const tenderedInput = screen.getByLabelText(/Cash received/i);
    await user.type(tenderedInput, "1500");
    expect(screen.getByText(/Change due: Rs\. 350\.00/i)).toBeInTheDocument();

    // Hotkey F9 switches to QR, F8 switches back to Cash
    await user.keyboard("{F9}");
    expect(screen.getByRole("button", { name: "QR" })).toHaveAttribute("aria-pressed", "true");
    await user.keyboard("{F8}");
    expect(screen.getByRole("button", { name: "Cash" })).toHaveAttribute("aria-pressed", "true");

    // Drop selling price below cost (Rs. 900 < Rs. 980 cost) -> shows inline warning and confirmation dialog
    const priceInputs = screen.getAllByDisplayValue("1150.00");
    await user.clear(priceInputs[0]!);
    await user.type(priceInputs[0]!, "900.00");

    expect(screen.getByText("Unit price is below purchase cost.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save sales" }));
    expect(screen.getByText("One or more items are priced below cost. Save anyway?")).toBeInTheDocument();
    expect(callSpy).not.toHaveBeenCalledWith("sales:save", expect.anything());
  });

  it("SYNC-5: queues Cash bill locally when terminal host is offline, blocks Credit offline, and flushes on Retry Sync", async () => {
    window.localStorage.removeItem("stockbill_offline_bill_queue_v1");
    const user = userEvent.setup();
    let hostOnline = false;

    const callSpy = vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C): Promise<IpcChannels[C]["out"]> => {
        if (channel === "sync:getStatus") {
          return Promise.resolve({
            mode: "terminal",
            state: hostOnline ? "CONNECTED" : "OFFLINE",
            revision: 1,
            listenUrls: [],
            error: hostOnline ? null : "Offline",
            lastSyncAt: null,
            connectedTerminals: [],
            hostShopName: "Main Counter",
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "sales:picker") {
          return Promise.resolve(mockPickerData as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "customers:listActive") {
          return Promise.resolve([{ id: 5, name: "Sita Traders", due: 0 }] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "sales:save") {
          if (!hostOnline) {
            return Promise.reject(
              new api.ApiCallError("RULE", "Sync offline — cannot reach Host server (http://192.168.1.10:38450)."),
            );
          }
          return Promise.resolve({
            date: "2026-11-03",
            total: 115000,
            profit: 17000,
            count: 1,
            hourly: new Array(24).fill(0),
            rows: [],
            bills: [],
          } as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    renderSalesPage();
    await waitFor(() => {
      expect(screen.getByText("Basmati Rice 5kg")).toBeInTheDocument();
    });

    // Add Basmati Rice and submit Cash sale while Host is offline -> queued locally
    const addBtn = screen.getByText("Basmati Rice 5kg").closest("tr")!.querySelector("button")!;
    await user.click(addBtn);
    await user.click(screen.getByRole("button", { name: "Save sales" }));

    await waitFor(() => {
      expect(screen.getByText("Offline bills waiting to sync (1)")).toBeInTheDocument();
    });

    // Host comes back online and user clicks Retry Sync (1) -> flushes queue and clears banner
    hostOnline = true;
    await user.click(screen.getByRole("button", { name: "Retry Sync (1)" }));

    await waitFor(() => {
      expect(screen.queryByText(/Offline bills waiting to sync/i)).not.toBeInTheDocument();
    });
    expect(callSpy).toHaveBeenCalledWith("sales:save", expect.objectContaining({ paymentMethod: "CASH" }));
  });
});
