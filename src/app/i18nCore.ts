import { loadStoredString, removeStoredValue, saveStoredString } from "../lib/storage";
import { LANGUAGES, type Language } from "./translations";

export type LanguagePreference = "auto" | Language;

const LANGUAGE_KEY = "language";

const SUPPORTED_LANGUAGES: ReadonlySet<string> = new Set(LANGUAGES.map((language) => language.value));

const LATIN_AMERICAN_REGIONS: ReadonlySet<string> = new Set([
  "419", "AR", "BO", "BR", "BZ", "CL", "CO", "CR", "CU", "DO", "EC", "GT", "HN", "MX", "NI", "PA", "PE",
  "PR", "PY", "SV", "US", "UY", "VE",
]);

function isLanguage(value: string): value is Language {
  return SUPPORTED_LANGUAGES.has(value);
}

export function loadLanguagePreference(): LanguagePreference {
  const value = loadStoredString(LANGUAGE_KEY);
  if (value && isLanguage(value)) {
    return value;
  }
  return "auto";
}

export function saveLanguagePreference(preference: LanguagePreference): void {
  if (preference === "auto") {
    removeStoredValue(LANGUAGE_KEY);
  } else {
    saveStoredString(LANGUAGE_KEY, preference);
  }
}

export function matchLanguage(tag: string): Language | null {
  let locale: Intl.Locale;
  try {
    locale = new Intl.Locale(tag.replace(/[.@].*$/, "").replaceAll("_", "-")).maximize();
  } catch {
    return null;
  }
  const region = locale.region ?? "";
  switch (locale.language) {
    case "yue":
      return locale.script === "Hans" ? "zh-Hans" : "zh-HK";
    case "zh":
      if (locale.script === "Hant") {
        return region === "HK" || region === "MO" ? "zh-HK" : "zh-Hant";
      }
      return "zh-Hans";
    case "es":
      return LATIN_AMERICAN_REGIONS.has(region) ? "es-419" : "es";
    case "fr":
      return region === "CA" ? "fr-CA" : "fr";
    case "pt":
      return region === "BR" ? "pt-BR" : "pt-PT";
    case "no":
    case "nb":
    case "nn":
      return "nb";
  }
  if (!isLanguage(locale.language)) {
    return null;
  }
  if (locale.script !== new Intl.Locale(locale.language).maximize().script) {
    return null;
  }
  return locale.language;
}

export function detectSystemLanguage(): Language {
  for (const tag of navigator.languages ?? [navigator.language]) {
    const language = matchLanguage(tag);
    if (language) {
      return language;
    }
  }
  return "en";
}

export function subscribeSystemLanguage(onChange: () => void): () => void {
  window.addEventListener("languagechange", onChange);
  return () => window.removeEventListener("languagechange", onChange);
}
