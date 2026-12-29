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

const args = process.argv.slice(2);
const end = args.indexOf('--');
const flags = end < 0 ? args : args.slice(0, end);
const login = flags.some(arg => arg === '--login' || arg.startsWith('--login='));
const read = flags.some(arg => arg === '--read' || arg.startsWith('--read='));
const urlInput = args.length === 1 && /^https?:\/\//i.test(args[0].trim());
if (!login && !read && args.includes('--help')) {
  console.log('node scripts/search.mjs "query" [--region all|cn|global | --engines bing,brave] [--limit 1-50] [--links-only]');
  console.log('node scripts/search.mjs --login <site-or-domain>  (offline browser handoff)');
  console.log('node scripts/search.mjs --read <public-https-url>  (anonymous, no search providers)');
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
    } else {
      if (args.some(arg => /https?:\/\//i.test(arg))) throw Error('Use --read for a public URL. Search only by public keywords.');
      report = await collect(options(args), search);
    }
    console.log(JSON.stringify(report, null, 2));
    if (report.status === 'failed') process.exitCode = 1;
  } catch (error) {
    console.error(error.code === 'ERR_MODULE_NOT_FOUND' ? 'CLI packages missing. Use the host public reader or install from the lockfile.' : error.message);
    process.exitCode = 2;
  }
}
