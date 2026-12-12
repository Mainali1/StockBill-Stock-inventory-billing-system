import { describe, expect, it, vi } from "vitest";
import { DomainError } from "../domain/errors";
import { buildPdfHandlers, sanitizePdfFilename, saveCurrentPdfSchema } from "./pdf";

describe("SAL-13 native PDF export IPC", () => {
  it("SAL-13: sanitizePdfFilename removes unsafe characters and enforces .pdf extension", () => {
    expect(sanitizePdfFilename("Invoice-BILL-0001")).toBe("Invoice-BILL-0001.pdf");
    expect(sanitizePdfFilename("Invoice-BILL-0002.pdf")).toBe("Invoice-BILL-0002.pdf");
    expect(sanitizePdfFilename("../../bad:path/name*?.pdf")).toBe("bad-path-name-.pdf");
    expect(sanitizePdfFilename("///")).toBe("StockBill-Document.pdf");
  });

  it("SAL-13: saves PDF via Electron printToPDF to the chosen path", async () => {
    const printToPDF = vi.fn().mockResolvedValue(Buffer.from("%PDF-1.4\nmock"));
    const showSaveDialog = vi.fn().mockResolvedValue({
      canceled: false,
      filePath: "/tmp/Invoice-BILL-0010.pdf",
    });
    const writePdfFile = vi.fn().mockResolvedValue(undefined);

    const handlers = buildPdfHandlers({
      getDefaultDir: () => "/tmp/docs",
      getWindow: () => ({ webContents: { printToPDF } }),
      showSaveDialog,
      writePdfFile,
    });

    const parsed = saveCurrentPdfSchema.parse({
      defaultFilename: "Invoice-BILL-0010",
      pageSize: "A4",
    });
    const res = await handlers.saveCurrent(parsed);

    expect(showSaveDialog).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        title: "Save PDF",
        defaultPath: expect.stringContaining("Invoice-BILL-0010.pdf"),
      }),
    );
    expect(printToPDF).toHaveBeenCalledWith({
      printBackground: true,
      landscape: false,
      pageSize: "A4",
      preferCSSPageSize: false,
    });
    expect(writePdfFile).toHaveBeenCalledWith(
      "/tmp/Invoice-BILL-0010.pdf",
      Buffer.from("%PDF-1.4\nmock"),
    );
    expect(res).toEqual({ canceled: false, filePath: "/tmp/Invoice-BILL-0010.pdf" });
  });

  it("SAL-13: returns canceled cleanly without rendering PDF when dialog is dismissed", async () => {
    const printToPDF = vi.fn();
    const writePdfFile = vi.fn();
    const handlers = buildPdfHandlers({
      getWindow: () => ({ webContents: { printToPDF } }),
      showSaveDialog: async () => ({ canceled: true }),
      writePdfFile,
    });

    const res = await handlers.saveCurrent({ defaultFilename: "Statement.pdf" });
    expect(res).toEqual({ canceled: true, filePath: null });
    expect(printToPDF).not.toHaveBeenCalled();
    expect(writePdfFile).not.toHaveBeenCalled();
  });

  it("SAL-13: throws RULE error when no active window is available", async () => {
    const handlers = buildPdfHandlers({
      getWindow: () => null,
    });

    await expect(handlers.saveCurrent({ defaultFilename: "Test.pdf" })).rejects.toThrow(
      DomainError,
    );
  });
});
