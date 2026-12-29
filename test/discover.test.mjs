import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const discoverModule = () => import('../scripts/discover.mjs');
const hit = url => ({ url, title: 'Public report', description: 'Index snippet' });
const accessible = async url => ({ status: 'text', url, text: 'Source excerpt' });
const cli = fileURLToPath(new URL('../scripts/search.mjs', import.meta.url));

test('site search validates the whole request before dispatch and deduplicates aliases', async () => {
  const { siteOptions } = await discoverModule();
  const options = siteOptions(['--sites', 'IG,instagram,fb,臉書,X,B站,淘寶,抖音,小紅書,Python.org', 'Webb']);
  assert.deepEqual(options.sites.map(s => s.domains[0]), ['instagram.com', 'facebook.com',
    'x.com', 'bilibili.com', 'taobao.com', 'douyin.com', 'xiaohongshu.com', 'python.org']);
  assert.equal(siteOptions(['--sites', '例子.公司', '圖書']).sites[0].domains[0], 'xn--fsqu00a.xn--55qx5d');
  for (const args of [
    ['--sites', 'ig,'], ['--sites', 'ig,not a domain', 'q'], ['--sites', 'ig,127.0.0.1', 'q'],
    ['--sites', 'ig', 'https://example.org/?secret=42'], ['--sites', 'ig', 'xsec_token=private'],
    ['--sites', 'ig', 'example.org/verify?code=privateFixture'], ['--sites', 'ig', '//example.org/anything?sid=privateFixture'],
    ['--sites', 'ig', 'q', '--links-only'], ['--sites', 'ig', 'q', '--login', 'ig'],
    ['--sites', 'ig', 'q', '--limit', '0'], ['--sites', 'ig', 'q', '--limit', '11'],
    ['--sites', 'ig', 'q', '--engines', 'unknown'], ['--sites', 'ig', 'q', '--sites', 'fb'],
    ['--sites', 'ig', 'site:another.example q'], ['--sites', 'bad.example/action', 'q']
  ]) assert.throws(() => siteOptions(args), args.join(' '));
});

test('scopes hits by hostname, deduplicates tracking links and checks a direct page', async () => {
  const { discover, siteOptions } = await discoverModule();
  const report = await discover(siteOptions(['--sites', 'IG', 'NASA Webb']), async (engine, query) => {
    assert.equal(query, 'site:instagram.com NASA Webb');
    return ['https://instagram.com.example.org/p/A/', 'https://evilinstagram.com/p/B/',
      'https://www.instagram.com/accounts/login/', 'https://www.instagram.com/p/C/?utm_source=share',
      'https://www.instagram.com/p/C/', 'https://www.instagram.com/p/D/?token=private'].map(hit);
  }, accessible);
  assert.equal(report.status, 'ok');
  assert.equal(report.results.length, 1);
  assert.equal(report.results[0].url, 'https://www.instagram.com/p/C/');
  assert.equal(report.results[0].evidence.status, 'text');
  assert.equal(report.coverage[0].site, 'instagram.com');
  assert.doesNotMatch(JSON.stringify(report), /evilinstagram|example\.org|private/);
});

test('a blocked engine falls back, sites retain separate results and deterministic order', async () => {
  const { discover, siteOptions } = await discoverModule();
  const report = await discover(siteOptions(['--sites', 'x,小紅書', 'news', '--engines', 'duckduckgo,bing']), async (engine, query) => {
    if (engine === 'duckduckgo') throw Error('private provider detail');
    if (query.includes('x.com')) return [hit('https://twitter.com/news/status/33')];
    return [hit('https://www.rednote.com/explore/22')];
  }, async url => ({ status: 'metadata', description: 'Preview only', url }));
  assert.equal(report.status, 'ok');
  assert.deepEqual(report.coverage.map(row => row.site), ['x.com', 'xiaohongshu.com']);
  assert.deepEqual(report.coverage[0].attempts.map(row => row.status), ['failed', 'ok']);
  assert.deepEqual(report.results.map(row => row.evidence.status), ['metadata', 'metadata']);
  assert.doesNotMatch(JSON.stringify(report), /private provider detail/);
});

test('an inaccessible platform is never credited for another public source', async () => {
  const { discover, siteOptions } = await discoverModule();
  const report = await discover(siteOptions(['--sites', 'fb,b站', 'NASA', '--engines', 'duckduckgo']), async (engine, query) => {
    if (query.startsWith('site:facebook.com')) return [hit('https://www.facebook.com/NASA/posts/2')];
    if (query.startsWith('site:bilibili.com')) return [];
    if (query === 'NASA') return [hit('https://www.facebook.com/NASA/posts/2'), hit('https://www.nasa.gov/news/')];
    throw Error('Unexpected search');
  }, async url => url.includes('facebook') ? { status: 'login_required', url } : accessible(url));
  assert.equal(report.status, 'partial');
  assert.deepEqual(report.coverage.map(row => row.status), ['snippet_only', 'empty']);
  assert.equal(report.results[0].evidence.status, 'login_required');
  assert.equal(report.results[0].snippet, 'Index snippet');
  assert.deepEqual(report.alternatives.map(row => row.url), ['https://www.nasa.gov/news/']);
  assert.equal(report.alternatives[0].evidence.status, 'text');
});

