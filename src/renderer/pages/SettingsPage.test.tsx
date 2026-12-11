import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ChannelName, IpcChannels } from "@shared/ipc";
import type { AutoBackupStateDto } from "@shared/ipc/settings";
import * as api from "../api";
import { ToastProvider } from "../components/Toast";
import { LanguageProvider } from "../i18n";
import { SettingsPage } from "./SettingsPage";

describe("SettingsPage automated SQLite backup UI", () => {
  let backupState: AutoBackupStateDto;

  beforeEach(() => {
    backupState = {
      config: {
        enabled: false,
        directory: "StockBill Backups",
        schedule: "both",
        retentionCount: 14,
      },
      lastBackupAt: null,
      lastBackupFile: null,
      lastStatus: "NEVER",
      lastError: null,
      files: [],
    };

    vi.spyOn(api, "call").mockImplementation(
      (<C extends ChannelName>(channel: C, payload: unknown): Promise<IpcChannels[C]["out"]> => {
        if (channel === "auth:status") {
          return Promise.resolve({
            hasUser: true,
            signedIn: true,
            username: "admin",
            role: "owner",
            shopName: "Demo Mart",
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "settings:get") {
          return Promise.resolve({
            shopName: "Demo Mart",
            address: "Main Bazaar",
            phone: "9800000000",
            panVatNo: "601234567",
            defaultTaxRate: 13,
            receiptFooter: "Thank you",
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "staff:list") {
          return Promise.resolve([
            { id: 1, username: "admin", role: "owner", active: true },
          ] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "backup:getAutoConfig") {
          return Promise.resolve(backupState as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "backup:chooseDirectory") {
          return Promise.resolve({
            canceled: false,
            directory: "/backups/stockbill",
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "backup:saveAutoConfig") {
          backupState = {
            ...backupState,
            config: payload as AutoBackupStateDto["config"],
          };
          return Promise.resolve(backupState as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "backup:runNow") {
          backupState = {
            ...backupState,
            lastBackupAt: "2026-04-06 10:15",
            lastBackupFile: "stockbill-auto-2026-04-06-101500.db",
            lastStatus: "OK",
            lastError: null,
            files: [
              {
                filename: "stockbill-auto-2026-04-06-101500.db",
                sizeBytes: 2048,
                createdAt: "2026-04-06 10:15",
              },
            ],
          };
          return Promise.resolve(backupState as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "updater:getState") {
          return Promise.resolve({
            currentVersion: "1.0.0",
            latestVersion: null,
            releaseName: null,
            releaseDate: null,
            releaseNotes: null,
            releaseUrl: null,
            downloadProgress: null,
            status: "IDLE",
            error: null,
            lastCheckedAt: null,
            canAutoInstall: false,
            config: {
              autoCheckOnLaunch: true,
              repoOwner: "Mainali1",
              repoName: "StockBill-Stock-inventory-billing-system",
            },
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "updater:check") {
          return Promise.resolve({
            currentVersion: "1.0.0",
            latestVersion: "1.2.0",
            releaseName: "StockBill v1.2.0",
            releaseDate: "2026-05-01",
            releaseNotes: "Includes commercial updater & RBAC",
            releaseUrl: "https://github.com/Mainali1/StockBill-Stock-inventory-billing-system/releases/tag/v1.2.0",
            downloadProgress: null,
            status: "AVAILABLE",
            error: null,
            lastCheckedAt: "2026-05-01 10:00",
            canAutoInstall: false,
            config: {
              autoCheckOnLaunch: true,
              repoOwner: "Mainali1",
              repoName: "StockBill-Stock-inventory-billing-system",
            },
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "staff:create") {
          const input = payload as { username: string; role: "owner" | "cashier" };
          return Promise.resolve({
            id: 2,
            username: input.username,
            role: input.role,
            active: true,
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "staff:updateRole") {
          const input = payload as { id: number; role: "owner" | "cashier" };
          return Promise.resolve({
            id: input.id,
            username: "clerk1",
            role: input.role,
            active: true,
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "staff:resetPassword") {
          return Promise.resolve({ updated: true } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "language:get") {
          return Promise.resolve({ language: "en" } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "language:set") {
          const input = payload as { language: "en" | "ne" };
          return Promise.resolve({ language: input.language } as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      }) as typeof api.call,
    );
  });

  it("BKP-7: configures directory, saves schedule, and runs an immediate backup", async () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <SettingsPage />
        </ToastProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Automated SQLite database backup")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Browse folder" }));
    await waitFor(() => {
      expect(screen.getByDisplayValue("/backups/stockbill")).toBeInTheDocument();
    });

    const enableToggle = screen.getByRole("checkbox", {
      name: "Enable automated SQLite backups",
    });
    fireEvent.click(enableToggle);

    fireEvent.click(screen.getByRole("button", { name: "Save backup schedule" }));
    await waitFor(() => {
      expect(api.call).toHaveBeenCalledWith("backup:saveAutoConfig", {
        enabled: true,
        directory: "/backups/stockbill",
        schedule: "both",
        retentionCount: 14,
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Back up now" }));
    await waitFor(() => {
      expect(screen.getAllByText("stockbill-auto-2026-04-06-101500.db").length).toBeGreaterThan(0);
    });
    expect(screen.getByText("VERIFIED")).toBeInTheDocument();
  });

  it("UPD-6: checks GitHub Releases for updates and renders update status", async () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <SettingsPage />
        </ToastProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Application updates (GitHub Releases)")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    await waitFor(() => {
      expect(screen.getByText("UPDATE AVAILABLE")).toBeInTheDocument();
      expect(screen.getByText("StockBill v1.2.0")).toBeInTheDocument();
    });
  });

  it("RBAC-3: manages staff accounts, roles, and password resets in Settings", async () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <SettingsPage />
        </ToastProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Add staff account")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText("Username"), { target: { value: "clerk1" } });
    fireEvent.change(screen.getByPlaceholderText("Password (min 8)"), { target: { value: "password123" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    await waitFor(() => {
      expect(screen.getByText("clerk1")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("Role for clerk1"), { target: { value: "owner" } });
    await waitFor(() => {
      expect(api.call).toHaveBeenCalledWith("staff:updateRole", { id: 2, role: "owner" });
    });

    const resetBtns = screen.getAllByRole("button", { name: "Reset password" });
    fireEvent.click(resetBtns[1]!);
    fireEvent.change(screen.getByLabelText("New password for clerk1"), {
      target: { value: "newsecret99" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save password" }));

    await waitFor(() => {
      expect(api.call).toHaveBeenCalledWith("staff:resetPassword", {
        id: 2,
        password: "newsecret99",
      });
    });
  });

  it("WIN-1: switches between Windowed, Bordered, and Borderless screen modes", async () => {
    const calls: { channel: string; payload: unknown }[] = [];
    const baseImpl = vi.spyOn(api, "call").mockImplementation(
      (<C extends ChannelName>(channel: C, payload: unknown): Promise<IpcChannels[C]["out"]> => {
        calls.push({ channel, payload });
        if (channel === "auth:status") {
          return Promise.resolve({
            hasUser: true,
            signedIn: true,
            username: "admin",
            role: "owner",
            shopName: "Demo Mart",
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "settings:get") {
          return Promise.resolve({
            shopName: "Demo Mart",
            address: "Main Bazaar",
            phone: "9800000000",
            panVatNo: "601234567",
            defaultTaxRate: 13,
            receiptFooter: "Thank you",
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "staff:list") {
          return Promise.resolve([
            { id: 1, username: "admin", role: "owner", active: true },
          ] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "window:getMode") {
          return Promise.resolve({ mode: "windowed" } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "window:setMode") {
          const input = payload as { mode: "windowed" | "bordered" | "borderless" };
          return Promise.resolve({ mode: input.mode } as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      }) as typeof api.call,
    );
    expect(baseImpl).toBeDefined();

    render(
      <MemoryRouter>
        <ToastProvider>
          <SettingsPage />
        </ToastProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Window & display mode")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Bordered screen/i }));
    await waitFor(() => {
      expect(api.call).toHaveBeenCalledWith("window:setMode", { mode: "bordered" });
    });

    // NavBar quick switcher switches to Borderless and reflects pressed state
    fireEvent.click(screen.getByRole("button", { name: "Borderless" }));
    await waitFor(() => {
      expect(api.call).toHaveBeenCalledWith("window:setMode", { mode: "borderless" });
      expect(screen.getByRole("button", { name: /Borderless screen/i })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });
  });

  it("LANG-1: switches interface language between English and Nepali in Settings", async () => {
    render(
      <LanguageProvider initialLanguage="en">
        <MemoryRouter>
          <ToastProvider>
            <SettingsPage />
          </ToastProvider>
        </MemoryRouter>
      </LanguageProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Language & region")).toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 1, name: "Settings & Backup" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /नेपाली \(Nepali\)/i }));
    await waitFor(() => {
      expect(api.call).toHaveBeenCalledWith("language:set", { language: "ne" });
      expect(screen.getByRole("heading", { level: 1, name: "सेटिङ तथा जगेडा" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^English/i }));
    await waitFor(() => {
      expect(api.call).toHaveBeenCalledWith("language:set", { language: "en" });
      expect(screen.getByRole("heading", { level: 1, name: "Settings & Backup" })).toBeInTheDocument();
    });
  });

  it("SYNC-4: configures Host Shop Server and Client Terminal sync settings in Settings", async () => {
    vi.spyOn(api, "call").mockImplementation(
      (<C extends ChannelName>(channel: C, payload: unknown): Promise<IpcChannels[C]["out"]> => {
        if (channel === "auth:status") {
          return Promise.resolve({
            hasUser: true,
            signedIn: true,
            username: "admin",
            role: "owner",
            shopName: "Demo Mart",
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "settings:get") {
          return Promise.resolve({
            shopName: "Demo Mart",
            address: "Main Bazaar",
            phone: "9800000000",
            panVatNo: "601234567",
            defaultTaxRate: 13,
            receiptFooter: "Thank you",
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "staff:list") {
          return Promise.resolve([
            { id: 1, username: "admin", role: "owner", active: true },
          ] as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "sync:getConfig") {
          return Promise.resolve({
            mode: "host",
            hostPort: 38450,
            pairingKey: "SB-1111-2222-3333",
            hostUrl: "",
            terminalName: "Main Counter",
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "sync:getStatus") {
          return Promise.resolve({
            mode: "host",
            state: "HOST_RUNNING",
            revision: 4,
            listenUrls: ["http://192.168.1.10:38450"],
            error: null,
            lastSyncAt: "2026-12-10 10:00",
            connectedTerminals: [
              {
                terminalId: "term-1",
                terminalName: "Front Desk 2",
                username: "cashier1",
                role: "cashier",
                connectedAt: "2026-12-10 09:00",
                lastSeenAt: "2026-12-10 10:00",
                ip: "192.168.1.25",
              },
            ],
            hostShopName: "Demo Mart",
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "sync:regenerateKey") {
          return Promise.resolve({
            mode: "host",
            hostPort: 38450,
            pairingKey: "SB-9999-8888-7777",
            hostUrl: "",
            terminalName: "Main Counter",
          } as unknown as IpcChannels[C]["out"]);
        }
        if (channel === "sync:saveConfig") {
          const input = payload as { mode: "standalone" | "host" | "terminal"; terminalName?: string };
          return Promise.resolve({
            mode: input.mode,
            hostPort: 38450,
            pairingKey: "SB-9999-8888-7777",
            hostUrl: "",
            terminalName: input.terminalName ?? "Main Counter",
          } as unknown as IpcChannels[C]["out"]);
        }
        return Promise.resolve(undefined as unknown as IpcChannels[C]["out"]);
      }) as typeof api.call,
    );

    render(
      <MemoryRouter>
        <ToastProvider>
          <SettingsPage />
        </ToastProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Multi-User & Terminal Sync")).toBeInTheDocument();
      expect(screen.getByText("SB-1111-2222-3333")).toBeInTheDocument();
      expect(screen.getByText("http://192.168.1.10:38450")).toBeInTheDocument();
      expect(screen.getByText("Front Desk 2")).toBeInTheDocument();
      expect(screen.getByText("cashier1")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "New Pairing Key" }));
    await waitFor(() => {
      expect(api.call).toHaveBeenCalledWith("sync:regenerateKey", undefined);
      expect(screen.getByText("SB-9999-8888-7777")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Save Sync Mode" }));
    await waitFor(() => {
      expect(api.call).toHaveBeenCalledWith("sync:saveConfig", expect.objectContaining({
        mode: "host",
        hostPort: 38450,
      }));
    });
  });
});

