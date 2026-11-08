"use client";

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
          Проверьте перевод
        </h2>
        <p>Предварительная проверка · RubiKChain Testnet</p>
        <dl className="w-review">
          <div>
            <dt>С адреса</dt>
            <dd>
              <code>{review.from}</code>
            </dd>
          </div>
          <div>
            <dt>Получатель</dt>
            <dd>
              <code>{review.to}</code>
            </dd>
          </div>
          <div>
            <dt>Сумма</dt>
            <dd>{formatAmount(review.amount)} RubikCoin</dd>
          </div>
          <div>
            <dt>Демонстрационная комиссия</dt>
            <dd>{formatAmount(review.fee)} RubikCoin</dd>
          </div>
          <div className="w-total">
            <dt>Всего к списанию</dt>
            <dd>{formatAmount(review.total)} RubikCoin</dd>
          </div>
        </dl>
        <div className="w-notice">
          <LockKeyhole size={18} aria-hidden="true" />
          <p>
            Это только проверка формы. Перевод не подписан и не отправлен.
            Подпись и отправка появятся на следующем этапе.
          </p>
        </div>
        <div className="w-actions">
          <button
            onClick={() => {
              setReview(null);
              requestAnimationFrame(() => recipientField.current?.focus());
            }}
          >
            Изменить
          </button>
          <button
            className="w-primary"
            disabled
            aria-describedby="send-unavailable"
          >
            Отправка недоступна
          </button>
        </div>
        <p id="send-unavailable" className="w-hint">
          Нет ответа узла о приёме транзакции. Баланс и история не изменены.
        </p>
      </section>
    );

  return (
    <section className="w-transfer" aria-labelledby="transfer-title">
      <h2 id="transfer-title">Перевести</h2>
      <p>Подготовьте перевод тестовых RubikCoin.</p>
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
                : "Проверьте данные перевода.",
            );
          }
        }}
      >
        <label htmlFor="recipient">Адрес получателя</label>
        <input
          ref={recipientField}
          id="recipient"
          value={recipient}
          onChange={(e) => {
            setRecipient(e.target.value);
            setError("");
          }}
          placeholder="64 шестнадцатеричных символа"
          autoComplete="off"
          spellCheck={false}
          aria-describedby="recipient-hint"
        />
        <p className="w-hint" id="recipient-hint">
          Публичный адрес в тестовой сети RubiKChain.
        </p>
        <div className="w-fields">
          <div>
            <label htmlFor="amount">Сумма · RubikCoin</label>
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
            <label htmlFor="fee">Комиссия · RubikCoin</label>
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
          До 8 знаков после запятой. Доступно {formatAmount(snapshot.available)}
          .
        </p>
        <p id="fee-hint" className="w-hint">
          Комиссия демонстрационная, не рассчитана узлом.
        </p>
        {error && (
          <p className="w-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="w-primary">
          Проверить перевод <ArrowRight size={17} aria-hidden="true" />
        </button>
      </form>
      <p className="w-hint w-security">
        <LockKeyhole size={14} aria-hidden="true" /> Только проверка. Без
        подписи и отправки.
      </p>
    </section>
  );
}

