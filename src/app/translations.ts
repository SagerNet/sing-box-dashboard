import type en from "./locales/en";

export const LANGUAGES = [
  { value: "en", label: "English" },
  { value: "ar", label: "العربية" },
  { value: "bg", label: "Български" },
  { value: "bn", label: "বাংলা" },
  { value: "ca", label: "Català" },
  { value: "cs", label: "Čeština" },
  { value: "da", label: "Dansk" },
  { value: "de", label: "Deutsch" },
  { value: "el", label: "Ελληνικά" },
  { value: "es", label: "Español" },
  { value: "es-419", label: "Español (Latinoamérica)" },
  { value: "fa", label: "فارسی" },
  { value: "fi", label: "Suomi" },
  { value: "fr", label: "Français" },
  { value: "fr-CA", label: "Français (Canada)" },
  { value: "gu", label: "ગુજરાતી" },
  { value: "he", label: "עברית" },
  { value: "hi", label: "हिन्दी" },
  { value: "hr", label: "Hrvatski" },
  { value: "hu", label: "Magyar" },
  { value: "id", label: "Bahasa Indonesia" },
  { value: "it", label: "Italiano" },
  { value: "ja", label: "日本語" },
  { value: "kk", label: "Қазақ тілі" },
  { value: "kn", label: "ಕನ್ನಡ" },
  { value: "ko", label: "한국어" },
  { value: "lt", label: "Lietuvių" },
  { value: "ml", label: "മലയാളം" },
  { value: "mr", label: "मराठी" },
  { value: "ms", label: "Bahasa Melayu" },
  { value: "nb", label: "Norsk bokmål" },
  { value: "nl", label: "Nederlands" },
  { value: "or", label: "ଓଡ଼ିଆ" },
  { value: "pa", label: "ਪੰਜਾਬੀ" },
  { value: "pl", label: "Polski" },
  { value: "pt-BR", label: "Português (Brasil)" },
  { value: "pt-PT", label: "Português (Portugal)" },
  { value: "ro", label: "Română" },
  { value: "ru", label: "Русский" },
  { value: "sk", label: "Slovenčina" },
  { value: "sl", label: "Slovenščina" },
  { value: "sv", label: "Svenska" },
  { value: "ta", label: "தமிழ்" },
  { value: "te", label: "తెలుగు" },
  { value: "th", label: "ไทย" },
  { value: "tr", label: "Türkçe" },
  { value: "uk", label: "Українська" },
  { value: "ur", label: "اردو" },
  { value: "vi", label: "Tiếng Việt" },
  { value: "zh-HK", label: "繁體中文（香港）" },
  { value: "zh-Hans", label: "简体中文" },
  { value: "zh-Hant", label: "繁體中文" },
] as const satisfies readonly { value: string; label: string }[];

export type Language = (typeof LANGUAGES)[number]["value"];

export const RTL_LANGUAGES: ReadonlySet<Language> = new Set<Language>(["ar", "fa", "he", "ur"]);

export type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };

export type MessageKey = keyof typeof en;

export type Dictionary = Record<MessageKey, string | PluralForms>;
