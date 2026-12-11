import type { ApiResult, ErrorCode } from "@shared/ipc/common";
import type { SyncEventDto } from "@shared/ipc/sync";
import { refreshStoreFromStorage } from "./mock/store";
import {
  emitMockMutation,
  MOCK_MUTATION_DOMAINS,
  subscribeMockSyncEvents,
} from "./mock/sync";

export type MockHandler = (payload: unknown) => unknown | Promise<unknown>;
export type MockModule = Record<string, MockHandler>;

type MockState = "setup" | "login" | "signedin";

const NOT_BUILT: ApiResult<never> = {
  ok: false,
  error: { code: "RULE", message: "This feature is not built yet." },
};

function currentState(): MockState {
  if (typeof window === "undefined") {
    return "signedin";
  }
  const value = new URLSearchParams(window.location.search).get("state");
  if (value === "setup" || value === "login" || value === "signedin") {
    return value;
  }
  return "signedin";
}

function statusFor(state: MockState) {
  if (state === "setup") {
    return { hasUser: false, signedIn: false, username: null, shopName: null };
  }
  if (state === "login") {
    return { hasUser: true, signedIn: false, username: null, shopName: "Demo Mart" };
  }
  return { hasUser: true, signedIn: true, username: "admin", shopName: "Demo Mart" };
}

function builtInHandlers(): MockModule {
  return {
    "app:getVersion": () => ({ version: "0.0.0" }),
    "auth:status": () => statusFor(currentState()),
  };
}

/** Later phases drop a file in `src/renderer/dev/mock/` that default-exports handlers. */
const mockModules = import.meta.glob<{ default: MockModule }>(["./mock/*.ts", "!./mock/*.test.ts"], {
  eager: true,
});

function collectHandlers(): MockModule {
  const handlers: MockModule = builtInHandlers();
  for (const module of Object.values(mockModules)) {
    Object.assign(handlers, module.default ?? {});
  }
  return handlers;
}

async function mockInvoke(channel: string, payload: unknown): Promise<ApiResult<unknown>> {
  refreshStoreFromStorage();
  const handler = collectHandlers()[channel];
  if (handler === undefined) {
    return NOT_BUILT;
  }
  try {
    const data = await handler(payload);
    const domains = MOCK_MUTATION_DOMAINS[channel];
    if (domains) {
      emitMockMutation(channel, domains);
    }
    return { ok: true, data };
  } catch (err) {
    if (err && typeof err === "object" && "message" in err && typeof err.message === "string") {
      const code: ErrorCode =
        "code" in err && typeof err.code === "string"
          ? (err.code as ErrorCode)
          : "RULE";
      const fields =
        "fields" in err && err.fields && typeof err.fields === "object"
          ? (err.fields as Record<string, string>)
          : undefined;
      return {
        ok: false,
        error: { code, message: err.message, fields },
      };
    }
    return {
      ok: false,
      error: { code: "INTERNAL", message: "Something went wrong. Please try again." },
    };
  }
}

/**
 * Installs an in-memory + multi-tab synced stand-in for `window.api` when the
 * app runs in a plain browser (`npm run dev:web`).
 */
export function installMockApi(): void {
  if (typeof window === "undefined" || window.api) {
    return;
  }
  window.addEventListener("storage", (ev) => {
    if (ev.key === "stockbill_web_store_v1") {
      refreshStoreFromStorage();
    }
  });
  window.api = {
    invoke: mockInvoke,
    onSyncEvent: (listener: (event: SyncEventDto) => void) =>
      subscribeMockSyncEvents((event) => {
        refreshStoreFromStorage();
        listener(event);
      }),
  } as unknown as Window["api"];
}
