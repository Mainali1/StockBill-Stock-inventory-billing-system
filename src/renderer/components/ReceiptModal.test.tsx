import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ChannelName, IpcChannels } from "@shared/ipc";
import type { SaleBillDto, SaleReturnDto } from "@shared/ipc/sales";
import type { ShopSettingsDto } from "@shared/ipc/settings";
import * as api from "../api";
import { LanguageProvider } from "../i18n";
import { en } from "../i18n/en";
import { ne } from "../i18n/ne";
import { ReceiptModal } from "./ReceiptModal";

const sampleSettings: ShopSettingsDto = {
  shopName: "Himalaya Kirana Store",
  address: "Putalisadak, Kathmandu",
  phone: "01-4412345",
  panVatNo: "301234567",
  defaultTaxRate: 13,
  receiptFooter: "धन्यवाद! पुनः आउनुहोला।",
};

const sampleBill: SaleBillDto = {
  id: 12,
  billNo: "BILL-0012",
  soldAt: "2026-12-11 10:15",
  customerId: null,
  customerName: null,
  paymentMethod: "CASH",
  cashAmount: 113000,
  qrAmount: 0,
  creditAmount: 0,
  subtotal: 100000,
  discount: 0,
  taxRate: 13,
  taxAmount: 13000,
  total: 113000,
  items: [
    {
      productId: 1,
      productName: "Jeera Masino Rice 10kg",
      quantity: 1.5,
      unitPrice: 66667,
      lineTotal: 100000,
    },
  ],
  returns: [],
  returnedAmount: 0,
};

const sampleReturn: SaleReturnDto = {
  id: 3,
  returnNo: "RET-0003",
  billId: 12,
  billNo: "BILL-0012",
  returnedAt: "2026-12-11 14:20",
  refundMethod: "CASH",
  totalRefund: 50000,
  reason: "Damaged seal",
  items: [
    {
      productId: 1,
      productName: "Jeera Masino Rice 10kg",
      quantity: 0.75,
      unitPrice: 66667,
      lineTotal: 50000,
    },
  ],
};

afterEach(() => {
  vi.restoreAllMocks();
  document.body.classList.remove("printing-invoice", "printing-receipt");
});

describe("LANG-2 & SAL-13: Bilingual ReceiptModal and Native Save PDF", () => {
  it("LANG-2: English and Nepali translation dictionaries share identical keys and non-empty labels", () => {
    const enKeys = Object.keys(en).sort();
    const neKeys = Object.keys(ne).sort();
    expect(neKeys).toEqual(enKeys);
    for (const key of enKeys) {
      expect(ne[key as keyof typeof ne].trim().length).toBeGreaterThan(0);
    }
  });

  it("LANG-2: renders A4 Tax Invoice, 80mm Thermal Receipt, and Credit Note in Nepali when language is ne", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <LanguageProvider initialLanguage="ne">
        <ReceiptModal
          bill={sampleBill}
          settings={sampleSettings}
          initialMode="invoice"
          onClose={() => {}}
        />
      </LanguageProvider>,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("कर विजक (TAX INVOICE)");
    expect(dialog).toHaveTextContent("नगद ग्राहक");
    expect(dialog).toHaveTextContent("सामान विवरण");
    expect(dialog).toHaveTextContent("कुल जम्मा रकम");
    expect(dialog).toHaveTextContent("ग्राहकको दस्तखत");
    expect(dialog).toHaveTextContent("1.5");

    await user.click(screen.getByRole("button", { name: "थर्मल रसिद (80mm)" }));
    expect(dialog).toHaveTextContent("बिल:");
    expect(dialog).toHaveTextContent("भुक्तानी भयो");
    expect(screen.getByRole("button", { name: "रसिद प्रिन्ट गर्नुहोस्" })).toBeInTheDocument();

    rerender(
      <LanguageProvider initialLanguage="ne">
        <ReceiptModal
          bill={null}
          creditNote={sampleReturn}
          settings={sampleSettings}
          onClose={() => {}}
        />
      </LanguageProvider>,
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("क्रेडिट नोट / सामान फिर्ता");
    expect(screen.getByRole("dialog")).toHaveTextContent("फिर्ता नं.:");
    expect(screen.getByRole("dialog")).toHaveTextContent("0.75");
  });

  it("SAL-13: clicking Save PDF triggers pdf:saveCurrent with scoped body class and reports saved path", async () => {
    const user = userEvent.setup();
    let capturedBodyClassDuringCall = false;

    const callSpy = vi.spyOn(api, "call").mockImplementation(
      async <C extends ChannelName>(channel: C): Promise<IpcChannels[C]["out"]> => {
        if (channel === "pdf:saveCurrent") {
          capturedBodyClassDuringCall = document.body.classList.contains("printing-invoice");
          return {
            canceled: false,
            filePath: "/home/user/Documents/Invoice-BILL-0012.pdf",
          } as unknown as IpcChannels[C]["out"];
        }
        return undefined as unknown as IpcChannels[C]["out"];
      },
    );

    render(
      <LanguageProvider initialLanguage="en">
        <ReceiptModal
          bill={sampleBill}
          settings={sampleSettings}
          initialMode="invoice"
          onClose={() => {}}
        />
      </LanguageProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Save PDF" }));

    await waitFor(() => {
      expect(callSpy).toHaveBeenCalledWith("pdf:saveCurrent", {
        defaultFilename: "Invoice-BILL-0012.pdf",
        pageSize: "A4",
        landscape: undefined,
      });
    });

    expect(capturedBodyClassDuringCall).toBe(true);
    expect(document.body.classList.contains("printing-invoice")).toBe(false);
    expect(
      await screen.findByText("Saved PDF: /home/user/Documents/Invoice-BILL-0012.pdf"),
    ).toBeInTheDocument();
  });
});
