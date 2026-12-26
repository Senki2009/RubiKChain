import type { Metadata } from "next";
import { localOperatorEnabled } from "@/lib/site-mode";
import { Wallet } from "./wallet";
import { WalletLanguageProvider } from "./language";
import "./wallet.css";

export const dynamic = "force-dynamic";

type PageProps = { searchParams: Promise<{ lang?: string | string[] }> };

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  return {
    title: "RubickWallet — RubiKChain Testnet",
    description: ((await searchParams).lang ?? (localOperatorEnabled() ? "ru" : "en")) === "en"
      ? "Watch a public address and review RubikCoin transfers using test-network node data."
      : "Просмотр публичного адреса и проверка переводов RubikCoin. Чтение данных узла тестовой сети.",
  };
}

export default async function WalletPage({ searchParams }: PageProps) {
  const language = ((await searchParams).lang ?? (localOperatorEnabled() ? "ru" : "en")) === "en" ? "en" : "ru";
  return <WalletLanguageProvider language={language}><Wallet demo={process.env.RUBIK_WALLET_MODE === "demo"} transferEnabled={localOperatorEnabled() && !!process.env.RUBIK_WALLET_ORIGIN} /></WalletLanguageProvider>;
}
