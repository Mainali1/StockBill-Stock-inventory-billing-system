import React from "react";
import { useTranslation, type AppLanguage } from "../i18n";

const OPTIONS: { value: AppLanguage; label: string }[] = [
  { value: "en", label: "English" },
  { value: "ne", label: "नेपाली" },
];

export function LanguagePicker(): React.JSX.Element {
  const { language, setLanguage, t } = useTranslation();

  return (
    <div
      role="group"
      aria-label={t("common.chooseLanguage")}
      style={{
        display: "inline-flex",
        alignItems: "stretch",
        border: "var(--border-thin) solid var(--ink)",
        backgroundColor: "var(--paper-hi)",
      }}
    >
      {OPTIONS.map((opt, idx) => {
        const active = language === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => void setLanguage(opt.value)}
            style={{
              minHeight: "32px",
              padding: "0 10px",
              border: "none",
              borderRight:
                idx < OPTIONS.length - 1 ? "var(--border-thin) solid var(--ink)" : "none",
              backgroundColor: active ? "var(--ink)" : "transparent",
              color: active ? "var(--paper-hi)" : "var(--ink-soft)",
              fontFamily: "var(--font-body)",
              fontSize: "12px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
