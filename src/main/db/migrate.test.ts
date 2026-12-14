import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "./connection";
import { openDatabaseWith } from "./open";
import { bundledMigrations } from "./bundledMigrations";
import { readMigrationsFromDisk } from "../../../scripts/lib/migrations";

describe("DB migrations", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && existsSync(dir)) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("DB: migrations apply once", () => {
    const db = openDatabase(":memory:");

    const tables = db
      .prepare(
        `SELECT name FROM sqlite_master
         WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
         ORDER BY name`,
      )
      .all() as { name: string }[];

    expect(tables.map((t) => t.name)).toContain("schema_migrations");
    expect(tables.map((t) => t.name)).toContain("users");
    expect(tables.map((t) => t.name)).toContain("products");
    expect(tables.map((t) => t.name)).toContain("sales");

    const applied = db
      .prepare("SELECT COUNT(*) as count FROM schema_migrations")
      .get() as { count: number };
    expect(applied.count).toBeGreaterThan(0);
  });

  it("DB: running openDatabase twice on the same file does not fail", () => {
    const db = openDatabase(":memory:");
    expect(() => openDatabase(":memory:")).not.toThrow();
    db.close();
  });

  it("DB: foreign keys are enforced", () => {
    const db = openDatabase(":memory:");
    const row = db.prepare("PRAGMA foreign_keys").get() as {
      foreign_keys: number;
    };
    expect(row.foreign_keys).toBe(1);
    db.close();
  });

  it("DB: file-backed open enables WAL mode and creates a pre-migration backup when upgrading", () => {
    const dir = mkdtempSync(join(tmpdir(), "stockbill-mig-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "shop.db");

    const allMigrations = readMigrationsFromDisk();
    const sortedKeys = Object.keys(allMigrations).sort();
    expect(sortedKeys.length).toBeGreaterThanOrEqual(2);

    const initialOnly: Record<string, string> = {};
    for (const k of sortedKeys.slice(0, sortedKeys.length - 1)) {
      initialOnly[k] = allMigrations[k]!;
    }

    const db1 = openDatabaseWith(dbPath, initialOnly);
    const journalMode = db1.pragma("journal_mode", { simple: true }) as string;
    const fkMode = db1.pragma("foreign_keys", { simple: true }) as number;
    expect(journalMode.toLowerCase()).toBe("wal");
    expect(fkMode).toBe(1);
    db1.close();

    // Reopening with no new migrations creates no pre-migration backup
    const db1Again = openDatabaseWith(dbPath, initialOnly);
    db1Again.close();
    expect(readdirSync(dir).some((f) => f.includes(".pre-migration-"))).toBe(false);

    // Adding a pending migration triggers pre-migration backup creation
    const db2 = openDatabaseWith(dbPath, allMigrations);
    db2.close();
    expect(readdirSync(dir).some((f) => f.includes(".pre-migration-"))).toBe(true);
  });

  it("DB: disk migrations equal bundled migrations", () => {
    const diskMigrations = readMigrationsFromDisk();
    expect(Object.keys(diskMigrations).sort()).toEqual(Object.keys(bundledMigrations).sort());
    for (const key of Object.keys(diskMigrations)) {
      expect(diskMigrations[key]).toBe(bundledMigrations[key]);
    }
  });
});
