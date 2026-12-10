import { describe, expect, it } from "vitest";
import { z } from "zod";
import { openDatabase } from "../db/connection";
import { listAuditLogs } from "../db/repositories/audit";
import { getSavedLanguage, parseAppLanguage, saveLanguage } from "../domain/language";
import type { Session } from "../session";
import { createHandler } from "./handle";
import { buildLanguageHandlers, setLanguageSchema } from "./language";

const ownerSession: Session = { userId: 1, username: "admin", role: "owner" };

describe("LANG-1 requirement tests", () => {
  it("LANG-1: supports startup language:get and language:set without a session and persists English/Nepali", async () => {
    const db = openDatabase(":memory:");
    const handlers = buildLanguageHandlers();
    const getHandler = createHandler(z.void(), { auth: false }, handlers.getLanguage);
    const setHandler = createHandler(setLanguageSchema, { auth: false }, handlers.setLanguage);

    expect(parseAppLanguage("ne")).toBe("ne");
    expect(parseAppLanguage("fr")).toBe("en");

    const initial = await getHandler(undefined, { db, session: null });
    expect(initial).toEqual({ ok: true, data: { language: "en" } });

    const switchedNe = await setHandler({ language: "ne" }, { db, session: null });
    expect(switchedNe).toEqual({ ok: true, data: { language: "ne" } });
    expect(getSavedLanguage(db)).toBe("ne");

    const persisted = await getHandler(undefined, { db, session: null });
    expect(persisted).toEqual({ ok: true, data: { language: "ne" } });

    const invalid = await setHandler({ language: "es" }, { db, session: null });
    expect(invalid.ok).toBe(false);

    const switchedEn = await setHandler({ language: "en" }, { db, session: ownerSession });
    expect(switchedEn).toEqual({ ok: true, data: { language: "en" } });
    expect(saveLanguage(db, "en")).toBe("en");

    const logs = listAuditLogs(db, { limit: 10 });
    expect(logs.some((entry) => entry.action === "LANGUAGE_CHANGED")).toBe(true);
  });
});
