import type BetterSqlite3 from "better-sqlite3";
import type { UserRole } from "@shared/ipc/auth";

export interface UserRecord {
  id: number;
  username: string;
  password_hash: string;
  role: UserRole;
  active: number;
  created_at: string;
}

export interface StaffListRow {
  id: number;
  username: string;
  role: UserRole;
  active: number;
}

export function count(db: BetterSqlite3.Database): number {
  const stmt = db.prepare<[], { total: number }>("SELECT COUNT(*) as total FROM users");
  const row = stmt.get();
  return row ? row.total : 0;
}

export function countActiveOwners(db: BetterSqlite3.Database): number {
  const stmt = db.prepare<[], { total: number }>(
    "SELECT COUNT(*) as total FROM users WHERE role = 'owner' AND active = 1",
  );
  const row = stmt.get();
  return row ? row.total : 0;
}

export function findByUsername(db: BetterSqlite3.Database, username: string): UserRecord | null {
  const stmt = db.prepare<[string], UserRecord>(
    "SELECT id, username, password_hash, role, active, created_at FROM users WHERE LOWER(username) = LOWER(?)",
  );
  return stmt.get(username) ?? null;
}

export function findById(db: BetterSqlite3.Database, id: number): UserRecord | null {
  const stmt = db.prepare<[number], UserRecord>(
    "SELECT id, username, password_hash, role, active, created_at FROM users WHERE id = ?",
  );
  return stmt.get(id) ?? null;
}

export function list(db: BetterSqlite3.Database): StaffListRow[] {
  const stmt = db.prepare<[], StaffListRow>(
    "SELECT id, username, role, active FROM users ORDER BY id ASC",
  );
  return stmt.all();
}

export function insert(
  db: BetterSqlite3.Database,
  user: { username: string; passwordHash: string; role?: UserRole; createdAt: string },
): number {
  const stmt = db.prepare<[string, string, UserRole, number, string]>(
    "INSERT INTO users (username, password_hash, role, active, created_at) VALUES (?, ?, ?, ?, ?)",
  );
  const info = stmt.run(user.username, user.passwordHash, user.role ?? "owner", 1, user.createdAt);
  return Number(info.lastInsertRowid);
}

export function setActive(db: BetterSqlite3.Database, id: number, active: boolean): void {
  const stmt = db.prepare<[number, number]>("UPDATE users SET active = ? WHERE id = ?");
  stmt.run(active ? 1 : 0, id);
}

export function setRole(db: BetterSqlite3.Database, id: number, role: UserRole): void {
  const stmt = db.prepare<[UserRole, number]>("UPDATE users SET role = ? WHERE id = ?");
  stmt.run(role, id);
}

export function setPasswordHash(
  db: BetterSqlite3.Database,
  id: number,
  passwordHash: string,
): void {
  const stmt = db.prepare<[string, number]>("UPDATE users SET password_hash = ? WHERE id = ?");
  stmt.run(passwordHash, id);
}
