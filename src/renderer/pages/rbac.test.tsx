import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ChannelName, IpcChannels } from "@shared/ipc";
import * as api from "../api";
import { NavBar } from "../components/NavBar";
import { ToastProvider } from "../components/Toast";
import { SessionContext } from "../session";
import { DashboardPage } from "./DashboardPage";
import { InventoryPage } from "./InventoryPage";
import { ReportsPage } from "./ReportsPage";

describe("RBAC UI restrictions for Desk Clerk (cashier) role", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(api, "call").mockImplementation(
      (<C extends ChannelName>(channel: C, payload: unknown): Promise<IpcChannels[C]["out"]> => {
        if (channel === "auth:status") {
          return Promise.resolve({
            hasUser: true,
            signedIn: true,
            username: "clerk1",
            role: "cashier",
            shopName: "Demo Mart",
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "dashboard:get") {
          return Promise.resolve({
            date: "2026-04-06",
            isToday: true,
            sales: 150000,
            profit: 0,
            lowStockCount: 1,
            supplierDue: 0,
            customerDue: 50000,
            week: [{ date: "2026-04-06", label: "Mon", sales: 150000 }],
            restock: [{ productId: 1, name: "Salt 1kg", quantity: 0 }],
            recentInvoices: [],
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "inventory:categories") {
          return Promise.resolve(["Grocery"] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "inventory:list") {
          return Promise.resolve([
            {
              id: 1,
              name: "Basmati rice 5kg",
              code: "RICE5",
              category: "Grocery",
              supplierId: null,
              supplierName: null,
              cost: 0,
              price: 115000,
              quantity: 20,
              reorderLevel: 5,
              status: "IN_STOCK",
            },
          ] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "reports:get") {
          const req = payload as { tab: string };
          if (req.tab === "sales") {
            return Promise.resolve({
              tab: "sales",
              total: 150000,
              count: 3,
              byDay: [{ date: "2026-04-06", sales: 150000, profit: 0, count: 3 }],
              byHour: null,
            } as unknown as IpcChannels[C]["out"]);
          }
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      }) as typeof api.call,
    );
  });

  it("RBAC-4: NavBar hides Suppliers and Settings and labels Desk Clerk", async () => {
    render(
      <MemoryRouter>
        <SessionContext.Provider value={{ markSignedOut: vi.fn(), role: "cashier", username: "clerk1" }}>
          <NavBar />
        </SessionContext.Provider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("clerk1 · Desk Clerk")).toBeInTheDocument();
    });

    expect(screen.getByRole("link", { name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sales" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Inventory" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Customers" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Reports" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Suppliers" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Settings" })).not.toBeInTheDocument();
  });

  it("RBAC-5: DashboardPage hides Today's Profit, Supplier Dues, and supplier invoices for Desk Clerk", async () => {
    render(
      <MemoryRouter>
        <SessionContext.Provider value={{ markSignedOut: vi.fn(), role: "cashier", username: "clerk1" }}>
          <DashboardPage />
        </SessionContext.Provider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("TODAY'S SALES")).toBeInTheDocument();
      expect(screen.getByText("LOW-STOCK ITEMS")).toBeInTheDocument();
    });

    expect(screen.queryByText("TODAY'S PROFIT")).not.toBeInTheDocument();
    expect(screen.queryByText("SUPPLIER DUES")).not.toBeInTheDocument();
    expect(screen.queryByText("Recent supplier invoices")).not.toBeInTheDocument();
  });

  it("RBAC-6: InventoryPage hides Cost column, Add/Import buttons, and Edit controls for Desk Clerk", async () => {
    render(
      <MemoryRouter>
        <SessionContext.Provider value={{ markSignedOut: vi.fn(), role: "cashier", username: "clerk1" }}>
          <ToastProvider>
            <InventoryPage />
          </ToastProvider>
        </SessionContext.Provider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Basmati rice 5kg")).toBeInTheDocument();
    });

    expect(screen.queryByRole("columnheader", { name: "Cost" })).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Price" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add product" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Import CSV" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("RBAC-7: ReportsPage defaults to Sales and hides Profit and Supplier dues tabs for Desk Clerk", async () => {
    render(
      <MemoryRouter>
        <SessionContext.Provider value={{ markSignedOut: vi.fn(), role: "cashier", username: "clerk1" }}>
          <ToastProvider>
            <ReportsPage />
          </ToastProvider>
        </SessionContext.Provider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("TOTAL SALES")).toBeInTheDocument();
    });

    expect(screen.getByRole("button", { name: "Sales" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stock" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Profit" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Supplier dues" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Profit" })).not.toBeInTheDocument();
  });
});
