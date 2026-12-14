import type BetterSqlite3 from "better-sqlite3";
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import type { ZodError, ZodType } from "zod";
import type { ChannelName } from "@shared/ipc";
import type { UserRole } from "@shared/ipc/auth";
import type { ApiResult, ErrorCode } from "@shared/ipc/common";
import type { SyncDomain } from "@shared/ipc/sync";
import { DomainError } from "../domain/errors";
import { getSession, getSessionRole, type Session } from "../session";

export interface HandlerContext {
  db: BetterSqlite3.Database;
  session: Session | null;
  setSession?: (session: Session) => void;
  clearSession?: () => void;
  terminalName?: string;
}

export interface MutationNotification {
  channel: ChannelName;
  domains: SyncDomain[];
  actor: string | null;
  terminalName: string;
}

export type RemoteDispatcher = (
  channel: ChannelName,
  rawInput: unknown,
) => Promise<ApiResult<unknown>> | null;

export type MutationObserver = (notification: MutationNotification) => void;

const LOCAL_ONLY_CHANNELS = new Set<ChannelName>([
  "app:getVersion",
  "window:getMode",
  "window:setMode",
  "language:get",
  "language:set",
  "sync:getConfig",
  "sync:saveConfig",
  "sync:regenerateKey",
  "sync:testConnection",
  "sync:getStatus",
  "sync:triggerSync",
  "backup:chooseDirectory",
  "pdf:saveCurrent",
]);

export function isLocalOnlyChannel(channel: ChannelName): boolean {
  return LOCAL_ONLY_CHANNELS.has(channel);
}

const MUTATION_DOMAINS: Partial<Record<ChannelName, SyncDomain[]>> = {
  "auth:setup": ["settings", "staff"],
  "inventory:save": ["inventory", "audit"],
  "inventory:delete": ["inventory", "audit"],
  "inventory:adjustStock": ["inventory", "audit"],
  "inventory:applyStocktake": ["inventory", "audit"],
  "inventory:importCsv": ["inventory", "suppliers", "audit"],
  "suppliers:save": ["suppliers", "audit"],
  "suppliers:delete": ["suppliers", "audit"],
  "suppliers:setProducts": ["suppliers", "inventory", "audit"],
  "invoices:create": ["suppliers", "inventory", "audit"],
  "payments:record": ["suppliers", "audit"],
  "po:create": ["suppliers", "audit"],
  "po:updateStatus": ["suppliers", "audit"],
  "po:convertToInvoice": ["suppliers", "inventory", "audit"],
  "customers:save": ["customers", "audit"],
  "customers:delete": ["customers", "audit"],
  "customers:recordPayment": ["customers", "audit"],
  "sales:save": ["sales", "inventory", "customers", "shifts", "audit"],
  "sales:update": ["sales", "inventory", "customers", "shifts", "audit"],
  "sales:delete": ["sales", "inventory", "customers", "shifts", "audit"],
  "sales:createReturn": ["sales", "inventory", "customers", "shifts", "audit"],
  "sales:voidBill": ["sales", "inventory", "customers", "shifts", "audit"],
  "settings:save": ["settings", "audit"],
  "staff:create": ["staff", "audit"],
  "staff:toggleActive": ["staff", "audit"],
  "staff:updateRole": ["staff", "audit"],
  "staff:resetPassword": ["staff", "audit"],
  "backup:import": ["all"],
  "backup:resetDemo": ["all"],
  "backup:restoreAuto": ["all"],
  "expenses:save": ["expenses", "shifts", "audit"],
  "expenses:delete": ["expenses", "shifts", "audit"],
  "shifts:open": ["shifts", "audit"],
  "shifts:close": ["shifts", "audit"],
};

export function getMutationDomains(channel: ChannelName): SyncDomain[] | null {
  return MUTATION_DOMAINS[channel] ?? null;
}

let database: BetterSqlite3.Database | null = null;
let remoteDispatcher: RemoteDispatcher | null = null;
let mutationObserver: MutationObserver | null = null;

/** The registered database, set once by `registerAllHandlers` or updated on restore. */
export function setDatabase(db: BetterSqlite3.Database): void {
  database = db;
}

export function getDatabase(): BetterSqlite3.Database | null {
  return database;
}

export function setRemoteDispatcher(dispatcher: RemoteDispatcher | null): void {
  remoteDispatcher = dispatcher;
}

export function setMutationObserver(observer: MutationObserver | null): void {
  mutationObserver = observer;
}

