import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import * as api from "../api";
import { ToastProvider } from "../components/Toast";
import { CustomersPage } from "./CustomersPage";
import type { ChannelName, IpcChannels } from "@shared/ipc";

describe("CustomersPage component tests", () => {
  it("CUS-1: displays aging badges on unpaid credit bills and opens printable Khata account statement", async () => {
    const user = userEvent.setup();
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});

    const detail: IpcChannels["customers:get"]["out"] = {
      id: 1,
      name: "Sita Traders",
      phone: "9841000000",
      address: "Patan",
      notes: "Monthly settlement",
      due: 150000,
      bills: [
        {
          id: 11,
          billNo: "BILL-0011",
          soldAt: "2020-01-10 10:00",
          customerId: 1,
          customerName: "Sita Traders",
          paymentMethod: "CREDIT",
          cashAmount: 0,
          qrAmount: 0,
          creditAmount: 250000,
          subtotal: 250000,
          discount: 0,
          taxRate: 0,
          taxAmount: 0,
          total: 250000,
          items: [],
          returns: [],
          returnedAmount: 0,
        },
      ],
      payments: [
        {
          id: 4,
          customerId: 1,
          amount: 100000,
          note: "Cash advance",
          paidAt: "2020-01-15 11:00",
        },
      ],
    };

    vi.spyOn(api, "call").mockImplementation(
      <C extends ChannelName>(channel: C): Promise<IpcChannels[C]["out"]> => {
        if (channel === "auth:status") {
          return Promise.resolve({
            hasUser: true,
            signedIn: true,
            username: "owner",
            role: "owner",
            shopName: "Demo Mart",
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "customers:list") {
          return Promise.resolve({
            customers: [
              {
                id: 1,
                name: "Sita Traders",
                phone: "9841000000",
                address: "Patan",
                due: 150000,
                lastPurchaseDate: "2020-01-10",
              },
            ],
            totalDue: 150000,
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "customers:get") {
          return Promise.resolve(detail as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      },
    );

    render(
      <MemoryRouter>
        <ToastProvider>
          <CustomersPage />
        </ToastProvider>
      </MemoryRouter>,
    );

    const customerCell = await screen.findByText("Sita Traders");
    await user.click(customerCell);

    await waitFor(() => {
      expect(screen.getByText(/30\+d/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Print statement" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Print statement" }));

    const dialog = await screen.findByRole("dialog", { name: /Customer Khata Account Statement/i });
    expect(dialog).toHaveTextContent("BILL-0011");
    expect(dialog).toHaveTextContent("Payment — Cash advance");
    expect(dialog).toHaveTextContent("Closing Statement Balance");

    await user.click(screen.getByRole("button", { name: "Print / Save PDF" }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains("printing-statement")).toBe(true);

    printSpy.mockRestore();
    document.body.classList.remove("printing-statement");
  });
});
