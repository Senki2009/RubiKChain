"use client";
import { useWalletLanguage } from "./language";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowRight,
  Box,
  Copy,
  LockKeyhole,
  RefreshCw,
  Unplug,
  Wallet as WalletIcon,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  DEMO_FEE,
  formatAmount,
  normalizeAddress,
  reviewTransfer,
} from "@/lib/wallet";
import type { DemoScenario, WalletSnapshot } from "@/lib/wallet";
import { DEMO_ADDRESS, walletDemoAdapter } from "@/lib/wallet-demo";

import { readLiveWallet } from "@/lib/wallet-live";

import { LiveTransfer } from "./transfer";

type Review = ReturnType<typeof reviewTransfer>;
const short = (value: string) => `${value.slice(0, 8)}…${value.slice(-8)}`;

function TransferForm({ snapshot }: { snapshot: WalletSnapshot }) {
  const { t } = useWalletLanguage();
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [fee, setFee] = useState(formatAmount(DEMO_FEE));
  const [error, setError] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const recipientField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (review) heading.current?.focus();
  }, [review]);

  if (review)
    return (
      <section className="w-transfer" aria-labelledby="review-title">
        <h2 id="review-title" tabIndex={-1} ref={heading}>
          {" "}{t("Проверьте перевод")}{" "}</h2>
        <p>{t("Предварительная проверка · RubiKChain Testnet")}</p>
        <dl className="w-review">
          <div>
            <dt>{t("С адреса")}</dt>
            <dd>
              <code>{review.from}</code>
            </dd>
          </div>
          <div>
            <dt>{t("Получатель")}</dt>
            <dd>
              <code>{review.to}</code>
            </dd>
          </div>
          <div>
            <dt>{t("Сумма")}</dt>
            <dd>{formatAmount(review.amount)} RubikCoin</dd>
          </div>
          <div>
            <dt>{t("Демонстрационная комиссия")}</dt>
            <dd>{formatAmount(review.fee)} RubikCoin</dd>
          </div>
          <div className="w-total">
            <dt>{t("Всего к списанию")}</dt>
            <dd>{formatAmount(review.total)} RubikCoin</dd>
          </div>
        </dl>
        <div className="w-notice">
          <LockKeyhole size={18} aria-hidden="true" />
          <p>
            {" "}{t("Это только проверка формы. Перевод не подписан и не отправлен. Подпись и отправка появятся на следующем этапе.")}{" "}</p>
        </div>
        <div className="w-actions">
          <button
            onClick={() => {
              setReview(null);
              requestAnimationFrame(() => recipientField.current?.focus());
            }}
          >
            {" "}{t("Изменить")}{" "}</button>
          <button
            className="w-primary"
            disabled
            aria-describedby="send-unavailable"
          >
            {" "}{t("Отправка недоступна")}{" "}</button>
        </div>
        <p id="send-unavailable" className="w-hint">
          {" "}{t("Нет ответа узла о приёме транзакции. Баланс и история не изменены.")}{" "}</p>
      </section>
    );

  return (
    <section className="w-transfer" aria-labelledby="transfer-title">
      <h2 id="transfer-title">{t("Перевести")}</h2>
      <p>{t("Подготовьте перевод тестовых RubikCoin.")}</p>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          try {
            setReview(
              reviewTransfer(
                snapshot.address,
                recipient,
                amount,
                fee,
                snapshot.available,
              ),
            );
            setError("");
          } catch (cause) {
            setError(
              cause instanceof Error
                ? cause.message
                : t("Проверьте данные перевода."),
            );
          }
        }}
      >
        <label htmlFor="recipient">{t("Адрес получателя")}</label>
        <input
          ref={recipientField}
          id="recipient"
          value={recipient}
          onChange={(e) => {
            setRecipient(e.target.value);
            setError("");
          }}
          placeholder={t("64 шестнадцатеричных символа")}
          autoComplete="off"
          spellCheck={false}
          aria-describedby="recipient-hint"
        />
        <p className="w-hint" id="recipient-hint">
          {" "}{t("Публичный адрес в тестовой сети RubiKChain.")}{" "}</p>
        <div className="w-fields">
          <div>
            <label htmlFor="amount">{t("Сумма · RubikCoin")}</label>
            <input
              id="amount"
              inputMode="decimal"
              placeholder="0.00000000"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setError("");
              }}
              aria-describedby="amount-hint"
            />
          </div>
          <div>
            <label htmlFor="fee">{t("Комиссия · RubikCoin")}</label>
            <input
              id="fee"
              inputMode="decimal"
              value={fee}
              onChange={(e) => {
                setFee(e.target.value);
                setError("");
              }}
              aria-describedby="fee-hint"
            />
          </div>
        </div>
        <p id="amount-hint" className="w-hint">
          {" "}{t("До 8 знаков после запятой. Доступно")}{" "}{formatAmount(snapshot.available)}
          .
        </p>
        <p id="fee-hint" className="w-hint">
          {" "}{t("Комиссия демонстрационная, не рассчитана узлом.")}{" "}</p>
        {error && (
          <p className="w-error" role="alert">
            {t(error)}
          </p>
        )}
        <button type="submit" className="w-primary">
          {" "}{t("Проверить перевод")}{" "}<ArrowRight size={17} aria-hidden="true" />
        </button>
      </form>
      <p className="w-hint w-security">
        <LockKeyhole size={14} aria-hidden="true" /> {" "}{t("Только проверка. Без подписи и отправки.")}{" "}</p>
    </section>
  );
}