const registeredChannels = new Set<string>();
const channelDispatchers = new Map<
  ChannelName,
  (rawInput: unknown, ctx: HandlerContext) => Promise<ApiResult<unknown>>
>();

/** Channel names that already have a real handler. */
export function getRegisteredChannels(): ReadonlySet<string> {
  return registeredChannels;
}

/** Invoke a registered handler directly (used by LAN Sync Host for remote terminals). */
export async function dispatchRegisteredChannel(
  channel: ChannelName,
  rawInput: unknown,
  ctx: HandlerContext,
): Promise<ApiResult<unknown>> {
  const fn = channelDispatchers.get(channel);
  if (!fn) {
    return {
      ok: false,
      error: { code: "RULE", message: "This feature is not built yet." },
    };
  }
  const result = await fn(rawInput, ctx);
  if (result.ok) {
    const domains = getMutationDomains(channel);
    if (domains && mutationObserver) {
      mutationObserver({
        channel,
        domains,
        actor: ctx.session?.username ?? null,
        terminalName: ctx.terminalName ?? "Host PC",
      });
    }
  }
  return result;
}

function validationError(error: ZodError): ApiResult<never> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join(".") : "_";
    if (!(key in fields)) {
      fields[key] = issue.message;
    }
  }
  return {
    ok: false,
    error: {
      code: "VALIDATION" satisfies ErrorCode,
      message: "Please check the highlighted fields.",
      fields,
    },
  };
}

export interface HandlerOptions {
  auth: boolean;
  roles?: readonly UserRole[];
}

/**
 * Builds the asynchronous function that every handler shares: validate input,
 * check the session and optional role when required, call the feature function and turn thrown
 * errors into results. Exported for tests that do not need Electron.
 */
export function createHandler<In, Out>(
  schema: ZodType<In>,
  options: HandlerOptions,
  fn: (input: In, ctx: HandlerContext) => Out | Promise<Out>,
): (rawInput: unknown, ctx: HandlerContext) => Promise<ApiResult<Out>> {
  return async (rawInput, ctx) => {
    const parsed = schema.safeParse(rawInput);
    if (!parsed.success) {
      return validationError(parsed.error);
    }

    if (options.auth && ctx.session === null) {
      return { ok: false, error: { code: "UNAUTHENTICATED", message: "Please sign in." } };
    }

    if (options.roles && ctx.session !== null) {
      const role = getSessionRole(ctx.session);
      if (!options.roles.includes(role)) {
        return {
          ok: false,
          error: {
            code: "FORBIDDEN",
            message: "Owner permission is required for this action.",
          },
        };
      }
    }

    try {
      const data = await fn(parsed.data, ctx);
      return { ok: true, data };
    } catch (error) {
      if (error instanceof DomainError) {
        return {
          ok: false,
          error: { code: error.code, message: error.message, fields: error.fields },
        };
      }
      console.error(error);
      return {
        ok: false,
        error: { code: "INTERNAL", message: "Something went wrong. Please try again." },
      };
    }
  };
}

/** Registers a handler with `ipcMain` under the given channel name. */
export function handle<In, Out>(
  channel: ChannelName,
  schema: ZodType<In>,
  options: HandlerOptions,
  fn: (input: In, ctx: HandlerContext) => Out | Promise<Out>,
): void {
  const handler = createHandler(schema, options, fn);

  registeredChannels.add(channel);
  channelDispatchers.set(
    channel,
    handler as (rawInput: unknown, ctx: HandlerContext) => Promise<ApiResult<unknown>>,
  );

  ipcMain.handle(channel, async (_event: IpcMainInvokeEvent, rawInput: unknown) => {
    if (!isLocalOnlyChannel(channel) && remoteDispatcher) {
      const delegated = remoteDispatcher(channel, rawInput);
      if (delegated !== null) {
        return delegated;
      }
    }

    if (database === null) {
      console.error(`No database registered before handling ${channel}.`);
      return {
        ok: false,
        error: { code: "INTERNAL", message: "Something went wrong. Please try again." },
      } satisfies ApiResult<never>;
    }

    const session = getSession();
    const result = await handler(rawInput, { db: database, session });
    if (result.ok) {
      const domains = getMutationDomains(channel);
      if (domains && mutationObserver) {
        mutationObserver({
          channel,
          domains,
          actor: session?.username ?? null,
          terminalName: "Host PC",
        });
      }
    }
    return result;
  });
}
