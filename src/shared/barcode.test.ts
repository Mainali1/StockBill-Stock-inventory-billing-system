import { describe, expect, it } from "vitest";
import {
  encodeCode128B,
  formatFallbackBarcode,
  parseFallbackBarcodeId,
  sanitizeCode128Input,
} from "./barcode";

describe("INV-10: Standard Code-128 Set B barcode encoding", () => {
  it("INV-10: encodes Code-128B with Start B (104), modulo-103 checksum, and 13-module STOP", () => {
    const encoded = encodeCode128B("RICE5");
    expect(encoded.value).toBe("RICE5");
    // Length of modules: StartB (6) + 5 data chars * 6 + Checksum (6) + Stop (7) = 49
    expect(encoded.modules).toHaveLength(49);
    // Start B pattern [2,1,1,2,1,4] = 11 modules
    expect(encoded.modules.slice(0, 6)).toEqual([2, 1, 1, 2, 1, 4]);
    // Stop pattern [2,3,3,1,1,1,2] = 13 modules
    expect(encoded.modules.slice(-7)).toEqual([2, 3, 3, 1, 1, 1, 2]);
    // Total modules: (1 + 5 + 1) * 11 + 13 = 90
    expect(encoded.totalModules).toBe(90);

    // Manual checksum check for "RICE5" in Code Set B (ascii - 32):
    // Start B = 104
    // 'R' (82-32=50) * 1 = 50
    // 'I' (73-32=41) * 2 = 82
    // 'C' (67-32=35) * 3 = 105
    // 'E' (69-32=37) * 4 = 148
    // '5' (53-32=21) * 5 = 105
    // Sum = 594; 594 % 103 = 79
    expect(encoded.checksum).toBe(79);
  });

  it("INV-10: sanitizes empty or non-ASCII text safely", () => {
    expect(sanitizeCode128Input("   ")).toBe("000000");
    expect(sanitizeCode128Input("CHIK-789\n")).toBe("CHIK-789");
    expect(encodeCode128B("A\u0915B").value).toBe("A?B");
  });

  it("INV-10: formats and parses fallback SB-<id> codes cleanly", () => {
    expect(formatFallbackBarcode(1)).toBe("SB-0001");
    expect(formatFallbackBarcode(42)).toBe("SB-0042");
    expect(parseFallbackBarcodeId("SB-0001")).toBe(1);
    expect(parseFallbackBarcodeId("sb-42")).toBe(42);
    expect(parseFallbackBarcodeId("SB-0")).toBeNull();
    expect(parseFallbackBarcodeId("RICE5")).toBeNull();
  });
});
