import { domainToASCII } from 'node:url';
import { parseArgs } from 'node:util';
import { publicKeywords } from './core.mjs';
import { matchesHost, publicHost, publicUrl } from './public-url.mjs';
import sites from './sites.json' with { type: 'json' };

const providers = ['duckduckgo', 'bing', 'brave', 'baidu', 'sogou', 'startpage'];
const split = s => s.split(',').map(v => v.trim().toLowerCase());
const readable = status => ['text', 'metadata'].includes(status);

export function siteOptions(args) {
  try {
    const { values, positionals, tokens } = parseArgs({ args, allowPositionals: true, tokens: true, options: {
      sites: { type: 'string' }, engines: { type: 'string' },
      limit: { type: 'string' }, 'strict-sites': { type: 'boolean' }
    } });
    const flags = tokens.filter(t => t.kind === 'option').map(t => t.name);
    if (new Set(flags).size !== flags.length) throw Error();
    const query = publicKeywords(positionals.join(' ').trim());
    if (query.length > 500 || /(?:^|\s)-?site:/i.test(query)) throw Error();
    const targets = new Map();
    for (const name of split(values.sites)) {
      if (!name || /[:\/@?#%\\\s]/.test(name)) throw Error();
      const site = sites.find(row => row.aliases.includes(name)) ?? { domains: [domainToASCII(name)] };
      if (!publicHost(site.domains[0])) throw Error();
      targets.set(site.domains[0], site);
    }
    const limit = Number(values.limit ?? 3);
    const engines = [...new Set(split(values.engines ?? 'duckduckgo,bing'))];
    if (targets.size > 10 || engines.some(engine => !providers.includes(engine)) ||
        !Number.isInteger(limit) || limit < 1 || limit > 10) throw Error();
    return { query, sites: [...targets.values()], limit, engines, strict: !!values['strict-sites'] };
  } catch {
    throw Error('Use --sites <1-10 aliases or domains> "public keywords" [--limit 1-10] [--engines ' +
      providers.join(',') + '] [--strict-sites].');
  }
}

const clean = value => String(value ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 500);

function select(hits, engine, site, accept, limit) {
  const rows = new Map();
  for (const hit of hits) {
    let url;
    try { url = publicUrl(hit?.url); } catch { continue; }
    if (!accept(url.hostname) || rows.has(url.href)) continue;
    rows.set(url.href, {
      site: site ?? url.hostname, engine, url: url.href, title: clean(hit.title),
      snippet: clean(hit.description), evidence: { status: 'not_read' }
    });
    if (rows.size === limit) break;
  }
  return [...rows.values()];
}

export async function discover(config, search, read, signal = AbortSignal.timeout(20000)) {
  const { sites, query, limit, engines, strict } = config;
  const restricted = new Set();
  async function lookup(target) {
    const site = target?.domains[0];
    const accept = host => target ? matchesHost(host, target.domains) : !sites.some(s => matchesHost(host, s.domains));
    const attempts = [];
    let rows = [];
    async function attempt(engine, scope) {
      const terms = scope ? 'site:' + scope + ' ' + query : query;
      try {
        const hits = await search(engine, terms, Math.max(5, limit), signal);
        rows = select(hits, engine, site, accept, limit);
        attempts.push({ engine, scope, status: rows.length ? 'ok' : 'empty' });
      } catch (error) {
        if (error.code === 'PROVIDER_RESTRICTED') restricted.add(engine);
        attempts.push({ engine, scope, status: restricted.has(engine) ? 'restricted' : 'failed' });
      }
    }
    for (const engine of engines) {
      if (signal.aborted) break;
      if (restricted.has(engine)) continue;
      await attempt(engine, site);
      // A public post collection can be indexed separately from the platform root.
      if (target?.collection && attempts.length === 1 && attempts[0].status === 'empty' && !signal.aborted) {
        await attempt(engine, target.collection);
      }
      if (rows.length) break;
    }
    let status = rows.length ? 'snippet_only' : attempts.some(a => a.status === 'empty') ? 'empty' : 'failed';
    for (const row of rows.slice(0, 2)) {
      if (signal.aborted) break;
      try { row.evidence = await read(row.url, { signal, allowHost: accept }); } catch { row.evidence = { status: 'failed' }; }
      const state = row.evidence.status;
      if (readable(state)) { status = state; break; }
      if (target && ['login_required', 'forbidden', 'rate_limited', 'verification_required'].includes(state)) break;
    }
    return { coverage: { site, status, count: rows.length, attempts }, rows };
  }

  // Bound simultaneous requests and preserve the user's site order even on a slow network.
  const batches = [];
  const queue = sites.entries();
  await Promise.all(Array.from({ length: Math.min(3, sites.length) }, async () => {
    for (const [i, target] of queue) batches[i] = await lookup(target);
  }));
  const coverage = batches.map(b => b.coverage);
  const results = batches.flatMap(b => b.rows);
  const complete = coverage.every(c => readable(c.status));
  const fallback = !strict && !complete && !signal.aborted ? await lookup() : undefined;
  const alternatives = fallback?.rows ?? [];
  const failed = coverage.filter(c => c.status === 'failed').length;
  let status = complete ? 'ok' : 'partial';
  if (!results.length && !alternatives.length) {
    if (failed === sites.length) status = 'failed';
    else if (!failed && fallback?.coverage.status !== 'failed') status = 'empty';
  }
  return { query, status, coverage, results, alternatives, alternativeCoverage: fallback?.coverage };
}
