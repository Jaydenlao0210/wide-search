import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { collect, options, parseReply } from './core.mjs';

const cli = fileURLToPath(new URL('../node_modules/open-websearch/build/index.js', import.meta.url));
const run = promisify(execFile);

async function search(engine, query, limit) {
  if (!existsSync(cli)) throw Error('Run npm ci --ignore-scripts in the wide-search skill folder.');
  const allowed = process.env.ALLOWED_SEARCH_ENGINES?.split(',').map(s => s.trim()).filter(Boolean);
  if (allowed?.length && !allowed.includes(engine)) throw Error('Excluded by ALLOWED_SEARCH_ENGINES.');
  let output;
  try {
    const args = [cli, 'search', query, '--engine', engine, '--limit', String(limit), '--search-mode', 'request', '--json'];
    output = await run(process.execPath, args, { timeout: 20000, windowsHide: true });
  } catch (error) {
    if (error.killed) throw Error('Search timed out after 20 seconds.');
    throw Error('Open WebSearch command failed. Check the local installation.');
  }
  return parseReply(output.stdout, engine);
}

if (process.argv.includes('--help')) {
  console.log('node scripts/search.mjs "query" [--region all|cn|global | --engines bing,brave] [--limit 1-50] [--links-only]');
} else {
  try {
    const report = await collect(options(process.argv.slice(2)), search);
    console.log(JSON.stringify(report, null, 2));
    if (report.status === 'failed') process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
