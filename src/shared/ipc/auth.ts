import type { AppLanguage } from "./settings";
import type { SyncMode } from "./sync";

export type UserRole = "owner" | "cashier";

export interface AuthChannels {
  "app:getVersion": { in: void; out: { version: string } };
  "auth:status": {
    in: void;
    out: {
      hasUser: boolean;
      signedIn: boolean;
      username: string | null;
      shopName: string | null;
      role?: UserRole;
      language?: AppLanguage;
      syncMode?: SyncMode;
    };
  };
  "auth:setup": {
    in: {
      shopName: string;
      username: string;
      password: string;
      confirmPassword: string;
      language?: AppLanguage;
    };
    out: { username: string; shopName: string; role?: UserRole };
  };
  "auth:login": {
    in: { username: string; password: string };
    out: { username: string; shopName: string; role?: UserRole };
  };
  "auth:logout": { in: void; out: void };
}
