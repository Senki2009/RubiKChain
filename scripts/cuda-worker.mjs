// Experimental Windows/NVIDIA worker. Capability stays in this process only.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { parseJob, runWorker } from './cpu-worker.mjs';
import { withoutMiningToken } from './lib/worker-env.mjs';
import { startWorkerReporting, workerError } from './lib/worker-monitor.mjs';

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const runner=resolve(root,'target/cuda-hash.exe'), kernel=resolve(root,'gpu/cuda/kernel.cu');
// Injectable executor lets CI exercise cancellation without NVIDIA hardware.
export function createCudaSearch(execute = promisify(execFile)) {
  return (job, isCurrent, signal) => searchCudaImpl(execute, job, isCurrent, signal);
}

async function searchCudaImpl(execute, job, isCurrent=async()=>true, signal) {
  const {header,offset,start,end,ttl,target}=parseJob(job);
  const deadline=performance.now()+ttl;
  if(signal?.aborted || !await isCurrent() || signal?.aborted || performance.now()>=deadline) return {attempts:0,cancelled:true};
  const count=Number(end-start+1n);
  const cancel = new AbortController(), finished = new AbortController();
  const batchSignal = signal ? AbortSignal.any([signal, cancel.signal]) : cancel.signal;
  const watchSignal = AbortSignal.any([batchSignal, finished.signal]);
  const expiry = setTimeout(() => cancel.abort(), Math.max(1, Math.ceil(deadline-performance.now())));
  let statusError;
  const watcher = (async () => {
    try {
      while (!watchSignal.aborted) {
        await delay(250, undefined, { signal: watchSignal });
        if (!await isCurrent(watchSignal)) { cancel.abort(); return; }
      }
    } catch (error) {
      if (!watchSignal.aborted) { statusError = error; cancel.abort(); }
    }
  })();
  let stdout, computationError;
  try {
    ({stdout}=await execute(runner,[kernel,job.header_hex,start.toString(),String(count)], {
      encoding:'utf8',maxBuffer:count*64+4096,signal:batchSignal,windowsHide:true,
      // Never forward the node capability to the CUDA subprocess.
      env:withoutMiningToken(),
    }));
  } catch(error) {
    computationError = error;
  } finally {
    clearTimeout(expiry);
    finished.abort();
    await watcher;
  }
  if (statusError) throw Error(`CUDA lease check failed: ${statusError.message}`);
  // An interrupted native process cannot report how many hashes it completed.
  if (batchSignal.aborted || performance.now()>=deadline) return {attempts:null,cancelled:true};
  if (computationError) throw Error(`CUDA computation failed: ${computationError.message}`);
  const hashes=stdout.trim();
  if(hashes.length!==count*64 || !/^[0-9a-f]+$/.test(hashes)) throw Error('Invalid CUDA digest output');
  if(signal?.aborted || performance.now()>=deadline || !await isCurrent() || signal?.aborted || performance.now()>=deadline) return {attempts:count,cancelled:true};
  for(let i=0;i<count;i++) {
    const digest=Buffer.from(hashes.slice(i*64,i*64+64),'hex');
    if(Buffer.compare(digest,target)<=0) {
      const nonce=start+BigInt(i); header.writeBigUInt64LE(nonce,offset);
      const verified=createHash('sha256').update(header).digest();
      if(!verified.equals(digest)) throw Error('CUDA result failed CPU verification');
      return {attempts:count,nonce:nonce.toString(),block_id:verified.toString('hex')};
    }
  }
  return {attempts:count,exhausted:true};
}

export const searchCuda = createCudaSearch();

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const abort=new AbortController();
  process.once('SIGINT',()=>abort.abort()); process.once('SIGTERM',()=>abort.abort());
  const reporting = startWorkerReporting();
  try {
    if(process.argv.slice(2).some(arg=>arg!=='--once')) throw Error('Usage: node scripts/cuda-worker.mjs [--once]');
    await runWorker({origin:process.env.RUBIK_WORKER_URL || 'http://127.0.0.1:42021',
      token:process.env.RUBIK_MINING_CONTROL_TOKEN,once:process.argv.includes('--once'),signal:abort.signal,searchJob:searchCuda,report:reporting.report});
    reporting.report('stopped');
  } catch(error) { if(!abort.signal.aborted) {reporting.report('failed',workerError(error));console.error(error.message);process.exitCode=1;} }
  finally { reporting.close(); }
}
