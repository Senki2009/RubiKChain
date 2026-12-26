// A real-node rehearsal with a public fixture signer, never a personal wallet.
// Output stays in target/. No API responses, balances or confirmations are mocked.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';
import { englishScenes, writeEnglishEdit } from './demo-english.mjs';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..'), root = resolve(app, '..');
const quick = process.argv.includes('--quick');
const language = process.argv.includes('--lang=en') ? 'en' : 'ru';
if (process.argv.slice(2).some(a => !['--quick', '--lang=en'].includes(a))) throw Error('Supported options: --quick, --lang=en');
const ui = (ru, en) => language === 'en' ? en : ru;
const origin = 'http://127.0.0.1:3102', api = 'http://127.0.0.1:42142';
const binary = resolve(root, `target/debug/rubik-node${process.platform === 'win32' ? '.exe' : ''}`);
assert.ok(existsSync(binary) && existsSync(resolve(app, '.next/BUILD_ID')), 'Build the Rust node and production website first');
mkdirSync(resolve(root, 'target'), { recursive: true });
const out = mkdtempSync(resolve(root, 'target/demo-recording-'));
const token = randomBytes(32).toString('hex');
const env = { ...process.env, RUBIK_SITE_MODE: 'local', RUBIK_NODE_URL: api, RUBIK_MINING_NODE_URL: api,
  RUBIK_EXPLORER_MODE: 'live', RUBIK_WALLET_MODE: 'live', RUBIK_MINING_MODE: 'live',
  RUBIK_CONTROL_ORIGIN: origin, RUBIK_WALLET_ORIGIN: origin, RUBIK_WORKER_STATUS_FILE: '',
  RUBIK_MINING_CONTROL_TOKEN: token };
const children = new Set(), cues = [], errors = [];
let browser, context, node, page, started = 0, cancelled = false;
const report = { status: 'running', quick, language, created_at: new Date().toISOString(),
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  tracked_changes: Boolean(execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: root, encoding: 'utf8' }).trim()),
  script_sha256: createHash('sha256').update(readFileSync(fileURLToPath(import.meta.url))).digest('hex'),
  binary_sha256: createHash('sha256').update(readFileSync(binary)).digest('hex'),
  fixture: 'Public seed 01 repeated 32 times; automated Node.js signer outside browser. Not the interactive CLI password flow.',
  difficulty_bits: 1, viewport: { width: 1600, height: 750 } };