test('strict scope and the read budget avoid unnecessary requests', async () => {
  const { discover, siteOptions } = await discoverModule();
  const opts = siteOptions(['--sites', 'example.org', 'topic', '--strict-sites', '--limit', '3']);
  const requests = [];
  const report = await discover(opts, async (engine, query) => {
    requests.push(query);
    return [1, 2, 3, 4].map(n => hit('https://example.org/' + n));
  }, accessible);
  assert.deepEqual(requests, ['site:example.org topic']);
  assert.equal(report.results.length, 3);
  assert.deepEqual(report.results.map(r => r.evidence.status), ['text', 'not_read', 'not_read']);
  assert.deepEqual(report.alternatives, []);
  const empty = await discover(opts, async () => [], accessible);
  assert.equal(empty.status, 'empty');
  assert.deepEqual(empty.alternatives, []);
  const failed = await discover(opts, async () => { throw Error('offline'); }, accessible);
  assert.equal(failed.status, 'failed');
});

test('all site lookups respect the engine allowlist and do not fall back to account tools', () => {
  const result = spawnSync(process.execPath, [cli, '--sites', 'ig,fb', 'public example'], {
    env: { ...process.env, ALLOWED_SEARCH_ENGINES: 'none' }, encoding: 'utf8', timeout: 6500, windowsHide: true
  });
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, 'failed');
  assert.equal(report.coverage.length, 2);
  assert.equal(report.results.length, 0);
  assert.doesNotMatch(result.stdout, /browser_required|accounts\/login|npm ci/);
});

test('an empty platform index can still expose the public post collection', async () => {
  const { discover, siteOptions } = await discoverModule();
  const calls = [];
  const report = await discover(siteOptions(['--sites', 'ig', 'NASA Webb', '--strict-sites']), async (engine, query) => {
    calls.push(query);
    return query === 'site:instagram.com/p/ NASA Webb' ? [hit('https://www.instagram.com/p/public/')] : [];
  }, accessible);
  assert.equal(report.status, 'ok');
  assert.deepEqual(calls, ['site:instagram.com NASA Webb', 'site:instagram.com/p/ NASA Webb']);
  assert.deepEqual(report.coverage[0].attempts.map(a => a.status), ['empty', 'ok']);
});

test('the concurrency and overall time budget also apply to unavailable sites', async () => {
  const { discover, siteOptions } = await discoverModule();
  const config = siteOptions(['--sites', 'a.org,b.org,c.org,d.org,e.org', 'topic']);
  let count = 0, peak = 0;
  const report = await discover(config, async (_, query) => {
    peak = Math.max(peak, ++count);
    await new Promise(resolve => setTimeout(resolve, 5));
    count--;
    return [hit('https://' + query.split(' ')[0].slice(5) + '/news')];
  }, accessible);
  assert.equal(report.status, 'ok');
  assert.equal(peak, 3);
  const end = await discover(config, () => { throw Error('unexpected'); }, accessible, AbortSignal.abort());
  assert.equal(end.status, 'failed');
  assert.ok(end.coverage.every(c => c.attempts.length === 0));
});

test('a provider outage cannot be mistaken for an exhaustive empty search', async () => {
  const { discover, siteOptions } = await discoverModule();
  const report = await discover(siteOptions(['--sites', 'docs.python.org,example.org', 'topic', '--strict-sites']),
    async (_, query) => {
      if (query.includes('example.org')) throw Error('offline');
      return [];
    }, accessible);
  assert.deepEqual(report.coverage.map(c => c.status), ['empty', 'failed']);
  assert.equal(report.status, 'partial');
});

test('a restricted index is not retried for public alternatives', async () => {
  const { discover, siteOptions } = await discoverModule();
  const calls = [];
  const report = await discover(siteOptions(['--sites', 'ig', 'topic']), async (engine, query) => {
    calls.push([engine, query]);
    if (engine === 'duckduckgo') throw Object.assign(Error('blocked'), { code: 'PROVIDER_RESTRICTED' });
    return query === 'topic' ? [hit('https://www.example.org/report')] : [];
  }, accessible);
  assert.equal(report.coverage[0].attempts[0].status, 'restricted');
  assert.equal(calls.filter(([engine]) => engine === 'duckduckgo').length, 1);
  assert.equal(report.alternatives[0].evidence.status, 'text');
});
