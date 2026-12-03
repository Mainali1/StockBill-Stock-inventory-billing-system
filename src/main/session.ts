import type { UserRole } from "@shared/ipc/auth";

export interface Session {
  userId: number;
  username: string;
  role?: UserRole;
}

let currentSession: Session | null = null;

export function getSession(): Session | null {
  return currentSession;
}

export function getSessionRole(session: Session | null): UserRole {
  return session?.role ?? "owner";
}

export function setSession(session: Session): void {
  currentSession = session;
}

export function clearSession(): void {
  currentSession = null;
}
