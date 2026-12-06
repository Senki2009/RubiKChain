// Experimental Windows/NVIDIA worker. Capability stays in this process only.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { parseJob, runWorker } from './cpu-worker.mjs';

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const runner=resolve(root,'target/cuda-hash.exe'), kernel=resolve(root,'gpu/cuda/kernel.cu');
const execute=promisify(execFile);

export async function searchCuda(job, isCurrent=async()=>true, signal) {
  const {header,offset,start,end,ttl,target}=parseJob(job);
  const deadline=performance.now()+ttl;
  if(signal?.aborted || !await isCurrent() || signal?.aborted || performance.now()>=deadline) return {attempts:0,cancelled:true};
  const count=Number(end-start+1n);
  let stdout;
  try {
    ({stdout}=await execute(runner,[kernel,job.header_hex,start.toString(),String(count)], {
      encoding:'utf8',maxBuffer:count*64+4096,timeout:Math.max(1,Math.floor(deadline-performance.now())),signal,windowsHide:true,
      // Never forward the node capability to the CUDA subprocess.
      env:Object.fromEntries(Object.entries(process.env).filter(([key])=>key.toUpperCase()!=='RUBIK_MINING_CONTROL_TOKEN')),
    }));
  } catch(error) {
    if(signal?.aborted || performance.now()>=deadline) return {attempts:0,cancelled:true};
    throw Error(`CUDA computation failed: ${error.message}`);
  }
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

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const abort=new AbortController();
  process.once('SIGINT',()=>abort.abort()); process.once('SIGTERM',()=>abort.abort());
  try {
    if(process.argv.slice(2).some(arg=>arg!=='--once')) throw Error('Usage: node scripts/cuda-worker.mjs [--once]');
    await runWorker({origin:process.env.RUBIK_WORKER_URL || 'http://127.0.0.1:42021',
      token:process.env.RUBIK_MINING_CONTROL_TOKEN,once:process.argv.includes('--once'),signal:abort.signal,searchJob:searchCuda});
  } catch(error) { if(!abort.signal.aborted) {console.error(error.message);process.exitCode=1;} }
}
