export const DEFAULT_GITHUB_OWNER = "Mainali1";
export const DEFAULT_GITHUB_REPO = "StockBill-Stock-inventory-billing-system";

const GITHUB_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;

/** Validates a GitHub owner or repository name segment. */
export function isValidGithubSegment(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 100 && GITHUB_SEGMENT_RE.test(trimmed);
}

/** Strips a leading "v" prefix and whitespace from a tag or version string. */
export function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/i, "");
}

function parseSemverParts(version: string): {
  core: [number, number, number];
  prerelease: string | null;
} {
  const cleaned = normalizeVersion(version);
  const [mainPart = "0.0.0", prePart] = cleaned.split("-", 2);
  const nums = mainPart.split(".").map((n) => {
    const parsed = Number.parseInt(n, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  });
  return {
    core: [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0],
    prerelease: prePart ? prePart.trim() : null,
  };
}

/**
 * Compares two semantic version strings (e.g. "1.2.10" vs "v1.2.2").
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareVersions(a: string, b: string): number {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);

  for (let i = 0; i < 3; i++) {
    const av = pa.core[i] ?? 0;
    const bv = pb.core[i] ?? 0;
    if (av > bv) return 1;
    if (av < bv) return -1;
  }

  // Release without prerelease is newer than prerelease (e.g. 1.0.0 > 1.0.0-beta.1)
  if (pa.prerelease === null && pb.prerelease !== null) return 1;
  if (pa.prerelease !== null && pb.prerelease === null) return -1;
  if (pa.prerelease !== null && pb.prerelease !== null) {
    return pa.prerelease.localeCompare(pb.prerelease);
  }
  return 0;
}

/** Returns true when `candidate` is strictly newer than `current`. */
export function isNewerVersion(candidate: string, current: string): boolean {
  return compareVersions(candidate, current) > 0;
}
