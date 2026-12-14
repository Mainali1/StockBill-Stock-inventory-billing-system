import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { AppLanguage } from "@shared/ipc/settings";
import { call } from "../api";
import { getCurrencySymbol, getNumberLocale, getTaxIdLabel, getTaxLabel } from "../money";
import { en, type TranslationKey } from "./en";
import { ne } from "./ne";

export type { AppLanguage, TranslationKey };

const STORAGE_KEY = "stockbill_lang_v1";

const DICTIONARIES: Record<AppLanguage, Record<TranslationKey, string>> = {
  en,
  ne,
};

export function interpolate(
  template: string,
  vars?: Record<string, string | number>,
): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const val = vars[key];
    return val === undefined ? `{${key}}` : String(val);
  });
}

export function translate(
  language: AppLanguage,
  key: TranslationKey,
  vars?: Record<string, string | number>,
): string {
  const dict = DICTIONARIES[language] ?? DICTIONARIES.en;
  const raw = dict[key] ?? DICTIONARIES.en[key];
  const mergedVars: Record<string, string | number> = {
    currency: getCurrencySymbol(),
    locale: getNumberLocale(),
    numberLocale: getNumberLocale(),
    taxLabel: getTaxLabel(),
    taxIdLabel: getTaxIdLabel(),
    ...(vars ?? {}),
  };
  return interpolate(raw, mergedVars);
}

function readCachedLanguage(): AppLanguage {
  if (typeof window === "undefined") return "en";
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === "ne" || raw === "en") return raw;
  } catch {
    // ignore storage errors
  }
  return "en";
}

function writeCachedLanguage(language: AppLanguage): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // ignore storage errors
  }
  if (typeof document !== "undefined") {
    document.documentElement.lang = language;
  }
}

export interface LanguageContextValue {
  language: AppLanguage;
  setLanguage: (next: AppLanguage) => Promise<AppLanguage>;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}

const defaultContextValue: LanguageContextValue = {
  language: "en",
  setLanguage: async (next) => next,
  t: (key, vars) => translate("en", key, vars),
};

const LanguageContext = createContext<LanguageContextValue>(defaultContextValue);

export function LanguageProvider({
  initialLanguage,
  children,
}: {
  initialLanguage?: AppLanguage;
  children: React.ReactNode;
}): React.JSX.Element {
  const [language, setLanguageState] = useState<AppLanguage>(
    () => initialLanguage ?? readCachedLanguage(),
  );
  const [formatVersion, setFormatVersion] = useState(0);

  useEffect(() => {
    const onSettingsUpdated = () => {
      setFormatVersion((v) => v + 1);
    };
    window.addEventListener("stockbill:settings-updated", onSettingsUpdated);
    return () => window.removeEventListener("stockbill:settings-updated", onSettingsUpdated);
  }, []);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = language;
    }
  }, [language]);

  useEffect(() => {
    if (initialLanguage) return;
    let cancelled = false;
    call("language:get", undefined)
      .then((res) => {
        if (cancelled) return;
        if (res && (res.language === "en" || res.language === "ne")) {
          setLanguageState(res.language);
          writeCachedLanguage(res.language);
        }
      })
      .catch(() => {
        // Keep cached or default English in partial mocks
      });

    const onLanguageEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<AppLanguage>).detail;
      if (detail === "en" || detail === "ne") {
        setLanguageState(detail);
        writeCachedLanguage(detail);
      }
    };
    window.addEventListener("stockbill:language-changed", onLanguageEvent);
    return () => {
      cancelled = true;
      window.removeEventListener("stockbill:language-changed", onLanguageEvent);
    };
  }, [initialLanguage]);

  const setLanguage = useCallback(async (next: AppLanguage): Promise<AppLanguage> => {
    const normalized: AppLanguage = next === "ne" ? "ne" : "en";
    setLanguageState(normalized);
    writeCachedLanguage(normalized);
    window.dispatchEvent(new CustomEvent("stockbill:language-changed", { detail: normalized }));
    try {
      const saved = await call("language:set", { language: normalized });
      if (saved && (saved.language === "en" || saved.language === "ne")) {
        setLanguageState(saved.language);
        writeCachedLanguage(saved.language);
        return saved.language;
      }
    } catch {
      // Keep UI responsive even in isolated tests without IPC mock
    }
    return normalized;
  }, []);

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) => {
      void formatVersion;
      return translate(language, key, vars);
    },
    [language, formatVersion],
  );

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useTranslation(): LanguageContextValue {
  return useContext(LanguageContext);
}
