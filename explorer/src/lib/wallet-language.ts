import { walletEnglish } from "./wallet-en.ts";

export type WalletLanguage = "ru" | "en";

export function walletText(text: string, language: WalletLanguage): string {
  if (language === "ru") return text;
  const key = text.replace(/\s+/g, " ").trim();
  return Object.hasOwn(walletEnglish, key) ? (walletEnglish as Record<string, string>)[key] : text;
}
