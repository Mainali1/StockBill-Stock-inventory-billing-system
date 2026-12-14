import type BetterSqlite3 from "better-sqlite3";
import { z } from "zod";
import type { NumberLocale, ShopSettingsDto, StaffUserDto } from "@shared/ipc/settings";
import { hashPassword } from "../auth/password";
import * as settingsRepo from "../db/repositories/settings";
import * as usersRepo from "../db/repositories/users";
import { recordAuditSafe } from "../db/repositories/audit";
import { nowDbDateTime } from "../domain/dates";
import { DomainError } from "../domain/errors";
import { setMoneyFormatConfig } from "../domain/money";
import { handle, type HandlerContext } from "./handle";

const DATA_URL_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i;

export const saveSettingsSchema = z.object({
  shopName: z.string().trim().min(1, "Shop name is required.").max(120),
  address: z.string().max(240),
  phone: z.string().max(40),
  panVatNo: z.string().max(40),
  defaultTaxRate: z.number().min(0).max(100),
  receiptFooter: z.string().max(240),
  paymentQrLabel: z.string().max(80).optional(),
  paymentQrDataUrl: z
    .string()
    .max(700_000, "Payment QR image is too large (max 500 KB).")
    .refine(
      (val) => val === "" || DATA_URL_IMAGE_RE.test(val),
      "Upload a valid PNG, JPEG, or WebP QR image.",
    )
    .nullable()
    .optional(),
  currencySymbol: z.string().trim().min(1, "Currency symbol is required.").max(10).optional(),
  numberLocale: z.enum(["en-IN", "en-US"]).optional(),
  taxLabel: z.string().trim().min(1, "Tax label is required.").max(20).optional(),
  taxIdLabel: z.string().trim().min(1, "Tax ID label is required.").max(30).optional(),
});

export const createStaffSchema = z.object({
  username: z.string().trim().min(1, "Username is required.").max(60),
  password: z.string().min(8, "Password must be at least 8 characters.").max(128),
  role: z.enum(["owner", "cashier"]),
});

export const toggleStaffSchema = z.object({
  id: z.number().int().positive(),
});

export const updateStaffRoleSchema = z.object({
  id: z.number().int().positive(),
  role: z.enum(["owner", "cashier"]),
});

export const resetStaffPasswordSchema = z.object({
  id: z.number().int().positive(),
  password: z.string().min(8, "Password must be at least 8 characters.").max(128),
});

function readShopSettings(db: BetterSqlite3.Database): ShopSettingsDto {
  const rawTax = settingsRepo.get(db, "default_tax_rate");
  const taxRaw = Number(rawTax ?? "18");
  const rawQr = settingsRepo.get(db, "payment_qr_data_url");
  const rawLocale = settingsRepo.get(db, "number_locale");
  const numberLocale: NumberLocale = rawLocale === "en-US" ? "en-US" : "en-IN";
  const currencySymbol = settingsRepo.get(db, "currency_symbol")?.trim() || "₹";
  const taxLabel = settingsRepo.get(db, "tax_label")?.trim() || "GST";
  const taxIdLabel = settingsRepo.get(db, "tax_id_label")?.trim() || "GSTIN";
  setMoneyFormatConfig({
    currencySymbol,
    numberLocale,
    taxLabel,
    taxIdLabel,
  });
  return {
    shopName: settingsRepo.get(db, "shop_name") ?? "",
    address: settingsRepo.get(db, "shop_address") ?? "",
    phone: settingsRepo.get(db, "shop_phone") ?? "",
    panVatNo: settingsRepo.get(db, "shop_pan_vat") ?? "",
    defaultTaxRate: Number.isFinite(taxRaw) ? taxRaw : 18,
    receiptFooter: settingsRepo.get(db, "receipt_footer") ?? "",
    paymentQrLabel: settingsRepo.get(db, "payment_qr_label") ?? "",
    paymentQrDataUrl: rawQr && DATA_URL_IMAGE_RE.test(rawQr) ? rawQr : null,
    currencySymbol,
    numberLocale,
    taxLabel,
    taxIdLabel,
  };
}

function toStaffDto(row: usersRepo.StaffListRow): StaffUserDto {
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    active: row.active === 1,
  };
}

