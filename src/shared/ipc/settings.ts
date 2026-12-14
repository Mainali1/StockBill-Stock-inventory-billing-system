import type { UserRole } from "./auth";

export type NumberLocale = "en-IN" | "en-US";

export interface ShopSettingsDto {
  shopName: string;
  address: string;
  phone: string;
  panVatNo: string;
  defaultTaxRate: number;
  receiptFooter: string;
  paymentQrLabel?: string;
  paymentQrDataUrl?: string | null;
  currencySymbol?: string;
  numberLocale?: NumberLocale;
  taxLabel?: string;
  taxIdLabel?: string;
}

export interface StaffUserDto {
  id: number;
  username: string;
  role: UserRole;
  active: boolean;
}

export type AutoBackupSchedule = "daily" | "on_close" | "both";

export interface AutoBackupConfigDto {
  enabled: boolean;
  directory: string;
  schedule: AutoBackupSchedule;
  retentionCount: number;
}

export interface AutoBackupFileDto {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

export interface AutoBackupStateDto {
  config: AutoBackupConfigDto;
  lastBackupAt: string | null;
  lastBackupFile: string | null;
  lastStatus: "NEVER" | "OK" | "ERROR";
  lastError: string | null;
  files: AutoBackupFileDto[];
}

export interface AuditLogDto {
  id: number;
  actorUsername: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  createdAt: string;
}

export type WindowMode = "windowed" | "bordered" | "borderless";

export type AppLanguage = "en" | "ne";

export interface SettingsChannels {
  "settings:get": { in: void; out: ShopSettingsDto };
  "settings:save": { in: ShopSettingsDto; out: ShopSettingsDto };
  "language:get": { in: void; out: { language: AppLanguage } };
  "language:set": { in: { language: AppLanguage }; out: { language: AppLanguage } };
  "window:getMode": { in: void; out: { mode: WindowMode } };
  "window:setMode": { in: { mode: WindowMode }; out: { mode: WindowMode } };
  "staff:list": { in: void; out: StaffUserDto[] };
  "staff:create": {
    in: { username: string; password: string; role: UserRole };
    out: StaffUserDto;
  };
  "staff:toggleActive": { in: { id: number }; out: StaffUserDto };
  "staff:updateRole": { in: { id: number; role: UserRole }; out: StaffUserDto };
  "staff:resetPassword": { in: { id: number; password: string }; out: { updated: boolean } };
  "backup:export": { in: void; out: { filename: string; content: string } };
  "backup:import": { in: { content: string }; out: { restored: boolean } };
  "backup:resetDemo": { in: void; out: { reset: boolean } };
  "backup:getAutoConfig": { in: void; out: AutoBackupStateDto };
  "backup:saveAutoConfig": { in: AutoBackupConfigDto; out: AutoBackupStateDto };
  "backup:chooseDirectory": { in: void; out: { canceled: boolean; directory: string | null } };
  "backup:runNow": { in: void; out: AutoBackupStateDto };
  "backup:restoreAuto": { in: { filename: string }; out: AutoBackupStateDto };
  "audit:list": {
    in: { limit?: number; entityType?: string; actor?: string } | void;
    out: AuditLogDto[];
  };
  "pdf:saveCurrent": {
    in: { defaultFilename: string; landscape?: boolean; pageSize?: "A4" | "A5" };
    out: { canceled: boolean; filePath: string | null; webFallback?: boolean };
  };
}
