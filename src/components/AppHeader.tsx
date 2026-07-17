import { useEffect, useRef, useState } from "react";
import type { Locale } from "../types/skin";
import { translate } from "../i18n";

type Props = { locale: Locale; onLocaleChange: (locale: Locale) => void };

const languages: Array<{ id: Locale; short: string; label: string }> = [
  { id: "zh-CN", short: "简", label: "简体中文" },
  { id: "en-US", short: "EN", label: "English" },
];

export function LanguageMenu({ locale, onLocaleChange }: Props) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const current = languages.find((item) => item.id === locale) ?? languages[0];

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, []);

  return <div className="language-menu" ref={menuRef}>
    <button className={`language-trigger ${open ? "open" : ""}`} type="button" aria-label={translate(locale, "language")} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((value) => !value)}><span className="language-mark">{current.short}</span><span>{current.label}</span><i /></button>
    {open && <div className="language-popover" role="listbox" aria-label={translate(locale, "language")}>
      {languages.map((item) => <button key={item.id} type="button" role="option" aria-selected={locale === item.id} className={locale === item.id ? "selected" : ""} onClick={() => { onLocaleChange(item.id); setOpen(false); }}><span className="language-mark">{item.short}</span><span>{item.label}</span>{locale === item.id && <b>✓</b>}</button>)}
    </div>}
  </div>;
}
