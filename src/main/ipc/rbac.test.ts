import type BetterSqlite3 from "better-sqlite3";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { getSessionRole, type Session } from "../session";

vi.mock("electron", () => ({
  app: { getVersion: () => "0.0.0" },
  ipcMain: { handle: vi.fn() },
}));

import { createHandler } from "./handle";
import {
  buildSettingsHandlers,
  createStaffSchema,
  resetStaffPasswordSchema,
  toggleStaffSchema,
  updateStaffRoleSchema,
} from "./settings";

interface FakeUserRow {
  id: number;
  username: string;
  passwordHash: string;
  role: "owner" | "cashier";
  active: 0 | 1;
  createdAt: string;
}

function createFakeUsersDb(initial: FakeUserRow[]): BetterSqlite3.Database {
  let rows = initial.map((r) => ({ ...r }));
  let nextId = Math.max(0, ...rows.map((r) => r.id)) + 1;

  return {
    prepare: vi.fn((sql: string) => ({
      all: vi.fn(() => {
        if (sql.includes("FROM users")) {
          return rows.map((r) => ({
            id: r.id,
            username: r.username,
            role: r.role,
            active: r.active,
            createdAt: r.createdAt,
          }));
        }
        return [];
      }),
      get: vi.fn((arg?: unknown) => {
        if (sql.includes("COUNT(*)") && sql.includes("role = 'owner'")) {
          const total = rows.filter((r) => r.role === "owner" && r.active === 1).length;
          return { total };
        }
        if (sql.includes("WHERE id = ?")) {
          return rows.find((r) => r.id === Number(arg));
        }
        if (sql.includes("LOWER(username) = LOWER(?)")) {
          const target = String(arg).toLowerCase();
          return rows.find((r) => r.username.toLowerCase() === target);
        }
        return undefined;
      }),
      run: vi.fn((...args: unknown[]) => {
        if (sql.includes("INSERT INTO users")) {
          const [username, passwordHash, role, active, createdAt] = args as [
            string,
            string,
            "owner" | "cashier",
            0 | 1,
            string,
          ];
          const id = nextId++;
          rows.push({ id, username, passwordHash, role, active, createdAt });
          return { changes: 1, lastInsertRowid: id };
        }
        if (sql.includes("SET active = ? WHERE id = ?")) {
          const [active, id] = args as [0 | 1, number];
          rows = rows.map((r) => (r.id === id ? { ...r, active } : r));
          return { changes: 1 };
        }
        if (sql.includes("SET role = ? WHERE id = ?")) {
          const [role, id] = args as ["owner" | "cashier", number];
          rows = rows.map((r) => (r.id === id ? { ...r, role } : r));
          return { changes: 1 };
        }
        if (sql.includes("SET password_hash = ? WHERE id = ?")) {
          const [passwordHash, id] = args as [string, number];
          rows = rows.map((r) => (r.id === id ? { ...r, passwordHash } : r));
          return { changes: 1 };
        }
        return { changes: 0 };
      }),
    })),
  } as unknown as BetterSqlite3.Database;
}

const ownerSession: Session = { userId: 1, username: "admin", role: "owner" };
const cashierSession: Session = { userId: 2, username: "clerk", role: "cashier" };

describe("RBAC & Staff Management", () => {
  it("RBAC-1: blocks cashier from owner-only handlers with FORBIDDEN", async () => {
    const db = createFakeUsersDb([
      {
        id: 1,
        username: "admin",
        passwordHash: "hash",
        role: "owner",
        active: 1,
        createdAt: "2026-01-01 09:00",
      },
    ]);

    const ownerOnlyFn = createHandler(
      z.void(),
      { auth: true, roles: ["owner"] },
      (_input, ctx) => ({ role: getSessionRole(ctx.session) }),
    );

    expect(await ownerOnlyFn(undefined, { db, session: null })).toEqual({
      ok: false,
      error: { code: "UNAUTHENTICATED", message: "Please sign in." },
    });

    expect(await ownerOnlyFn(undefined, { db, session: cashierSession })).toEqual({
      ok: false,
      error: { code: "FORBIDDEN", message: "Owner permission is required for this action." },
    });

    expect(await ownerOnlyFn(undefined, { db, session: ownerSession })).toEqual({
      ok: true,
      data: { role: "owner" },
    });
  });

  it("RBAC-2: creates staff, updates roles, resets password, and protects the last active owner", async () => {
    const db = createFakeUsersDb([
      {
        id: 1,
        username: "admin",
        passwordHash: "hash1",
        role: "owner",
        active: 1,
        createdAt: "2026-01-01 09:00",
      },
    ]);
    const handlers = buildSettingsHandlers();

    const createFn = createHandler(createStaffSchema, { auth: true, roles: ["owner"] }, handlers.createStaff);
    const toggleFn = createHandler(toggleStaffSchema, { auth: true, roles: ["owner"] }, handlers.toggleActive);
    const updateRoleFn = createHandler(updateStaffRoleSchema, { auth: true, roles: ["owner"] }, handlers.updateRole);
    const resetPwdFn = createHandler(resetStaffPasswordSchema, { auth: true, roles: ["owner"] }, handlers.resetPassword);

    // Cannot demote or disable the last active owner
    const demoteLastOwner = await updateRoleFn({ id: 1, role: "cashier" }, { db, session: ownerSession });
    expect(demoteLastOwner.ok).toBe(false);
    if (!demoteLastOwner.ok) expect(demoteLastOwner.error.code).toBe("RULE");

    const disableSelf = await toggleFn({ id: 1 }, { db, session: ownerSession });
    expect(disableSelf.ok).toBe(false);
    if (!disableSelf.ok) expect(disableSelf.error.code).toBe("RULE");

    // Create a desk clerk
    const created = await createFn(
      { username: "ram_clerk", password: "password123", role: "cashier" },
      { db, session: ownerSession },
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.data.role).toBe("cashier");

    // Promote desk clerk to owner, reset password, and disable
    const promoted = await updateRoleFn({ id: created.data.id, role: "owner" }, { db, session: ownerSession });
    expect(promoted).toEqual({
      ok: true,
      data: { id: created.data.id, username: "ram_clerk", role: "owner", active: true },
    });

    const reset = await resetPwdFn(
      { id: created.data.id, password: "newpassword99" },
      { db, session: ownerSession },
    );
    expect(reset).toEqual({ ok: true, data: { updated: true } });

    const disabled = await toggleFn({ id: created.data.id }, { db, session: ownerSession });
    expect(disabled).toEqual({
      ok: true,
      data: { id: created.data.id, username: "ram_clerk", role: "owner", active: false },
    });
  });
});
