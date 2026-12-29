import { parseArgs } from 'node:util';

const defaults = {
  cn: ['baidu', 'sogou'],
  global: ['duckduckgo', 'brave', 'bing']
};
const supported = [...defaults.cn, ...defaults.global, 'startpage', 'exa', 'csdn', 'juejin', 'hackernews'];

export function publicKeywords(query) {
  const link = /(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]+(?::\d+)?[/?#]/u;
  const hasLink = query.split(/\s+/).some(term =>
    link.test(term) && !/^site:[\p{L}\p{N}.-]+(?:\/[\p{L}\p{N}._/-]*)?$/iu.test(term));
  if (!query || query.startsWith('--') || hasLink || /[\x00-\x1f]|\/\//.test(query) ||
      /(?:token|secret|password|authorization|cookie|api[_-]?key|session(?:id)?|signature|\bsid)\s*[:=]/i.test(query)) {
    throw Error('Use public keywords only. Pass a clean public HTTPS link to --read separately.');
  }
  return query;
}

export function parseReply(output, engine) {
  // Some providers write progress to stdout before the JSON envelope.
  const start = output.search(/^\{/m);
  if (start < 0) throw Error('Missing JSON response.');
  const reply = JSON.parse(output.slice(start));
  if (reply.status === 'restricted') {
    throw Object.assign(Error('Search provider requires verification or limits access.'), { code: 'PROVIDER_RESTRICTED' });
  }
  if (reply.status !== 'ok') throw Error(reply.error?.message || 'Invalid search response.');
  const { partialFailures, results, engines } = reply.data;
  if (partialFailures.length) throw Error(partialFailures[0].message);
  if (engines.length !== 1 || engines[0] !== engine) throw Error('Unexpected source engine.');
  return results;
}

export function options(args) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    region: { type: 'string' }, engines: { type: 'string' },
    limit: { type: 'string', default: '10' }, 'links-only': { type: 'boolean' }
  } });
  const query = publicKeywords(positionals.join(' ').trim());
  const region = values.region ?? 'all';
  const limit = Number(values.limit);
  if (!['cn', 'global', 'all'].includes(region)) throw Error('Choose cn, global or all.');
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw Error('Limit must be an integer from 1 to 50.');
  if (values.engines !== undefined && (values.region || values['links-only'])) {
    throw Error('--engines cannot be combined with --region or --links-only.');
  }
  const engines = values.engines === undefined
    ? defaults[region] ?? [...defaults.global, ...defaults.cn]
    : [...new Set(values.engines.split(',').map(v => v.trim().toLowerCase()))];
  if (engines.some(engine => !supported.includes(engine))) throw Error('Choose from: ' + supported.join(', '));
  return { query, region, limit, engines, linksOnly: !!values['links-only'] };
}

// These are browser destinations, never evidence that a search succeeded.
const routes = {
  cn: {
    baidu: 'www.baidu.com/s?wd=',
    bingCN: 'cn.bing.com/search?ensearch=0&q=',
    bingINT: 'cn.bing.com/search?ensearch=1&q=',
    so360: 'www.so.com/s?q=',
    sogou: 'www.sogou.com/web?query=',
    wechat: 'weixin.sogou.com/weixin?type=2&query=',
    toutiao: 'so.toutiao.com/search?keyword=',
    jisilu: 'www.jisilu.cn/explore/?keyword='
  },
  global: {
    google: 'www.google.com/search?q=',
    googleHK: 'www.google.com.hk/search?q=',
    duckduckgo: 'duckduckgo.com/?q=',
    yahoo: 'search.yahoo.com/search?p=',
    startpage: 'www.startpage.com/sp/search?query=',
    brave: 'search.brave.com/search?q=',
    ecosia: 'www.ecosia.org/search?q=',
    qwant: 'www.qwant.com/?q=',
    wolframAlpha: 'www.wolframalpha.com/input?i='
  }
};

export function links(query, region) {
  const selected = region === 'all' ? { ...routes.cn, ...routes.global } : routes[region];
  return Object.entries(selected).map(([name, path]) => ({
    name, url: 'https://' + path + encodeURIComponent(query)
  }));
}

function keyFor(href) {
  const url = URL.parse(href);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
  if (!url.hash.startsWith('#/') && !url.hash.startsWith('#!')) url.hash = '';
  for (const name of [...url.searchParams.keys()]) {
    if (/^(utm_.*|fbclid|gclid|msclkid)$/i.test(name)) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  return url.href;
}

export function merge(batches, limit) {
  const unique = new Map();
  for (const { engine, hits } of batches) {
    for (const [rank, hit] of hits.entries()) {
      const key = keyFor(hit.url);
      if (!key) continue;
      const entry = unique.get(key) ?? {
        title: (hit.title || hit.url).replace(/<\/?em>/gi, ''), url: hit.url,
        description: (hit.description || '').replace(/<\/?em>/gi, ''), engines: [], score: 0
      };
      // Keep an observed URL, since rewriting signed URLs can break them.
      if (hit.url.length < entry.url.length) entry.url = hit.url;
      if (entry.engines.includes(engine)) continue;
      entry.engines.push(engine);
      entry.score += 1 / (61 + rank);
      unique.set(key, entry);
    }
  }
  return [...unique.values()].sort((a, b) => b.score - a.score)
    .slice(0, limit).map(({ score, ...entry }) => entry);
}

export async function collect(config, search) {
  const { query, region, engines, limit, linksOnly } = config;
  const manualLinks = links(query, region);
  if (linksOnly) return { query, status: 'links_only', coverage: [], results: [], manualLinks };
  const batches = [];
  for (let i = 0; i < engines.length; i += 3) {
    const group = await Promise.all(engines.slice(i, i + 3).map(async engine => {
      try {
        const hits = (await search(engine, query, limit)).filter(hit => keyFor(hit?.url));
        return { engine, hits, status: hits.length ? 'ok' : 'empty' };
      } catch (error) {
        return { engine, hits: [], status: 'failed', reason: error.message };
      }
    }));
    batches.push(...group);
  }
  const results = merge(batches, limit);
  const coverage = batches.map(({ hits, ...info }) => ({ ...info, count: hits.length }));
  const failures = coverage.filter(c => c.status === 'failed').length;
  let status = results.length ? 'ok' : 'empty';
  if (failures) status = failures === engines.length ? 'failed' : 'partial';
  return { query, status, coverage, results, manualLinks };
}