export function Wallet({ demo = false, transferEnabled = false }: { demo?: boolean; transferEnabled?: boolean }) {
  const { t, language } = useWalletLanguage();
  const [transferActive, setTransferActive] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [draft, setDraft] = useState("");
  const [address, setAddress] = useState("");
  const [addressError, setAddressError] = useState("");
  const [scenario, setScenario] = useState<DemoScenario>("ready");
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<WalletSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [filter, setFilter] = useState<"all" | "pending" | "confirmed">("all");
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!address) return;
    const controller = new AbortController();
    request.current = controller;
    (demo ? walletDemoAdapter.read(address, scenario, controller.signal) : readLiveWallet(address, controller.signal, cursor))
      .then((data) => {
        if (!controller.signal.aborted) {
          setSnapshot(data);
          setLoading(false);
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setError(
            cause instanceof Error ? cause.message : t("Ошибка чтения данных."),
          );
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [address, scenario, revision, demo, cursor]);

  useEffect(() => {
    if (demo || paused || transferActive || !address || cursor || loading || error) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") reload(); }, 12000);
    return () => clearInterval(timer);
  });

  function reload(nextAddress = address, nextScenario = scenario, nextCursor: string | null = null) {
    setCursor(nextCursor);
    request.current?.abort();
    setSnapshot(null);
    setError("");
    setCopyStatus("");
    setLoading(!!nextAddress);
    setAddress(nextAddress);
    setScenario(nextScenario);
    setRevision((v) => v + 1);
  }
  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(address);
      setCopyStatus("Адрес скопирован.");
    } catch {
      setCopyStatus(
        "Копирование недоступно. Выделите адрес и скопируйте вручную.",
      );
    }
  }
  const transfers =
    snapshot?.transfers.filter(
      (tx) => filter === "all" || tx.status === filter,
    ) ?? [];

  return (
    <div className="wallet" lang={language}>
      <a className="skip-link" href="#wallet-main">
        {" "}{t("К кошельку")}{" "}</a>
      <div className="w-shell">
        <header className="w-header">
          <Link
            className="w-brand"
            href="/"
            aria-label={t("RubickWallet. — главная RubikChain")}
          >
            <Box size={30} strokeWidth={1.5} aria-hidden="true" />
            <span>
              RubickWallet<span className="w-red">.</span>
            </span>
          </Link>
          <nav aria-label={t("Навигация")}>
            <a href="#wallet-main" aria-current="page">
              {" "}{t("Кошелёк")}{" "}</a>
            <Link href="/explorer">
              RubikScan <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
            <Link href="/mining">
              {" "}{t("Майнинг")}{" "}<ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          </nav>
          <Link href={language === "en" ? "/wallet?lang=ru" : "/wallet?lang=en"} hrefLang={language === "en" ? "ru" : "en"} aria-label={language === "en" ? "RU — Switch to Russian" : "EN — Switch to English"}>{language === "en" ? "RU" : "EN"}</Link>
          <span className="w-network">RubiKChain Testnet</span>
        </header>
        <aside className="w-demo">
          <strong>{demo ? t("Демонстрационный режим") : t("Данные подключённого узла")}</strong>
          <span>
            {demo ? t("Только тестовые средства · Данные примера, подключения к узлу нет") : t("Тестовая сеть · Баланс и история сообщены одним узлом")}
          </span>
        </aside>
        <main id="wallet-main">
          <div className="w-title">
            <div>
              <h1>
                {" "}{t("Ваш кошелёк")}<span>.</span>
              </h1>
              <p>{t("Публичный адрес. Прозрачный баланс. Всё под наблюдением.")}</p>
            </div>
            <span className="w-readonly">
              <LockKeyhole size={14} aria-hidden="true" /> {transferEnabled && !demo ? t("Подпись в локальном CLI") : t("Только просмотр")}
            </span>
          </div>
          <section className="w-connect" aria-labelledby="connect-title">
            <div>
              <h2 id="connect-title">{t("Адрес для просмотра")}</h2>
              <p>
                {" "}{t("Владение адресом не проверяется.")}{" "}<br />
                {" "}{t("Введите только публичный адрес.")}{" "}</p>
            </div>
            <div className="w-connect-form">
              <form
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  try {
                    reload(normalizeAddress(draft));
                    setAddressError("");
                  } catch (cause) {
                    setAddressError((cause as Error).message);
                  }
                }}
              >
                <label htmlFor="watch-address" className="w-sr-only">
                  {" "}{t("Публичный адрес")}{" "}</label>
                <input
                  id="watch-address"
                  value={draft}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    setAddressError("");
                  }}
                  placeholder={t("64 шестнадцатеричных символа")}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={!!addressError}
                  aria-describedby="watch-hint address-error"
                />
                <button className="w-primary" type="submit" disabled={transferActive}>
                  {address ? t("Сменить адрес") : t("Подключить адрес")}
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              </form>
              <div className="w-connect-help">
                <span id="watch-hint">
                  {" "}{t("Не вводите seed-фразу или приватный ключ.")}{" "}</span>
                {demo && <button
                  type="button"
                  className="w-text-button"
                  onClick={() => {
                    setDraft(DEMO_ADDRESS);
                    setAddressError("");
                    reload(DEMO_ADDRESS);
                  }}
                >
                  {" "}{t("Открыть демоадрес")}{" "}
                  <ArrowUpRight size={13} aria-hidden="true" />
                </button>}
              </div>
              <p id="address-error" className="w-error" role="alert">
                {t(addressError)}
              </p>
            </div>
          </section>

          <div className="w-statusbar">
            <span role="status">
              {!address
                ? t("Адрес не подключён")
                : loading
                  ? (demo ? t("Загрузка демонстрационных данных…") : t("Чтение узла…"))
                  : error
                    ? t("Данные недоступны")
                    : (demo ? t("Демонстрационные данные загружены") : `${t("Данные узла · сеть")} ${snapshot?.chainId ?? "—"} ${t("· блок")} ${snapshot?.tipHeight ?? "—"}`)}
            </span>
            <div>
              {demo && <><label htmlFor="scenario">{t("Сценарий демо")}</label>
              <select
                id="scenario"
                value={scenario}
                onChange={(e) =>
                  reload(address, e.target.value as DemoScenario)
                }
              >
                <option value="ready">{t("Обычный ответ")}</option>
                <option value="offline">{t("Узел недоступен")}</option>
                <option value="error">{t("Ошибка ответа")}</option>
              </select></>}
              {!demo && <button onClick={() => setPaused(v => !v)} disabled={transferActive} aria-pressed={paused || transferActive}>{paused ? t("Возобновить обновление") : t("Приостановить обновление")}</button>}
              <button
                onClick={() => reload()}
                disabled={!address || loading || transferActive}
                aria-label={t("Обновить данные")}
              >
                <RefreshCw size={16} aria-hidden="true" />
              </button>
              {address && (
                <button
                  disabled={transferActive}
                  onClick={() => {
                    reload("");
                    setDraft("");
                  }}
                >
                  {" "}{t("Отключить")}{" "}</button>
              )}
            </div>
          </div>
          {error && (
            <div className="w-error-panel" role="alert">
              <Unplug size={22} aria-hidden="true" />
              <div>
                <strong>{t("Не удалось загрузить кошелёк")}</strong>
                <p>{t(error)}</p>
                <button onClick={() => reload(address, "ready")}>
                  {demo ? t("Повторить с обычным ответом") : t("Обновить данные")}
                </button>
              </div>
            </div>
          )}
          {!address ? (
            <div className="w-empty">
              <WalletIcon size={36} strokeWidth={1.3} aria-hidden="true" />
              <h2>{t("Начните с публичного адреса")}</h2>
              <p>
                {demo ? t("Подключите адрес для просмотра баланса и переводов или откройте демоадрес, чтобы изучить интерфейс.") : t("Введите публичный адрес для чтения баланса и переводов из подключённого узла RubikCoin.")}
              </p>
            </div>
          ) : (
            <>
              <section
                className="w-balances"
                aria-label={t("Баланс тестовых RubikCoin")}
                aria-busy={loading}
              >
                <div>
                  <h2>{demo ? t("Доступно") : t("Подтверждённый баланс")}</h2>
                  <div className="w-balance">
                    {snapshot ? (
                      formatAmount(snapshot.available)
                    ) : loading ? (
                      <span className="w-skeleton" />
                    ) : (
                      "—"
                    )}
                  </div>
                  <p>{t("Тестовые RubikCoin")}</p>
                  <span className="w-hint">
                    {demo ? t("С учётом резервов ожидающих исходящих переводов и их комиссий.") : t("Без вычета ожидающих исходящих переводов. Итоговая доступная для перевода сумма пока не рассчитывается.")}
                  </span>
                </div>
                <div className="w-locked">
                  <h2>
                    <LockKeyhole size={16} aria-hidden="true" /> {" "}{t("Заблокированные награды")}{" "}</h2>
                  <div className="w-locked-value">
                    {snapshot ? (
                      formatAmount(snapshot.lockedRewards)
                    ) : loading ? (
                      <span className="w-skeleton" />
                    ) : (
                      "—"
                    )}
                  </div>
                  <p>{t("Тестовые RubikCoin · Награды майнинга")}</p>
                  <span className="w-hint">
                    {demo ? t("Не входят в доступный баланс. Условия разблокировки в демо не моделируются.") : t("Не входят в подтверждённый баланс. Награда и комиссии созревают через 100 блоков после начисления.")}
                  </span>
                </div>
              </section>
              <div className="w-workspace">
                <div>
                  {snapshot && demo ? (
                    <TransferForm
                      key={`${address}-${revision}`}
                      snapshot={snapshot}
                    />
                  ) : snapshot ? (
                    <LiveTransfer key={address} snapshot={snapshot} enabled={transferEnabled} onActive={setTransferActive} />
                  ) : (
                    <section className="w-transfer">
                      <h2>{t("Перевести")}</h2>
                      <p>
                        {loading
                          ? t("Дождитесь загрузки доступного баланса.")
                          : t("Подготовка, подпись и отправка через CLI будут подключены следующим этапом. Сейчас доступен просмотр.")}
                      </p>
                    </section>
                  )}
                </div>
                <section className="w-receive" aria-labelledby="receive-title">
                  <h2 id="receive-title">{t("Получить")}</h2>
                  <p>{t("Только тестовые RubikCoin в RubiKChain Testnet.")}</p>
                  <div className="w-receive-body">
                    <QRCodeSVG
                      value={address}
                      size={156}
                      marginSize={4}
                      level="M"
                      title={t("QR-код публичного адреса RubiKChain Testnet")}
                    />
                    <div>
                      <span className="w-hint">{t("Адрес для получения")}</span>
                      <code className="w-address">{address}</code>
                      <button onClick={copyAddress}>
                        <Copy size={15} aria-hidden="true" />
                        {" "}{t("Копировать адрес")}{" "}</button>
                      <p className="w-hint">
                        {" "}{t("QR-код содержит только публичный адрес.")}{" "}</p>
                    </div>
                  </div>
                  <p className="w-copy-status" role="status">
                    {t(copyStatus)}
                  </p>
                  {demo && address !== DEMO_ADDRESS && (
                    <p className="w-hint">
                      {" "}{t("Для этого адреса демоадаптер возвращает пустой пример. Это не сведения о его реальном балансе.")}{" "}</p>
                  )}
                </section>
              </div>
              <section className="w-history" aria-labelledby="history-title">
                <div className="w-history-heading">
                  <h2 id="history-title">{t("История переводов")}</h2>
                  <span>{demo ? t("Демонстрационная история · UTC") : t("Страница подтверждённых переводов и выборка ожидающих")}</span>
                </div>
                <div
                  className="w-filters"
                  role="group"
                  aria-label={t("Состояние перевода")}
                >
                  {(
                    [
                      ["all", t("Все")],
                      ["pending", t("Ожидают")],
                      ["confirmed", t("Подтверждены")],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      aria-pressed={filter === value}
                      onClick={() => setFilter(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div
                  className="w-table-scroll"
                  role="region"
                  aria-label={t("История переводов, прокрутка")}
                  tabIndex={0}
                >
                  <table>
                    <caption className="w-sr-only">
                      {" "}{t("Переводы выбранного адреса. Комиссию платит отправитель; она указана отдельно от суммы.")}{" "}</caption>
                    <thead>
                      <tr>
                        <th scope="col">{t("Перевод / адрес")}</th>
                        <th scope="col">{demo ? t("Дата · UTC") : t("Блок / подтверждения")}</th>
                        <th scope="col">{t("Сумма · RubikCoin")}</th>
                        <th scope="col">{t("Комиссия")}</th>
                        <th scope="col">{t("Состояние")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {snapshot &&
                        transfers.map((tx) => (
                          <tr key={tx.id}>
                            <td>
                              <div className="w-tx-party">
                                {tx.direction === "in" ? (
                                  <ArrowDownLeft size={18} aria-hidden="true" />
                                ) : (
                                  <ArrowUpRight size={18} aria-hidden="true" />
                                )}
                                <div>
                                  <strong>
                                    {tx.direction === "in"
                                      ? t("Получение")
                                      : tx.direction === "self" ? t("Себе") : t("Перевод")}
                                  </strong>
                                  <code title={tx.counterparty}>
                                    {short(tx.counterparty)}
                                  </code>
                                  <small title={tx.id}>{demo ? `ID: ${short(tx.id)}` : <Link href={`/explorer/tx/${tx.id}`}>ID: {short(tx.id)}</Link>}</small>
                                </div>
                              </div>
                            </td>
                            <td>
                              {tx.timestamp ? <time dateTime={tx.timestamp}>
                                {tx.timestamp.slice(0, 10)}
                                <br />
                                {tx.timestamp.slice(11, 16)}
                              </time> : <span>{tx.height ? `#${tx.height} / ${tx.confirmations}` : t("Не включён в блок")}</span>}
                            </td>
                            <td className="w-numeric">
                              {tx.direction === "in" ? "+" : tx.direction === "self" ? "" : "−"}
                              {formatAmount(tx.amount)}
                            </td>
                            <td className="w-numeric">
                              {formatAmount(tx.fee)}
                            </td>
                            <td>
                              <span className={`w-badge ${tx.status}`}>
                                {tx.status === "pending"
                                  ? t("Ожидает")
                                  : t("Подтверждён")}
                              </span>
                            </td>
                          </tr>
                        ))}
                      {(!snapshot || transfers.length === 0) && (
                        <tr>
                          <td colSpan={5} className="w-table-empty">
                            {loading
                              ? t("Загрузка истории…")
                              : error
                                ? t("История недоступна. Повторите загрузку.")
                                : (demo ? t("В демонстрационных данных нет переводов с выбранным состоянием.") : t("На этой странице и в выборке нет переводов с выбранным состоянием."))}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {!demo && <>
                  <p className="w-hint">{t("Ожидающие: первые 20 переводов узла, отфильтрованные по адресу.")}{" "}{snapshot?.pendingTruncated ? t("Список узла усечён — часть переводов может отсутствовать.") : t("Баланс не учитывает ожидающие переводы.")} {" "}{t("Награды майнинга не являются переводами. Подтверждения могут измениться после реорганизации.")}</p>
                  <div className="w-actions">
                    {!transferActive && cursor && <button onClick={() => reload()} disabled={loading}>{t("К последним переводам")}</button>}
                    {!transferActive && snapshot?.nextCursor && <button onClick={() => reload(address, scenario, snapshot.nextCursor)} disabled={loading}>{t("Следующая страница")}</button>}
                  </div>
                  <p className="w-hint">{cursor ? t("Автообновление приостановлено на странице истории.") : paused || transferActive ? t("Автообновление приостановлено.") : t("Обновление каждые 12 секунд, пока вкладка видима.")}</p>
                  {snapshot && <p className="w-address">Genesis: {snapshot.genesis}<br />{t("Вершина:")}{" "}{snapshot.tip}<br />Nonce: {snapshot.nonce}{snapshot.exists === false ? t("· Адрес ещё не создан в состоянии цепочки") : ""}</p>}
                </>}
              </section>
            </>
          )}
        </main>
        <footer className="w-footer">
          <span>{t("RubickWallet · Тестовая сеть")}</span>
          <p>{t("Тестовые средства не имеют денежной стоимости.")}</p>
          <span>{t("Ключи и подпись остаются в локальном CLI")}</span>
        </footer>
      </div>
    </div>
  );
}
