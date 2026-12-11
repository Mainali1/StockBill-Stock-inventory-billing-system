import type { ChannelName } from "./index";

export const CHANNELS = [
  "app:getVersion",
  "auth:status",
  "auth:setup",
  "auth:login",
  "auth:logout",
  "inventory:list",
  "inventory:alertSummary",
  "inventory:categories",
  "inventory:save",
  "inventory:delete",
  "inventory:adjustStock",
  "inventory:adjustments",
  "inventory:movements",
  "inventory:importCsv",
  "suppliers:listActive",
  "suppliers:productOptions",
  "suppliers:list",
  "suppliers:get",
  "suppliers:save",
  "suppliers:delete",
  "suppliers:setProducts",
  "invoices:create",
  "payments:record",
  "customers:listActive",
  "customers:list",
  "customers:get",
  "customers:save",
  "customers:delete",
  "customers:recordPayment",
  "sales:picker",
  "sales:save",
  "sales:day",
  "sales:update",
  "sales:delete",
  "sales:getBill",
  "sales:createReturn",
  "dashboard:get",
  "dashboard:getLowStock",
  "reports:get",
  "reports:exportCsv",
  "settings:get",
  "settings:save",
  "language:get",
  "language:set",
  "window:getMode",
  "window:setMode",
  "staff:list",
  "staff:create",
  "staff:toggleActive",
  "staff:updateRole",
  "staff:resetPassword",
  "backup:export",
  "backup:import",
  "backup:resetDemo",
  "backup:getAutoConfig",
  "backup:saveAutoConfig",
  "backup:chooseDirectory",
  "backup:runNow",
  "backup:restoreAuto",
  "audit:list",
  "expenses:list",
  "expenses:save",
  "expenses:delete",
  "shifts:current",
  "shifts:open",
  "shifts:close",
  "shifts:history",
  "updater:getState",
  "updater:saveConfig",
  "updater:check",
  "updater:download",
  "updater:install",
  "sync:getConfig",
  "sync:saveConfig",
  "sync:regenerateKey",
  "sync:testConnection",
  "sync:getStatus",
  "sync:triggerSync",
] as const satisfies readonly ChannelName[];

type Assert<T extends true> = T;

/**
 * Compile-time guarantee that the runtime list and the contract never drift.
 * If a channel is added to `IpcChannels` but not here (or the other way round)
 * this type resolves to `Assert<false>` and the typecheck fails.
 */
export type ChannelsMatchContract = Assert<
  ChannelName extends (typeof CHANNELS)[number]
    ? (typeof CHANNELS)[number] extends ChannelName
      ? true
      : false
    : false
>;
