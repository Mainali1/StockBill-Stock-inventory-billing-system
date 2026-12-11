import type { UserRole } from "@shared/ipc/auth";
import type { AppLanguage } from "@shared/ipc/settings";
import type { MockModule } from "../mockApi";
import { getStore, saveStore } from "./store";
import { announceTabPresence } from "./sync";

const SESSION_KEY = "stockbill_web_tab_session_v1";

function initialMockState(): "setup" | "login" | "signedin" {
  if (typeof window === "undefined") {
    return "signedin";
  }
  const value = new URLSearchParams(window.location.search).get("state");
  if (value === "setup" || value === "login" || value === "signedin") {
    return value;
  }
  return "signedin";
}

interface SessionInfo {
  signedIn: boolean;
  username: string | null;
  role: UserRole;
}

function loadSession(): SessionInfo {
  const queryInit = initialMockState();
  if (queryInit === "setup" || queryInit === "login") {
    return { signedIn: false, username: null, role: "owner" };
  }
  if (typeof window !== "undefined") {
    try {
      const raw = window.sessionStorage.getItem(SESSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SessionInfo;
        if (typeof parsed.signedIn === "boolean") {
          return parsed;
        }
      }
    } catch {
      // ignore
    }
  }
  return { signedIn: true, username: "admin", role: "owner" };
}

function saveSession(next: SessionInfo): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
}

let session: SessionInfo = loadSession();
let failedAttempts = 0;
let lockoutUntil = 0;

export function getMockSessionRole(): UserRole {
  return session.signedIn ? session.role : "owner";
}

export function getMockSessionUsername(): string | null {
  return session.signedIn ? session.username : null;
}

export function requireOwnerRole(): void {
  if (session.signedIn && session.role !== "owner") {
    throw { code: "FORBIDDEN", message: "Owner permission is required for this action." };
  }
}

const authMock: MockModule = {
  "app:getVersion": () => ({ version: "1.0.0" }),

  "auth:status": () => {
    const store = getStore();
    const forceSetup = initialMockState() === "setup";
    const hasUser = forceSetup ? false : store.hasUser;
    return {
      hasUser,
      signedIn: hasUser && session.signedIn,
      username: hasUser && session.signedIn ? session.username : null,
      shopName: hasUser ? store.settings.shopName : null,
      role: session.role,
      language: store.appLanguage ?? "en",
      syncMode: store.syncConfig.mode,
    };
  },

  "auth:setup": (rawInput: unknown) => {
    const store = getStore();
    const input = rawInput as {
      shopName: string;
      username: string;
      password: string;
      confirmPassword: string;
      language?: AppLanguage;
    };
    const shopName = input.shopName.trim();
    const username = input.username.trim();
    if (!shopName || !username) {
      throw { code: "VALIDATION", message: "Shop name and username are required." };
    }
    store.settings.shopName = shopName;
    if (input.language === "en" || input.language === "ne") {
      store.appLanguage = input.language;
    }
    store.hasUser = true;
    store.users = [{ id: 1, username, password: input.password, role: "owner", active: true }];
    store.nextIds.user = 2;
    saveStore();

    session = { signedIn: true, username, role: "owner" };
    saveSession(session);
    return {
      username,
      shopName,
      role: "owner" as UserRole,
    };
  },

  "auth:login": (rawInput: unknown) => {
    const store = getStore();
    const input = rawInput as { username: string; password: string };
    const now = Date.now();
    if (lockoutUntil > now) {
      const remainingSeconds = Math.ceil((lockoutUntil - now) / 1000);
      throw {
        code: "LOCKED",
        message: `Too many failed attempts. Locked out for ${remainingSeconds} seconds.`,
      };
    }

    const user = store.users.find(
      (u) => u.username.toLowerCase() === input.username.trim().toLowerCase() && u.active,
    );
    const valid =
      user &&
      (user.password === input.password ||
        (user.username === "admin" && input.password === "admin12345"));

    if (!valid) {
      failedAttempts += 1;
      if (failedAttempts >= 5) {
        lockoutUntil = Date.now() + 30000;
        failedAttempts = 0;
        throw {
          code: "LOCKED",
          message: "Too many failed attempts. Locked out for 30 seconds.",
        };
      }
      throw { code: "UNAUTHENTICATED", message: "Invalid username or password." };
    }

    failedAttempts = 0;
    lockoutUntil = 0;
    session = { signedIn: true, username: user.username, role: user.role };
    saveSession(session);
    announceTabPresence();
    return {
      username: user.username,
      shopName: store.settings.shopName,
      role: user.role,
    };
  },

  "auth:logout": () => {
    session = { signedIn: false, username: null, role: "owner" };
    saveSession(session);
    announceTabPresence();
  },
};

export default authMock;
