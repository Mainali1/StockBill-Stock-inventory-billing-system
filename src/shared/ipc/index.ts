import type { AuthChannels } from "./auth";
import type { CustomersChannels } from "./customers";
import type { ExpensesChannels } from "./expenses";
import type { InventoryChannels } from "./inventory";
import type { ReportsChannels } from "./reports";
import type { SalesChannels } from "./sales";
import type { SettingsChannels } from "./settings";
import type { ShiftsChannels } from "./shifts";
import type { SuppliersChannels } from "./suppliers";
import type { UpdaterChannels } from "./updater";

export type IpcChannels = AuthChannels &
  InventoryChannels &
  SuppliersChannels &
  CustomersChannels &
  SalesChannels &
  ReportsChannels &
  SettingsChannels &
  ExpensesChannels &
  ShiftsChannels &
  UpdaterChannels;

export type ChannelName = keyof IpcChannels;

export type {
  ApiError,
  ApiResult,
  ErrorCode,
  InvoiceStatus,
  ProductStatus,
} from "./common";