export function buildSettingsHandlers() {
  return {
    getSettings: (_input: void, ctx: HandlerContext): ShopSettingsDto => {
      return readShopSettings(ctx.db);
    },

    saveSettings: (input: z.infer<typeof saveSettingsSchema>, ctx: HandlerContext): ShopSettingsDto => {
      ctx.db.transaction(() => {
        settingsRepo.set(ctx.db, "shop_name", input.shopName.trim());
        settingsRepo.set(ctx.db, "shop_address", input.address.trim());
        settingsRepo.set(ctx.db, "shop_phone", input.phone.trim());
        settingsRepo.set(ctx.db, "shop_pan_vat", input.panVatNo.trim());
        settingsRepo.set(ctx.db, "default_tax_rate", String(input.defaultTaxRate));
        settingsRepo.set(ctx.db, "receipt_footer", input.receiptFooter.trim());
        if (input.paymentQrLabel !== undefined) {
          settingsRepo.set(ctx.db, "payment_qr_label", input.paymentQrLabel.trim());
        }
        if (input.paymentQrDataUrl !== undefined) {
          settingsRepo.set(ctx.db, "payment_qr_data_url", input.paymentQrDataUrl ?? "");
        }
        if (input.currencySymbol !== undefined) {
          settingsRepo.set(ctx.db, "currency_symbol", input.currencySymbol.trim());
        }
        if (input.numberLocale !== undefined) {
          settingsRepo.set(ctx.db, "number_locale", input.numberLocale);
        }
        if (input.taxLabel !== undefined) {
          settingsRepo.set(ctx.db, "tax_label", input.taxLabel.trim());
        }
        if (input.taxIdLabel !== undefined) {
          settingsRepo.set(ctx.db, "tax_id_label", input.taxIdLabel.trim());
        }
      })();
      recordAuditSafe(ctx.db, ctx.session, {
        action: "SETTINGS_UPDATED",
        entityType: "settings",
        summary: `Updated shop profile (${input.shopName.trim()})`,
      });
      return readShopSettings(ctx.db);
    },

    listStaff: (_input: void, ctx: HandlerContext): StaffUserDto[] => {
      return usersRepo.list(ctx.db).map(toStaffDto);
    },

    createStaff: async (
      input: z.infer<typeof createStaffSchema>,
      ctx: HandlerContext,
    ): Promise<StaffUserDto> => {
      const username = input.username.trim();
      if (usersRepo.findByUsername(ctx.db, username)) {
        throw new DomainError("CONFLICT", "That username already exists.", {
          username: "That username already exists.",
        });
      }
      const passwordHash = await hashPassword(input.password);
      const id = usersRepo.insert(ctx.db, {
        username,
        passwordHash,
        role: input.role,
        createdAt: nowDbDateTime(),
      });
      recordAuditSafe(ctx.db, ctx.session, {
        action: "STAFF_CREATED",
        entityType: "staff",
        entityId: id,
        summary: `Created staff account '${username}' (${input.role})`,
      });
      return {
        id,
        username,
        role: input.role,
        active: true,
      };
    },

    toggleActive: (input: z.infer<typeof toggleStaffSchema>, ctx: HandlerContext): StaffUserDto => {
      const target = usersRepo.findById(ctx.db, input.id);
      if (!target) {
        throw new DomainError("NOT_FOUND", "Staff account not found.");
      }
      if (ctx.session?.userId === target.id && target.active === 1) {
        throw new DomainError("RULE", "You cannot disable your own active session account.");
      }
      if (target.role === "owner" && target.active === 1 && usersRepo.countActiveOwners(ctx.db) <= 1) {
        throw new DomainError("RULE", "At least one active owner account is required.");
      }
      const nextActive = target.active !== 1;
      usersRepo.setActive(ctx.db, target.id, nextActive);
      recordAuditSafe(ctx.db, ctx.session, {
        action: nextActive ? "STAFF_ENABLED" : "STAFF_DISABLED",
        entityType: "staff",
        entityId: target.id,
        summary: `${nextActive ? "Enabled" : "Disabled"} account '${target.username}'`,
      });
      return {
        id: target.id,
        username: target.username,
        role: target.role,
        active: nextActive,
      };
    },

    updateRole: (
      input: z.infer<typeof updateStaffRoleSchema>,
      ctx: HandlerContext,
    ): StaffUserDto => {
      const target = usersRepo.findById(ctx.db, input.id);
      if (!target) {
        throw new DomainError("NOT_FOUND", "Staff account not found.");
      }
      if (
        target.role === "owner" &&
        input.role !== "owner" &&
        target.active === 1 &&
        usersRepo.countActiveOwners(ctx.db) <= 1
      ) {
        throw new DomainError("RULE", "At least one active owner account is required.");
      }
      usersRepo.setRole(ctx.db, target.id, input.role);
      recordAuditSafe(ctx.db, ctx.session, {
        action: "STAFF_ROLE_UPDATED",
        entityType: "staff",
        entityId: target.id,
        summary: `Changed '${target.username}' role to ${input.role}`,
      });
      return {
        id: target.id,
        username: target.username,
        role: input.role,
        active: target.active === 1,
      };
    },

    resetPassword: async (
      input: z.infer<typeof resetStaffPasswordSchema>,
      ctx: HandlerContext,
    ): Promise<{ updated: boolean }> => {
      const target = usersRepo.findById(ctx.db, input.id);
      if (!target) {
        throw new DomainError("NOT_FOUND", "Staff account not found.");
      }
      const hash = await hashPassword(input.password);
      usersRepo.setPasswordHash(ctx.db, target.id, hash);
      recordAuditSafe(ctx.db, ctx.session, {
        action: "STAFF_PASSWORD_RESET",
        entityType: "staff",
        entityId: target.id,
        summary: `Reset password for '${target.username}'`,
      });
      return { updated: true };
    },
  };
}

/** Registers shop settings and owner-only staff management IPC handlers. */
export function register(_db: BetterSqlite3.Database): void {
  const handlers = buildSettingsHandlers();

  handle("settings:get", z.void(), { auth: true }, handlers.getSettings);
  handle("settings:save", saveSettingsSchema, { auth: true, roles: ["owner"] }, handlers.saveSettings);
  handle("staff:list", z.void(), { auth: true, roles: ["owner"] }, handlers.listStaff);
  handle("staff:create", createStaffSchema, { auth: true, roles: ["owner"] }, handlers.createStaff);
  handle(
    "staff:toggleActive",
    toggleStaffSchema,
    { auth: true, roles: ["owner"] },
    handlers.toggleActive,
  );
  handle(
    "staff:updateRole",
    updateStaffRoleSchema,
    { auth: true, roles: ["owner"] },
    handlers.updateRole,
  );
  handle(
    "staff:resetPassword",
    resetStaffPasswordSchema,
    { auth: true, roles: ["owner"] },
    handlers.resetPassword,
  );
}
