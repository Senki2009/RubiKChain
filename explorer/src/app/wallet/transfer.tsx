"use client";
import { useWalletLanguage } from "./language";
import { useState } from "react";
import Link from "next/link";
import { formatAmount, parseAmount, normalizeAddress, type WalletSnapshot } from "@/lib/wallet";
import { matchSigned, signedTransferSchema, transferRequestSchema, type SignedTransfer, type TransferRequest } from "@/lib/wallet-transfer";

class Rejected extends Error {}
async function command(body: unknown) {
  const response = await fetch("/api/wallet/transfer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000), redirect: "error", cache: "no-store" });
  const result = await response.json();
  if (!response.ok) throw new Rejected(result.message ?? "Запрос не выполнен.");
  return result;
}
export function LiveTransfer({ snapshot, enabled, onActive }: { snapshot: WalletSnapshot; enabled: boolean; onActive: (value: boolean) => void }) {
  const { t } = useWalletLanguage();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [recipient, setRecipient] = useState(""), [amount, setAmount] = useState(""), [fee, setFee] = useState("0.00000001");
  const [request, setRequest] = useState<TransferRequest | null>(null);
  const [signed, setSigned] = useState<SignedTransfer | null>(null), [id, setId] = useState("");
  const [error, setError] = useState(""), [outcome, setOutcome] = useState("");
  function close() { setOpen(false); onActive(false); setRequest(null); setSigned(null); setId(""); setOutcome(""); setError(""); }
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(request, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = "request.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <section className="w-transfer" aria-labelledby="live-transfer-title">
    <h2 id="live-transfer-title">{t("Перевести через CLI")}</h2>
    {!open ? <>
      <p>{t("Подготовьте перевод здесь, подпишите локально и загрузите только подписанный JSON.")}</p>
      <button className="w-primary" disabled={!enabled} onClick={() => { setOpen(true); onActive(true); }}>{t("Подготовить перевод")}</button>
      {!enabled && <p className="w-hint">{t("Отправка не включена оператором этого сайта. Просмотр доступен.")}</p>}
    </> : <>
      <p className="w-hint">{t("Обновление кошелька приостановлено на время подготовки. Состояние узла проверяется заново перед отправкой.")}</p>
      {!request ? <form onSubmit={async e => {
        e.preventDefault(); if (busy) return; setBusy(true); setError("");
        try {
          const input = { sender: snapshot.address, recipient: normalizeAddress(recipient), amount: parseAmount(amount).toString(), fee: parseAmount(fee).toString() };
          const result = transferRequestSchema.parse((await command({ action: "prepare", transfer: input })).request);
          if (result.sender !== input.sender || result.recipient !== input.recipient || result.amount !== input.amount || result.fee !== input.fee || result.genesis !== snapshot.genesis || result.chain_id !== snapshot.chainId) throw new Error("Сеть или параметры изменились. Закройте форму и обновите кошелёк.");
          setRequest(result);
        } catch (cause) { setError(cause instanceof Error ? cause.message : t("Проверьте данные.")); }
        finally { setBusy(false); }
      }}>
        <label htmlFor="live-recipient">{t("Адрес получателя")}</label>
        <input id="live-recipient" required maxLength={64} value={recipient} onChange={e => setRecipient(e.target.value)} disabled={busy} autoComplete="off" spellCheck={false} />
        <label htmlFor="live-amount">{t("Сумма · RubikCoin")}</label>
        <input id="live-amount" required maxLength={30} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} disabled={busy} />
        <label htmlFor="live-fee">{t("Комиссия · RubikCoin")}</label>
        <input id="live-fee" required maxLength={30} inputMode="decimal" value={fee} onChange={e => setFee(e.target.value)} disabled={busy} />
        <p className="w-hint">{t("Комиссия задаётся вручную, минимум 0.00000001. При неполном mempool или ожидающем исходящем переводе подготовка недоступна.")}</p>
        <button className="w-primary" disabled={busy}>{t("Проверить и подготовить")}</button>
      </form> : <>
        <dl className="w-review">
          <div><dt>{t("Отправитель")}</dt><dd><code>{request.sender}</code></dd></div>
          <div><dt>{t("Получатель")}</dt><dd><code>{request.recipient}</code></dd></div>
          <div><dt>{t("Сумма")}</dt><dd>{formatAmount(BigInt(request.amount))} RubikCoin</dd></div>
          <div><dt>{t("Комиссия")}</dt><dd>{formatAmount(BigInt(request.fee))} RubikCoin</dd></div>
          <div><dt>{t("Всего")}</dt><dd>{formatAmount(BigInt(request.amount) + BigInt(request.fee))} RubikCoin</dd></div>
          <div><dt>Chain ID / nonce</dt><dd>{request.chain_id} / {request.nonce}</dd></div>
          <div><dt>Genesis</dt><dd><code>{request.genesis}</code></dd></div>
        </dl>
        <button onClick={download}>{t("Скачать request.json")}</button>
        <p>{t("В папке проекта выполните команду, указав путь к своему зашифрованному кошельку и скачанному файлу:")}</p>
        <code className="w-address">cargo run --locked -p rubik-wallet -- sign-request "wallet.rubik-wallet" "request.json" "signed.json"</code>
        <p className="w-hint">{t("Проверьте получателя, сумму и сеть в терминале. Пароль вводится только в CLI. Genesis проверяется перед отправкой; подпись протокола v1 включает chain ID, но не genesis.")}</p>
        {!outcome && <>
          <label htmlFor="signed-file">{t("Загрузить signed.json")}</label>
          <input id="signed-file" type="file" accept=".json,application/json" disabled={busy} onChange={async e => {
            const file = e.target.files?.[0]; setSigned(null); setId(""); setError(""); if (!file) return;
            setBusy(true);
            try {
              if (file.size > 4096) throw new Error("Подписанный файл должен быть не больше 4 КиБ.");
              // Reject key files locally before transmitting any content.
              const value = signedTransferSchema.safeParse(JSON.parse(await file.text()));
              if (!value.success) throw new Error("Нужен подписанный JSON. Не загружайте файл кошелька или приватный ключ.");
              matchSigned(request, value.data);
              const inspected = await command({ action: "inspect", request, signed: value.data });
              if (typeof inspected.id !== "string" || !/^[a-f0-9]{64}$/.test(inspected.id)) throw new Error("Неверный ID транзакции.");
              setSigned(value.data); setId(inspected.id);
            } catch (cause) { setError(cause instanceof Error ? cause.message : t("Файл не прочитан.")); }
            finally { setBusy(false); }
          }} />
          <p className="w-hint">{t("Файл ключей и пароль никогда не нужны сайту. Загрузка подписанного файла сама по себе не отправляет перевод.")}</p>
        </>}
        {signed && <p className="w-address">{t("Подпись проверена. ID:")}{" "}{id}</p>}
        {signed && !outcome && <button className="w-primary" disabled={busy} onClick={async () => {
          if (busy) return; setBusy(true); setError("");
          try {
            const result = await command({ action: "submit", request, signed });
            if (result.id !== id || !["pending", "confirmed", "unknown"].includes(result.status)) throw new Error("Неверная квитанция.");
            setOutcome(result.status);
          } catch (cause) { if (cause instanceof Rejected) setError(cause.message); else setOutcome("unknown"); }
          finally { setBusy(false); }
        }}>{t("Подтвердить и отправить")}</button>}
        {outcome && <div role="status">
          <p>{outcome === "pending" ? t("Узел принял перевод в mempool. Это ещё не подтверждение.") : outcome === "confirmed" ? t("Узел сообщает, что перевод подтверждён.") : t("Результат отправки неизвестен. Проверьте транзакцию по ID перед повторной отправкой.")}</p>
          <Link href={`/explorer/tx/${id}`}>{t("Проверить транзакцию")}</Link>
        </div>}
      </>}
      {busy && <p role="status">{t("Проверка данных…")}</p>}
      {error && <p className="w-error" role="alert">{t(error)}</p>}
      <button onClick={close} disabled={busy}>{t("Закрыть подготовку")}</button>
    </>}
  </section>;
}
