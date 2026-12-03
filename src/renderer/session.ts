import { createContext, useContext } from "react";
import type { UserRole } from "@shared/ipc/auth";

export interface SessionControls {
  /** Tells the app shell that the user has signed out, so it stops treating the session as active. */
  markSignedOut: () => void;
  role?: UserRole;
  username?: string | null;
}

export const SessionContext = createContext<SessionControls | null>(null);

/** Returns the session controls, or null when a component is rendered outside the app shell (in tests). */
export function useSession(): SessionControls | null {
  return useContext(SessionContext);
}
