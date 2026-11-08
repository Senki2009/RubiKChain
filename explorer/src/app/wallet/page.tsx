import type { Metadata } from "next";
import { Wallet } from "./wallet";
import "./wallet.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "RubickWallet — RubiKChain Testnet",
  description:
    "Просмотр публичного адреса и проверка переводов RubikCoin. Чтение данных узла тестовой сети.",
};

export default function WalletPage() {
  return <Wallet demo={process.env.RUBIK_WALLET_MODE === "demo"} transferEnabled={!!process.env.RUBIK_WALLET_ORIGIN} />;
}
