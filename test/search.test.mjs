import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { options, links, merge, collect } from '../scripts/core.mjs';

test('the installed HTML parser handles nested result selectors', async () => {
  const { load } = await import('cheerio');
  const find = load('<div class="result"><a href="/jobs">Job <em>42</em></a></div>');
  assert.equal(find('.result a[href]').first().text(), 'Job 42');
});

test('the CLI parser accepts a progress line before JSON', async () => {
  const { parseReply } = await import('../scripts/core.mjs');
  const data = { engines: ['juejin'], results: [{ title: 'Found' }], partialFailures: [] };
  const output = '✅ Juejin search completed\n' + JSON.stringify({ status: 'ok', data }, null, 2);
  assert.deepEqual(parseReply(output, 'juejin'), data.results);
  assert.throws(() => parseReply(output, 'bing'));
  assert.throws(() => parseReply('no JSON', 'bing'));
  assert.throws(() => parseReply('{"status":"restricted"}', 'bing'), { code: 'PROVIDER_RESTRICTED' });
});

test('invalid inputs are rejected before any requests', () => {
  for (const args of [[], [' '], ['q', '--limit', '0'], ['q', '--limit', '2.5'],
    ['q', '--region', 'bad'], ['q', '--engines', 'fake'], ['--', '--spawn'],
    ['q', '--engines', 'bing,'], ['q', '--region', 'cn', '--engines', 'brave']]) {
    assert.throws(() => options(args), args.join(' '));
  }
});

test('common pasted credentials and signed links do not become general queries or echoed errors', () => {
  for (const query of ['newsletter xsec_token=privateFixture', 'Authorization: Bearer privateFixture',
    'go to https://example.org/?id=privateFixture', 'Cookie: sid=privateFixture', 'api_key=privateFixture']) {
    assert.throws(() => options([query]), error => !error.message.includes('privateFixture'));
  }
  assert.equal(options(['OAuth token management']).query, 'OAuth token management');
});

test('schemeless links stay out of keyword searches while public site filters still work', () => {
  for (const query of ['example.org/verify?code=privateFixture', '//example.org/anything?sid=privateFixture',
    'check 例子.公司/驗證?key=privateFixture', 'see www.example.org:443/profile/privateFixture',
    'site:example.org/?ticket=privateFixture', 'what about sid=privateFixture']) {
    assert.throws(() => options([query]), error => !error.message.includes('privateFixture'));
  }
  assert.equal(options(['site:instagram.com/p/ NASA']).query, 'site:instagram.com/p/ NASA');
});

test('region and explicit selections do not send duplicate requests', () => {
  assert.deepEqual(options(['q', '--engines', 'bing,bing,brave']).engines, ['bing', 'brave']);
  assert.deepEqual(options(['q', '--region', 'cn']).engines, ['baidu', 'sogou']);
});

test('17 manual destinations round-trip Chinese, spaces, C++, & and #', () => {
  const query = '澳門 C++ & C# "外包"';
  const all = links(query, 'all');
  assert.equal(all.length, 17);
  assert.equal(new Set(all.map(x => x.url)).size, 17);
  assert.equal(links(query, 'cn').length, 8);
  assert.equal(links(query, 'global').length, 9);
  for (const item of all) {
    const url = new URL(item.url);
    assert.equal(url.protocol, 'https:');
    assert.ok([...url.searchParams.values()].includes(query));
  }
});

test('count each engine once, preserve meaningful parameters, filter bad links', () => {
  const hit = url => ({ title: 'Offer', url, description: 'Public request' });
  const results = merge([
    { engine: 'bing', hits: [hit('https://a.test/'), hit('https://a.test/'),
      hit('https://b.test/p?id=1&utm_source=ad#top'), hit('https://b.test/p?id=2')] },
    { engine: 'brave', hits: [hit('javascript:alert(0)'), hit('https://b.test/p?id=1'),
      hit('https://user:pass@a.test/'), hit('bad url'), hit('https://c.test/')] }
  ], 10);
  assert.equal(results.length, 4);
  assert.equal(results[0].url, 'https://b.test/p?id=1');
  assert.deepEqual(results[0].engines, ['bing', 'brave']);
  assert.equal(results[1].engines.length, 1);
  assert.ok(results.some(r => r.url.endsWith('?id=2')));
});

test('one failed engine and one empty response do not hide a valid result', async () => {
  const config = options(['q', '--engines', 'bing,baidu,brave', '--limit', '1']);
  const report = await collect(config, async engine => {
    if (engine === 'bing') throw new Error('timeout');
    if (engine === 'baidu') return [];
    return [{ title: 'Found', url: 'https://a.test/' }];
  });
  assert.equal(report.status, 'partial');
  assert.deepEqual(report.coverage.map(c => c.status), ['failed', 'empty', 'ok']);
  assert.equal(report.results.length, 1);
  assert.equal((await collect(config, async () => [])).status, 'empty');
  assert.equal((await collect(config, async () => { throw Error('failed'); })).status, 'failed');
});

test('offline command works from a different directory without running a search', () => {
  const script = fileURLToPath(new URL('../scripts/search.mjs', import.meta.url));
  const raw = execFileSync(process.execPath, [script, '繁中 & automation', '--links-only'],
    { cwd: fileURLToPath(new URL('../scripts/', import.meta.url)), encoding: 'utf8' });
  const result = JSON.parse(raw);
  assert.equal(result.status, 'links_only');
  assert.deepEqual(result.coverage, []);
  assert.deepEqual(result.results, []);
  assert.equal(result.manualLinks.length, 17);
});
