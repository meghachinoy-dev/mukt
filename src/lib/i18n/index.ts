import { en, type Dictionary } from "./en";
import { hi } from "./hi";

export type SupportedLocale = "en" | "hi";

const DICTIONARIES: Record<SupportedLocale, Dictionary> = {
  en,
  hi,
};

export function getDict(locale: SupportedLocale = "en"): Dictionary {
  return DICTIONARIES[locale] ?? en;
}
