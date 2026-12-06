import { writeFileSync, renameSync } from 'node:fs';

const phases = ['starting', 'waiting', 'computing', 'submitting', 'failed', 'stopped'];
const errors = ['computation', 'connection', 'submission_unconfirmed', 'unexpected_exit', 'pause_failed'];

// Only fixed protocol values cross IPC. Never relay stderr, tokens or job bytes.
export function workerError(error) {
  const message = String(error?.message ?? '');
  if (message.startsWith('Solution outcome unconfirmed')) return 'submission_unconfirmed';
  if (/CUDA computation|CUDA result|CUDA digest/.test(message)) return 'computation';
  return 'connection';
}

export function startWorkerReporting() {
  let phase = 'starting', error = null;
  function send() {
    if (process.connected) process.send({ type: 'rubik-worker-status', phase, error }, () => {});
  }
  const timer = setInterval(send, 1000);
  timer.unref();
  send();
  return {
    report(next, failure = null) { phase = next; error = failure; send(); },
    close() { clearInterval(timer); },
  };
}

export function createWorkerMonitor(file, backend, node) {
  let state;
  function record(phase, error = null) {
    state = { version: 1, backend, node, phase, error, updated_at: Date.now() };
    writeFileSync(`${file}.tmp`, JSON.stringify(state), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  }
  record('starting');
  return {
    receive(message) {
      if (['failed', 'stopped'].includes(state.phase)) return;
      if (!message || message.type !== 'rubik-worker-status' || !phases.includes(message.phase)
        || (message.phase === 'failed' ? !errors.includes(message.error) : message.error !== null)) return;
      record(message.phase, message.error);
    },
    fail() { record('failed', state.error ?? 'unexpected_exit'); },
    pauseFailed() { record('failed', 'pause_failed'); },
    stop() { record('stopped'); },
  };
}