export function Wallet({ demo = false, transferEnabled = false }: { demo?: boolean; transferEnabled?: boolean }) {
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
            cause instanceof Error ? cause.message : "Ошибка чтения данных.",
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
    <div className="wallet" lang="ru">
      <a className="skip-link" href="#wallet-main">
        К кошельку
      </a>
      <div className="w-shell">
        <header className="w-header">
          <Link
            className="w-brand"
            href="/"
            aria-label="RubickWallet. — главная RubikChain"
          >
            <Box size={30} strokeWidth={1.5} aria-hidden="true" />
            <span>
              RubickWallet<span className="w-red">.</span>
            </span>
          </Link>
          <nav aria-label="Навигация">
            <a href="#wallet-main" aria-current="page">
              Кошелёк
            </a>
            <Link href="/explorer">
              RubikScan <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
            <Link href="/mining">
              Майнинг <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          </nav>
          <span className="w-network">RubiKChain Testnet</span>
        </header>
        <aside className="w-demo">
          <strong>{demo ? "Демонстрационный режим" : "Данные подключённого узла"}</strong>
          <span>
            {demo ? "Только тестовые средства · Данные примера, подключения к узлу нет" : "Тестовая сеть · Баланс и история сообщены одним узлом"}
          </span>
        </aside>
        <main id="wallet-main">
          <div className="w-title">
            <div>
              <h1>
                Ваш кошелёк<span>.</span>
              </h1>
              <p>Публичный адрес. Прозрачный баланс. Всё под наблюдением.</p>
            </div>
            <span className="w-readonly">
              <LockKeyhole size={14} aria-hidden="true" /> {transferEnabled && !demo ? "Подпись в локальном CLI" : "Только просмотр"}
            </span>
          </div>
          <section className="w-connect" aria-labelledby="connect-title">
            <div>
              <h2 id="connect-title">Адрес для просмотра</h2>
              <p>
                Владение адресом не проверяется.
                <br />
                Введите только публичный адрес.
              </p>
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
                  Публичный адрес
                </label>
                <input
                  id="watch-address"
                  value={draft}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    setAddressError("");
                  }}
                  placeholder="64 шестнадцатеричных символа"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={!!addressError}
                  aria-describedby="watch-hint address-error"
                />
                <button className="w-primary" type="submit" disabled={transferActive}>
                  {address ? "Сменить адрес" : "Подключить адрес"}
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              </form>
              <div className="w-connect-help">
                <span id="watch-hint">
                  Не вводите seed-фразу или приватный ключ.
                </span>
                {demo && <button
                  type="button"
                  className="w-text-button"
                  onClick={() => {
                    setDraft(DEMO_ADDRESS);
                    setAddressError("");
                    reload(DEMO_ADDRESS);
                  }}
                >
                  Открыть демоадрес{" "}
                  <ArrowUpRight size={13} aria-hidden="true" />
                </button>}
              </div>
              <p id="address-error" className="w-error" role="alert">
                {addressError}
              </p>
            </div>
          </section>

          <div className="w-statusbar">
            <span role="status">
              {!address
                ? "Адрес не подключён"
                : loading
                  ? (demo ? "Загрузка демонстрационных данных…" : "Чтение узла…")
                  : error
                    ? "Данные недоступны"
                    : (demo ? "Демонстрационные данные загружены" : `Данные узла · сеть ${snapshot?.chainId ?? "—"} · блок ${snapshot?.tipHeight ?? "—"}`)}
            </span>
            <div>
              {demo && <><label htmlFor="scenario">Сценарий демо</label>
              <select
                id="scenario"
                value={scenario}
                onChange={(e) =>
                  reload(address, e.target.value as DemoScenario)
                }
              >
                <option value="ready">Обычный ответ</option>
                <option value="offline">Узел недоступен</option>
                <option value="error">Ошибка ответа</option>
              </select></>}
              {!demo && <button onClick={() => setPaused(v => !v)} disabled={transferActive} aria-pressed={paused || transferActive}>{paused ? "Возобновить обновление" : "Приостановить обновление"}</button>}
              <button
                onClick={() => reload()}
                disabled={!address || loading || transferActive}
                aria-label="Обновить данные"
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
                  Отключить
                </button>
              )}
            </div>
          </div>
          {error && (
            <div className="w-error-panel" role="alert">
              <Unplug size={22} aria-hidden="true" />
              <div>
                <strong>Не удалось загрузить кошелёк</strong>
                <p>{error}</p>
                <button onClick={() => reload(address, "ready")}>
                  {demo ? "Повторить с обычным ответом" : "Обновить данные"}
                </button>
              </div>
            </div>
          )}
          {!address ? (
            <div className="w-empty">
              <WalletIcon size={36} strokeWidth={1.3} aria-hidden="true" />
              <h2>Начните с публичного адреса</h2>
              <p>
                {demo ? "Подключите адрес для просмотра баланса и переводов или откройте демоадрес, чтобы изучить интерфейс." : "Введите публичный адрес для чтения баланса и переводов из подключённого узла RubikCoin."}
              </p>
            </div>
          ) : (
            <>
              <section
                className="w-balances"
                aria-label="Баланс тестовых RubikCoin"
                aria-busy={loading}
              >
                <div>
                  <h2>{demo ? "Доступно" : "Подтверждённый баланс"}</h2>
                  <div className="w-balance">
                    {snapshot ? (
                      formatAmount(snapshot.available)
                    ) : loading ? (
                      <span className="w-skeleton" />
                    ) : (
                      "—"
                    )}
                  </div>
                  <p>Тестовые RubikCoin</p>
                  <span className="w-hint">
                    {demo ? "С учётом резервов ожидающих исходящих переводов и их комиссий." : "Без вычета ожидающих исходящих переводов. Итоговая доступная для перевода сумма пока не рассчитывается."}
                  </span>
                </div>
                <div className="w-locked">
                  <h2>
                    <LockKeyhole size={16} aria-hidden="true" /> Заблокированные
                    награды
                  </h2>
                  <div className="w-locked-value">
                    {snapshot ? (
                      formatAmount(snapshot.lockedRewards)
                    ) : loading ? (
                      <span className="w-skeleton" />
                    ) : (
                      "—"
                    )}
                  </div>
                  <p>Тестовые RubikCoin · Награды майнинга</p>
                  <span className="w-hint">
                    {demo ? "Не входят в доступный баланс. Условия разблокировки в демо не моделируются." : "Не входят в подтверждённый баланс. Награда и комиссии созревают через 100 блоков после начисления."}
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
                      <h2>Перевести</h2>
                      <p>
                        {loading
                          ? "Дождитесь загрузки доступного баланса."
                          : "Подготовка, подпись и отправка через CLI будут подключены следующим этапом. Сейчас доступен просмотр."}
                      </p>
                    </section>
                  )}
                </div>
                <section className="w-receive" aria-labelledby="receive-title">
                  <h2 id="receive-title">Получить</h2>
                  <p>Только тестовые RubikCoin в RubiKChain Testnet.</p>
                  <div className="w-receive-body">
                    <QRCodeSVG
                      value={address}
                      size={156}
                      marginSize={4}
                      level="M"
                      title="QR-код публичного адреса RubiKChain Testnet"
                    />
                    <div>
                      <span className="w-hint">Адрес для получения</span>
                      <code className="w-address">{address}</code>
                      <button onClick={copyAddress}>
                        <Copy size={15} aria-hidden="true" />
                        Копировать адрес
                      </button>
                      <p className="w-hint">
                        QR-код содержит только публичный адрес.
                      </p>
                    </div>
                  </div>
                  <p className="w-copy-status" role="status">
                    {copyStatus}
                  </p>
                  {demo && address !== DEMO_ADDRESS && (
                    <p className="w-hint">
                      Для этого адреса демоадаптер возвращает пустой пример. Это
                      не сведения о его реальном балансе.
                    </p>
                  )}
                </section>
              </div>
              <section className="w-history" aria-labelledby="history-title">
                <div className="w-history-heading">
                  <h2 id="history-title">История переводов</h2>
                  <span>{demo ? "Демонстрационная история · UTC" : "Страница подтверждённых переводов и выборка ожидающих"}</span>
                </div>
                <div
                  className="w-filters"
                  role="group"
                  aria-label="Состояние перевода"
                >
                  {(
                    [
                      ["all", "Все"],
                      ["pending", "Ожидают"],
                      ["confirmed", "Подтверждены"],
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
                  aria-label="История переводов, прокрутка"
                  tabIndex={0}
                >
                  <table>
                    <caption className="w-sr-only">
                      Переводы выбранного адреса. Комиссию платит отправитель; она указана отдельно от суммы.
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Перевод / адрес</th>
                        <th scope="col">{demo ? "Дата · UTC" : "Блок / подтверждения"}</th>
                        <th scope="col">Сумма · RubikCoin</th>
                        <th scope="col">Комиссия</th>
                        <th scope="col">Состояние</th>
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
                                      ? "Получение"
                                      : tx.direction === "self" ? "Себе" : "Перевод"}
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
                              </time> : <span>{tx.height ? `#${tx.height} / ${tx.confirmations}` : "Не включён в блок"}</span>}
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
                                  ? "Ожидает"
                                  : "Подтверждён"}
                              </span>
                            </td>
                          </tr>
                        ))}
                      {(!snapshot || transfers.length === 0) && (
                        <tr>
                          <td colSpan={5} className="w-table-empty">
                            {loading
                              ? "Загрузка истории…"
                              : error
                                ? "История недоступна. Повторите загрузку."
                                : (demo ? "В демонстрационных данных нет переводов с выбранным состоянием." : "На этой странице и в выборке нет переводов с выбранным состоянием.")}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {!demo && <>
                  <p className="w-hint">Ожидающие: первые 20 переводов узла, отфильтрованные по адресу. {snapshot?.pendingTruncated ? "Список узла усечён — часть переводов может отсутствовать." : "Баланс не учитывает ожидающие переводы."} Награды майнинга не являются переводами. Подтверждения могут измениться после реорганизации.</p>
                  <div className="w-actions">
                    {!transferActive && cursor && <button onClick={() => reload()} disabled={loading}>К последним переводам</button>}
                    {!transferActive && snapshot?.nextCursor && <button onClick={() => reload(address, scenario, snapshot.nextCursor)} disabled={loading}>Следующая страница</button>}
                  </div>
                  <p className="w-hint">{cursor ? "Автообновление приостановлено на странице истории." : paused || transferActive ? "Автообновление приостановлено." : "Обновление каждые 12 секунд, пока вкладка видима."}</p>
                  {snapshot && <p className="w-address">Genesis: {snapshot.genesis}<br />Вершина: {snapshot.tip}<br />Nonce: {snapshot.nonce}{snapshot.exists === false ? " · Адрес ещё не создан в состоянии цепочки" : ""}</p>}
                </>}
              </section>
            </>
          )}
        </main>
        <footer className="w-footer">
          <span>RubickWallet · Тестовая сеть</span>
          <p>Тестовые средства не имеют денежной стоимости.</p>
          <span>Ключи и подпись остаются в локальном CLI</span>
        </footer>
      </div>
    </div>
  );
}
