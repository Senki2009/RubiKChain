"use client";

import { createContext, useContext, type ReactNode } from "react";
import { walletText, type WalletLanguage } from "@/lib/wallet-language";

const Language = createContext<WalletLanguage>("ru");

export function WalletLanguageProvider({ language, children }: { language: WalletLanguage; children: ReactNode }) {
  return <Language.Provider value={language}>{children}</Language.Provider>;
}

export function useWalletLanguage() {
  const language = useContext(Language);
  return { language, t: (text: string) => walletText(text, language) };
}