const save = () => writeFileSync(resolve(out, 'rehearsal.json'), JSON.stringify({ ...report, cues }, null, 2) + '\n');
function launch(command, args, name, childEnv = env) {
  const fd = openSync(resolve(out, `${name}.log`), 'a');
  const child = spawn(command, args, { cwd: app, env: childEnv, windowsHide: true, stdio: ['ignore', fd, fd] });
  closeSync(fd); children.add(child);
  child.done = new Promise(ok => { child.once('exit', (code, signal) => { children.delete(child); ok({ code, signal }); }); child.once('error', e => { children.delete(child); child.failure = e; ok({ error: e.message }); }); });
  return child;
}
async function stopChild(child) {
  if (!child || !children.has(child)) return;
  child.kill('SIGTERM');
  const result = await Promise.race([child.done, delay(10000).then(() => null)]);
  if (!result) throw Error(`Owned child ${child.pid} did not exit`);
}
async function json(path, body) {
  const response = await fetch(api + path, { signal: AbortSignal.timeout(5000),
    headers: { ...(path === '/v1/mining' || body ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
  if (!response.ok) throw Error(`${path}: HTTP ${response.status}`);
  return response.json();
}
async function until(fn, label, seconds = 45) {
  const end = Date.now() + seconds * 1000;
  let last;
  while (!cancelled && Date.now() < end) {
    try { const result = await fn(); if (result) return result; } catch (e) { last = e; }
    for (const c of children) if (c.failure) throw c.failure;
    await delay(200);
  }
  throw Error(`${label} timed out${last ? ': ' + last.message : ''}`);
}
async function hold(text, seconds = 12) {
  const scene = language === 'en' ? englishScenes[cues.length] : null;
  if (language === 'en') {
    assert.ok(scene, 'English scene exists');
    assert.doesNotMatch(await page.locator('body').innerText(), /[А-Яа-яЁё]/, 'Recorded page is entirely English');
    text = scene.caption;
    seconds = Math.max(seconds, Math.ceil(scene.narration.split(/\s+/).length / 2.3) + 1);
  }
  const start = (performance.now() - started) / 1000;
  console.log(text.replaceAll('\n', ' / '));
  await delay((quick ? 0.25 : seconds) * 1000);
  cues.push({ start, end: (performance.now() - started) / 1000, text, ...(scene ? { title: scene.title, narration: scene.narration } : {}) }); save();
}
async function miningPage() {
  await page.goto(origin + '/mining');
  await expect(page.getByRole('button', { name: 'Start mining', exact: true })).toBeVisible();
  await page.locator('.m-mining-control').scrollIntoViewIfNeeded();
}
async function walletPage() {
  await page.goto(origin + '/wallet' + (language === 'en' ? '?lang=en' : ''));
  await page.locator('#watch-address').fill(report.miner);
  const connect = page.getByRole('button', { name: ui('Подключить адрес', 'Watch address'), exact: true });
  if (await connect.count()) await connect.click();
  else await page.getByRole('button', { name: ui('Сменить адрес', 'Change address'), exact: true }).click();
  await expect(page.locator('.w-balance')).not.toHaveText('—');
  await page.locator('.w-balance').scrollIntoViewIfNeeded();
}
const le = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
function editFiles(video) {
  if (language === 'en') return writeEnglishEdit(video, out, cues, quick);
  const time = (seconds, ass = false) => {
    const units = Math.floor(seconds * (ass ? 100 : 1000)), scale = ass ? 100 : 1000;
    return `${Math.floor(units / scale / 3600).toString().padStart(ass ? 1 : 2, '0')}:${Math.floor(units / scale / 60 % 60).toString().padStart(2, '0')}:${Math.floor(units / scale % 60).toString().padStart(2, '0')}${ass ? '.' : ','}${(units % scale).toString().padStart(ass ? 2 : 3, '0')}`;
  };
  writeFileSync(resolve(out, 'demo.srt'), cues.map((c, i) => `${i + 1}\n${time(c.start)} --> ${time(c.end)}\n${c.text}\n`).join('\n'));
  const duration = cues.at(-1).end;
  const ass = `[Script Info]\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\nWrapStyle: 2\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Caption,Arial,30,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,1,0,2,50,50,14,1\nStyle: Header,Arial,27,&H00C3F2CA,&H00C3F2CA,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,8,50,50,28,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,${time(duration, true)},Header,,0,0,0,,RubiKChain  |  Локальная тестовая сеть  |  Публичный тестовый ключ\n`;
  writeFileSync(resolve(out, 'demo.ass'), ass + cues.map(c => `Dialogue: 0,${time(c.start, true)},${time(c.end, true)},Caption,,0,0,0,,${c.text.replaceAll('\n', '\\N')}\n`).join(''));
  writeFileSync(resolve(out, 'render.project.json'), JSON.stringify({ output: 'rubikchain-demo-ru.mp4',
    frame: { aspect: '16:9', width: 1920, fps: 30, fit: 'pad' }, clips: [{ src: basename(video) }],
    captions: { ass: 'demo.ass' }, check: { platform: 'youtube' } }, null, 2) + '\n');
}
process.on('SIGINT', () => { cancelled = true; for (const c of children) c.kill('SIGTERM'); void browser?.close(); });
process.on('SIGTERM', () => { cancelled = true; for (const c of children) c.kill('SIGTERM'); void browser?.close(); });
console.log(`Recording output: ${out}`);
try {
  for (const port of [3102, 42142]) await new Promise((ok, fail) => {
    const s = createServer(); s.once('error', fail); s.listen(port, '127.0.0.1', () => s.close(ok));
  });
  const spec = JSON.parse(readFileSync(resolve(root, 'examples/rubikcoin-testnet.json'), 'utf8'));
  Object.assign(spec, { difficulty_bits: 1, mining: false, listen: '/ip4/127.0.0.1/tcp/0', api_listen: '127.0.0.1:42142' });
  report.miner = spec.miner;
  env.RUBIK_MINER_ADDRESS = spec.miner;
  const specFile = resolve(out, 'spec.json'), nodeDir = resolve(out, 'node'), configFile = resolve(nodeDir, 'node.json');
  writeFileSync(specFile, JSON.stringify(spec));
  execFileSync(binary, ['init-node', specFile, nodeDir], { windowsHide: true, stdio: 'pipe' });
  const config = JSON.parse(readFileSync(configFile, 'utf8'));
  config.tick_ms = 20; config.hashes_per_tick = 256; config.run_for_ms = 600000;
  writeFileSync(configFile, JSON.stringify(config));
  node = launch(binary, ['run', configFile], 'node');
  await until(() => json('/v1/status'), 'node startup');
  await json('/v1/mining', { enabled: true });
  await until(async () => BigInt((await json('/v1/status')).height) >= 110n, 'reward maturity');
  await json('/v1/mining', { enabled: false, tick_ms: 250 });
  report.prepared_head = await json('/v1/status');
  launch(process.execPath, [resolve(app, 'node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', '3102'], 'website');
  await until(async () => (await fetch(origin + '/wallet', { signal: AbortSignal.timeout(3000) })).ok, 'website startup');
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({ viewport: report.viewport, recordVideo: { dir: out, size: report.viewport }, reducedMotion: 'reduce', locale: language === 'en' ? 'en-US' : 'ru-RU' });
  started = performance.now(); page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin + '/explorer');
  await expect(page.getByText('RubikCoin', { exact: false }).first()).toBeVisible();
  await hold('RubiKChain: Rust-узел и сайт с настоящими данными.\nЛокальная тестовая сеть; монеты не имеют заявленной денежной стоимости.', 14);
  await page.goto(origin + `/explorer/block/${report.prepared_head.height}`);
  await page.getByRole('heading', { name: `Block ${report.prepared_head.height}`, exact: true }).evaluate(el => el.scrollIntoView({ block: 'start' }));
  await hold('RubikScan показывает блоки и их коммитменты.\nВ этой записи фиксированная сложность 1; средства добыты заранее.', 12);
  await miningPage();
  await expect(page.getByRole('button', { name: 'Start mining', exact: true })).toBeEnabled();
  await hold('Панель управляет одним локальным CPU-майнером.\nИнтервал работы и число попыток настраиваются отдельно.', 12);
  const before = await json('/v1/status');
  await page.getByRole('button', { name: 'Start mining', exact: true }).click();
  await until(async () => BigInt((await json('/v1/status')).height) > BigInt(before.height), 'UI mining start');
  await expect(page.getByText('Mining active', { exact: true })).toBeVisible();
  await hold('Start mining: узел действительно добывает новые блоки.\nЛокальная статистика попыток не равна мощности всей сети.', 12);
  await page.getByRole('button', { name: 'Stop mining', exact: true }).click();
  await expect(page.getByText('Mining stopped', { exact: true })).toBeVisible();
  const paused = await json('/v1/status');
  await hold('Stop mining: добыча остановлена, узел остаётся доступен.\nПроверяем, что вершина цепи больше не меняется.', 10);
  assert.equal((await json('/v1/status')).tip, paused.tip);
  await walletPage();
  await hold('Кошелёк наблюдает публичный тестовый адрес.\nНаграды становятся доступными через 100 блоков; суммы точны до 8 знаков.', 14);
  await page.getByRole('button', { name: ui('Подготовить перевод', 'Prepare transfer'), exact: true }).click();
  const recipientKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, 2)]), format: 'der', type: 'pkcs8' });
  report.recipient = createPublicKey(recipientKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
  await page.locator('#live-recipient').fill(report.recipient);
  await page.locator('#live-amount').fill('1.23456789');
  await hold('Готовим перевод 1.23456789 RubikCoin.\nКомиссия — 0.00000001; отправка пока не выполняется.', 12);
  await page.getByRole('button', { name: ui('Проверить и подготовить', 'Review and prepare'), exact: true }).click();
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: ui('Скачать request.json', 'Download request.json'), exact: true }).click();
  const download = await downloadEvent, requestPath = resolve(out, 'request.json');
  await download.saveAs(requestPath);
  const request = JSON.parse(readFileSync(requestPath, 'utf8'));
  assert.equal(request.sender, report.miner); assert.equal(request.recipient, report.recipient);
  assert.equal(request.amount, '123456789'); assert.equal(request.fee, '1');
  assert.equal(request.genesis, report.prepared_head.genesis);
  await hold('Сайт скачивает запрос на подпись.\nВ обычном процессе его подписывают локально в зашифрованном CLI-кошельке.', 14);
  const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, 1)]), format: 'der', type: 'pkcs8' });
  const { chain_id, sender, recipient, amount, fee, nonce } = request;
  const bytes = Buffer.concat([Buffer.from('rubik/tx/v1'), le(chain_id), Buffer.from(sender, 'hex'), Buffer.from(recipient, 'hex'), le(amount), le(fee), le(nonce)]);
  const signature = sign(null, bytes, key), signedPath = resolve(out, 'signed.json');
  writeFileSync(signedPath, JSON.stringify({ chain_id, sender, recipient, amount, fee, nonce, signature: signature.toString('hex') }));
  report.transaction = createHash('sha256').update(Buffer.concat([Buffer.from('rubik/txid/v1'), bytes, signature])).digest('hex');
  await page.locator('#signed-file').setInputFiles(signedPath);
  await expect(page.getByText(ui('Подпись проверена.', 'Signature verified.'), { exact: false })).toBeVisible();
  await page.getByRole('button', { name: ui('Подтвердить и отправить', 'Confirm and submit'), exact: true }).scrollIntoViewIfNeeded();
  await hold('Здесь подписывает автоматизация публичным тестовым ключом вне браузера.\nЭто не демонстрация ввода пароля в CLI; сайт получает только signed.json.', 18);
  await page.getByRole('button', { name: ui('Подтвердить и отправить', 'Confirm and submit'), exact: true }).click();
  await expect(page.getByText(ui('Узел принял перевод в mempool. Это ещё не подтверждение.', 'The node accepted the transfer into its mempool. This is not yet a confirmation.'))).toBeVisible();
  await page.getByRole('button', { name: ui('Закрыть подготовку', 'Close preparation'), exact: true }).click();
  await page.getByRole('button', { name: ui('Обновить данные', 'Refresh data'), exact: true }).click();
  await expect(page.locator('tbody')).toContainText(ui('Ожидает', 'Pending'));
  await page.locator('tbody').scrollIntoViewIfNeeded();
  await hold('Перевод принят в mempool и ожидает включения в блок.\nУспешная отправка сама по себе не является подтверждением.', 16);
  await miningPage();
  await page.getByRole('button', { name: 'Start mining', exact: true }).click();
  await until(async () => (await json(`/v1/accounts/${report.recipient}`)).balance === '123456789', 'transfer confirmation');
  await hold('Возобновляем добычу. Перевод включается в настоящий блок.\nПри реорганизации цепи подтверждения могут измениться.', 12);
  await page.getByRole('button', { name: 'Stop mining', exact: true }).click();
  await expect(page.getByText('Mining stopped', { exact: true })).toBeVisible();
  await walletPage();
  await expect(page.locator('tbody')).toContainText(ui('Подтверждён', 'Confirmed'));
  await page.locator('tbody').scrollIntoViewIfNeeded();
  await hold('В истории отображается подтверждённый перевод.\nСредства отправителя и комиссия учтены в каноническом состоянии.', 14);
  await page.goto(origin + `/explorer/tx/${report.transaction}`);
  await expect(page.getByText('1.23456789 RubikCoin', { exact: true }).first()).toBeVisible();
  await page.getByRole('heading', { name: 'Signed transfer', exact: true }).evaluate(el => el.scrollIntoView({ block: 'start' }));
  await hold('По ID тот же перевод находится в обозревателе.\nСайт доверяет данным подключённого узла, не доказывает включение независимо.', 12);
  report.before_restart = await json('/v1/status');
  report.account_before_restart = await json(`/v1/accounts/${report.recipient}`);
  await stopChild(node);
  node = launch(binary, ['run', configFile], 'node-restarted');
  await until(() => json('/v1/status'), 'node restart');
  report.after_restart = await json('/v1/status');
  for (const field of ['tip', 'height', 'state_root', 'chainwork']) {
    assert.equal(typeof report.before_restart[field], 'string');
    assert.equal(report.after_restart[field], report.before_restart[field]);
  }
  assert.deepEqual(await json(`/v1/accounts/${report.recipient}`), report.account_before_restart);
  assert.equal((await json('/v1/mining')).enabled, false);
  await page.reload();
  await expect(page.getByText('1.23456789 RubikCoin', { exact: true }).first()).toBeVisible();
  await page.getByRole('heading', { name: 'Signed transfer', exact: true }).evaluate(el => el.scrollIntoView({ block: 'start' }));
  await hold('Rust-процесс перезапущен с той же базой.\nСовпали tip, высота, корень состояния, работа и баланс; майнинг на паузе.', 16);
  await page.goto(origin + `/explorer/address/${report.recipient}`);
  await expect(page.getByText('1.23456789 RubikCoin', { exact: true }).first()).toBeVisible();
  await page.getByText('Confirmed balance', { exact: true }).evaluate(el => el.scrollIntoView({ block: 'center' }));
  await hold('Учебный прототип: mainnet не запущен.\nСледующие задачи — ограничение памяти, долгие прогоны и отдельные машины.', 12);
  assert.deepEqual(errors, []);
  const video = page.video();
  await context.close(); context = undefined;
  report.video = await video.path(); editFiles(report.video);
  report.status = 'passed'; report.finished_at = new Date().toISOString();
} catch (e) {
  report.status = 'failed'; report.error = e.message; process.exitCode = 1; console.error(e);
  if (page && !page.isClosed()) await page.screenshot({ path: resolve(out, 'failure.png'), fullPage: true }).catch(() => {});
} finally {
  await context?.close().catch(() => {}); await browser?.close().catch(() => {});
  const cleanup = await Promise.allSettled([...children].map(stopChild));
  if (cleanup.some(r => r.status === 'rejected')) { report.status = 'failed'; report.cleanup_errors = cleanup.filter(r => r.status === 'rejected').map(r => r.reason.message); process.exitCode = 1; }
  report.remaining_children = [...children].map(c => c.pid); save();
  console.log(`${report.status.toUpperCase()}: ${out}`);
}
