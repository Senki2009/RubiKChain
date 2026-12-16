// Read-only analysis of saved soak reports. Does not start or contact nodes.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { analyzeResources, parseResourceOptions } from './lib/resource-analysis.mjs';

const usage = 'Usage: node scripts/summarize-network-resources.mjs [--from-height N --to-height N] report.json [report.json ...]';
if (process.argv.length === 3 && process.argv[2] === '--help') {
  console.log(usage);
} else {
  try {
    const {files, window} = parseResourceOptions(process.argv.slice(2));
    const reports = files.map(file => {
      const path = resolve(file), bytes = readFileSync(path), report = JSON.parse(bytes);
      return {path, report_sha256:createHash('sha256').update(bytes).digest('hex'),
        status:report.status, started_at:report.started_at, finished_at:report.finished_at ?? null,
        minutes:report.minutes, drain_seconds:report.drain_seconds ?? null,
        platform:report.platform, arch:report.arch,
        git_revision:report.git_revision, tracked_changes:report.tracked_changes,
        binary_sha256:report.binary_sha256, harness_sha256:report.harness_sha256,
        resources:analyzeResources(report, window)};
    });
    console.log(JSON.stringify({version:1, height_window:window, reports}, null, 2));
  } catch (error) {
    console.error(`${error.message}\n${usage}`); process.exitCode = 1;
  }
}
