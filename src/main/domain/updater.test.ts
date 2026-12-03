import { describe, expect, it } from "vitest";
import {
  compareVersions,
  isNewerVersion,
  isValidGithubSegment,
  normalizeVersion,
} from "./updater";

describe("domain/updater", () => {
  it("UPD-1: normalizes leading v prefixes and whitespace", () => {
    expect(normalizeVersion(" v1.2.3 ")).toBe("1.2.3");
    expect(normalizeVersion("V2.0.0-beta.1")).toBe("2.0.0-beta.1");
    expect(normalizeVersion("0.1.0")).toBe("0.1.0");
  });

  it("UPD-2: compares semantic versions accurately across patch, minor, major, and prereleases", () => {
    expect(compareVersions("1.0.1", "1.0.0")).toBe(1);
    expect(compareVersions("v1.10.0", "1.2.0")).toBe(1);
    expect(compareVersions("2.0.0", "1.99.99")).toBe(1);
    expect(compareVersions("1.0.0", "1.0.0-beta.1")).toBe(1);
    expect(compareVersions("1.0.0-beta.1", "1.0.0")).toBe(-1);
    expect(compareVersions("v1.2.3", "1.2.3")).toBe(0);

    expect(isNewerVersion("v0.2.0", "0.1.0")).toBe(true);
    expect(isNewerVersion("v0.1.0", "0.1.0")).toBe(false);
    expect(isNewerVersion("v0.0.9", "0.1.0")).toBe(false);
  });

  it("UPD-3: validates GitHub owner and repository segments", () => {
    expect(isValidGithubSegment("Mainali1")).toBe(true);
    expect(isValidGithubSegment("StockBill-Stock-inventory-billing-system")).toBe(true);
    expect(isValidGithubSegment("my.org_2")).toBe(true);
    expect(isValidGithubSegment("")).toBe(false);
    expect(isValidGithubSegment("   ")).toBe(false);
    expect(isValidGithubSegment("owner/repo")).toBe(false);
    expect(isValidGithubSegment("bad space")).toBe(false);
  });
});
