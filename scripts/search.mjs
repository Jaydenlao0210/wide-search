import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { collect, options, parseReply } from './core.mjs';

const runtime = fileURLToPath(new URL('../node_modules/open-websearch/build/runtime/createRuntime.js', import.meta.url));
const worker = fileURLToPath(new URL('./public-engine.mjs', import.meta.url));
const run = promisify(execFile);

async function search(engine, query, limit, signal) {
  if (!existsSync(runtime)) throw Error('Use the host public search or install CLI packages from the lockfile.');
  const allowed = process.env.ALLOWED_SEARCH_ENGINES?.split(',').map(s => s.trim()).filter(Boolean);
  if (allowed?.length && !allowed.includes(engine)) throw Error('Excluded by ALLOWED_SEARCH_ENGINES.');
  let output;
  const timeout = signal ? 7000 : 20000;
  try {
    output = await run(process.execPath, [worker, engine, query, String(limit)], {
      timeout, signal, windowsHide: true,
      env: { SystemRoot: process.env.SystemRoot, OPEN_WEBSEARCH_QUIET_STARTUP: 'true', SEARCH_MODE: 'request' }
    });
  } catch (error) {
    if (error.killed) throw Error('Search timed out after ' + timeout / 1000 + ' seconds.');
    throw Error('Open WebSearch command failed. Check the local installation.');
  }
  return parseReply(output.stdout, engine);
}

const args = process.argv.slice(2);
const end = args.indexOf('--');
const flags = end < 0 ? args : args.slice(0, end);
const login = flags.some(arg => arg === '--login' || arg.startsWith('--login='));
const read = flags.some(arg => arg === '--read' || arg.startsWith('--read='));
const scoped = flags.some(arg => arg === '--sites' || arg.startsWith('--sites='));
const urlInput = args.length === 1 && /^https?:\/\//i.test(args[0].trim());
if (!login && !read && !scoped && args.includes('--help')) {
  console.log('node scripts/search.mjs "query" [--region all|cn|global | --engines bing,brave] [--limit 1-50] [--links-only]');
  console.log('node scripts/search.mjs "public keywords" --sites ig,fb,x,b站,淘寶,抖音,小紅書,example.org [--strict-sites] [--limit 1-10] [--engines duckduckgo,bing]');
  console.log('node scripts/search.mjs --read <public-https-url>  (anonymous, no search providers)');
  console.log('node scripts/search.mjs --login <site-or-domain>  (explicit offline handoff only)');
} else {
  try {
    let report;
    if (login) {
      if (args.length !== 2 || args[0] !== '--login') throw Error('Use --login <site-or-domain> alone.');
      const { loginTarget } = await import('./login.mjs');
      report = loginTarget(args[1]);
    } else if (read || urlInput) {
      if (!urlInput && (args.length !== 2 || args[0] !== '--read')) throw Error('Use --read <public-https-url> alone.');
      const { publicUrl } = await import('./public-url.mjs');
      const url = publicUrl(args.at(-1).trim());
      const { readPublic } = await import('./reader.mjs');
      report = await readPublic(url.href);
      if (!['text', 'metadata'].includes(report.status)) process.exitCode = 1;
    } else if (scoped) {
      const { discover, siteOptions } = await import('./discover.mjs');
      const config = siteOptions(args);
      const { readPublic } = await import('./reader.mjs');
      report = await discover(config, search, (url, options) => readPublic(url, undefined, options));
    } else {
      report = await collect(options(args), search);
    }
    console.log(JSON.stringify(report, null, 2));
    if (report.status === 'failed') process.exitCode = 1;
  } catch (error) {
    console.error(error.code === 'ERR_MODULE_NOT_FOUND' ? 'CLI packages missing. Use the host public reader or install from the lockfile.' : error.message);
    process.exitCode = 2;
  }
}
