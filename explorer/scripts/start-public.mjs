// Run behind an HTTPS reverse proxy on this host. No operator authority is needed.
import { spawn } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = process.env.PORT || '3000';
if (!/^[0-9]{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw Error('PORT must be 1–65535');
const env = { ...process.env, RUBIK_SITE_MODE: 'public',
  RUBIK_MINING_CONTROL_TOKEN: '', RUBIK_CONTROL_ORIGIN: '', RUBIK_WALLET_ORIGIN: '',
  RUBIK_WORKER_STATUS_FILE: '', RUBIK_MINER_ADDRESS: '', RUBIK_MINING_NODE_URL: '' };
const child = spawn(process.execPath, [resolve(app, 'node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', port], { cwd: app, env, windowsHide: true, stdio: 'inherit' });
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
process.on('SIGINT', () => child.kill('SIGTERM'));
process.on('SIGTERM', () => child.kill('SIGTERM'));
// The integration harness owns this process; IPC also allows graceful Windows cleanup.
if (process.send) {
  process.on('message', message => { if (message?.type === 'stop') child.kill('SIGTERM'); });
  child.on('exit', () => process.disconnect());
}
