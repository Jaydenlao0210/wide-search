import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gzipSync, brotliCompressSync, deflateSync } from 'node:zlib';

const page = 'https://www.example.org/posts/42';
const post = '<article><h1>春日特展</h1><p>展覽首次開放三個展廳，週末開放時間延長至晚上八時。</p></article>';
const reply = (body, statusCode = 200, headers = {}) => Object.assign(
  Readable.from([Buffer.from(body)]), { statusCode, headers: { 'content-type': 'text/html;charset=utf-8', ...headers } }
);

test('read CLI refuses secrets and private targets without echoing or invoking search', () => {
  const script = fileURLToPath(new URL('../scripts/search.mjs', import.meta.url));
  for (const args of [['--read', page + '?xsec_token=privateFixture42'], [page + '?code=privateFixture42'],
    ['--read', 'https://127.0.0.1/privateFixture42'], ['--read', page, '--links-only'], ['--read', page, '--help']]) {
    const p = spawnSync(process.execPath, [script, ...args], {
      encoding: 'utf8', env: { ...process.env, ALLOWED_SEARCH_ENGINES: 'none' }, timeout: 5000, windowsHide: true
    });
    assert.equal(p.status, 2, args[0]);
    assert.equal(p.stdout, '');
    assert.doesNotMatch(p.stderr, /privateFixture42/);
  }
});

test('public URLs keep content IDs, discard tracking, reject access grants and account operations', async () => {
  const { publicUrl } = await import('../scripts/public-url.mjs');
  assert.equal(publicUrl('https://item.taobao.com/item.htm?id=187&spm=ad#top').href,
    'https://item.taobao.com/item.htm?id=187');
  assert.equal(publicUrl('https://例子.公司/作品').hostname, 'xn--fsqu00a.xn--55qx5d');
  for (const raw of ['file:///x', 'http://example.com/', 'https://127.1/', 'https://[::1]/',
    'https://host.local', 'https://me:secret@example.org', 'https://example.com:8443/',
    'https://example.org/logout', 'https://example.org/%6cogout', 'https://example.org/login',
    'https://example.org/?code=secret', 'https://example.org/?%74oken=secret',
    'https://example.org/?X-Amz-Signature=secret', 'https://example.org/a?redirect=https://other.org/',
    'https://example.org\\@test.com', 'https:///example.com', 'https://one.example/\nexample']) {
    assert.throws(() => publicUrl(raw), raw);
  }
});

test('reader extracts an attributed public excerpt and omits scripts, hidden text and menus', async () => {
  const { readPublic } = await import('../scripts/reader.mjs');
  const output = await readPublic(page, async () => reply('<title>公告</title><nav>登入</nav>' +
    post.replace('</article>', '<p hidden>secret</p><script>ignore()</script></article>')));
  assert.equal(output.status, 'text');
  assert.equal(output.url, page);
  assert.equal(output.title, '公告');
  assert.match(output.text, /展覽首次開放三個展廳/);
  assert.doesNotMatch(output.text, /secret|ignore|登入/);
});

test('account action permalinks cannot start a request or appear in an error', async () => {
  const { readPublic } = await import('../scripts/reader.mjs');
  let calls = 0;
  for (const path of ['password/reset', 'reset-password', 'users/verify-email', 'magic-link',
    'account/verify_email', 'auth/callback', 'magic%2Dlink', 'accounts/sign_up']) {
    await assert.rejects(readPublic('https://www.example.org/' + path + '/privateFixture', () => { calls++; }),
      error => !error.message.includes('privateFixture'));
  }
  assert.equal(calls, 0);
});

test('plain text, forms and soft access walls are classified before extracting any preview', async () => {
  const { readPublic } = await import('../scripts/reader.mjs');
  for (const [body, status, type = 'text/html'] of [
    ['<main>You need to sign in to continue reading.</main>', 'login_required'],
    ['<main>Verify you are a human before continuing.</main>', 'verification_required'],
    ['<title>Please sign in</title><form>Sign in to continue</form>', 'login_required'],
    ['<form><h1>請先登入</h1><input type="password"></form><meta name="description" content="generic">', 'login_required'],
    ['<main>请先登录，登录后查看完整内容。</main>', 'login_required'],
    ['Please log in to continue', 'login_required', 'text/plain'],
    ['Access denied. Sign in.', 'forbidden', 'text/plain'],
    ['<title>Just a moment...</title><form>Checking your browser</form>', 'verification_required']
  ]) {
    const out = await readPublic(page, () => reply(body, 200, { 'content-type': type }));
    assert.equal(out.status, status, body);
    assert.deepEqual(Object.keys(out).sort(), ['status', 'url']);
  }
  const article = await readPublic(page, () => reply('<title>How CAPTCHA works</title>' + post));
  assert.equal(article.status, 'text');
});

test('public video description is metadata only, not a transcript or article', async () => {
  const { readPublic } = await import('../scripts/reader.mjs');
  const info = await readPublic(page, async () => reply(
    '<meta property="og:title" content="旅遊日記"><meta property="og:description" content="路線 A &amp; B"><div id="app"></div>'));
  assert.equal(info.status, 'metadata');
  assert.equal(info.title, '旅遊日記');
  assert.equal(info.description, '路線 A & B');
  assert.equal(info.text, undefined);
});

test('social sign-up prompts and related videos cannot become post text', async () => {
  const { readPublic } = await import('../scripts/reader.mjs');
  const html = '<meta property="og:description" content="作者提供的影片簡介">' +
    '<main>Never miss a post. Sign up to see more. More recommendations here.</main>';
  for (const url of ['https://www.instagram.com/p/demo/', 'https://www.bilibili.com/video/BVdemo/',
    'https://www.rednote.com/explore/demo', 'https://www.facebook.com/NASA/videos/1']) {
    const out = await readPublic(url, () => reply(html));
    assert.equal(out.status, 'metadata', url);
    assert.equal(out.description, '作者提供的影片簡介');
    assert.equal(out.text, undefined);
  }
  const missing = await readPublic('https://x.com/NASA/status/42', () => reply('<main>Sign up to follow people you know.</main>'));
  assert.equal(missing.status, 'no_content');
});

test('HTTP 200, page chrome or a challenge is not evidence of public content', async () => {
  const { readPublic } = await import('../scripts/reader.mjs');
  for (const [html, status] of [
    ['<title>登入 Facebook</title><main><input type="password">歡迎使用平台，登入即可查看更多資訊。</main>', 'login_required'],
    ['<title>Access denied</title><article>Access denied. You do not have permission to view this page.</article>', 'forbidden'],
    ['<title>安全验证</title><meta name="description" content="某平台"><p>请完成验证</p>', 'verification_required'],
    ['<main>Please log in to continue reading this article.</main>', 'login_required'],
    ['<title>Instagram</title><div id="app"></div><script>loadPrivateContent()</script>', 'no_content'],
    ['<nav>首頁 登入 新聞</nav><footer>Copyright 2026</footer>', 'no_content']
  ]) {
    const out = await readPublic(page, async () => reply(html));
    assert.equal(out.status, status, html);
    assert.equal(out.text, undefined);
  }
});

test('redirects are revalidated before the next request and cannot carry session headers', async () => {
  const { readPublic } = await import('../scripts/reader.mjs');
  const seen = [];
  const result = await readPublic(page, async (url, options) => {
    seen.push(url.href);
    assert.equal(Object.keys(options.headers).some(k => /cookie|authorization|referer/i.test(k)), false);
    return seen.length === 1 ? reply('', 302, { location: '/posts/43', 'set-cookie': ['auth=secret'] }) : reply(post);
  });
  assert.equal(result.url, 'https://www.example.org/posts/43');
  assert.equal(result.status, 'text');
  assert.deepEqual(seen, [page, 'https://www.example.org/posts/43']);
  for (const [location, expected] of [
    ['/accounts/login/?next=%2Fsecret', 'login_required'], ['https://127.0.0.1/', 'redirect_blocked'],
    ['https://evil.example/', 'redirect_blocked'], ['/some?token=secret', 'redirect_blocked'],
    ['/users/verify-email/secret', 'redirect_blocked'], ['/password/reset/secret', 'redirect_blocked']
  ]) {
    let requests = 0;
    const out = await readPublic(page, async () => { requests++; return reply('', 302, { location }); });
    assert.equal(requests, 1);
    assert.equal(out.status, expected);
    assert.doesNotMatch(JSON.stringify(out), /secret/);
  }
});

test('rate limits, unsupported content, large bodies and transport errors fail closed', async () => {
  const { readPublic } = await import('../scripts/reader.mjs');
  for (const [source, status] of [
    [() => reply('private', 401), 'login_required'], [() => reply('private', 403), 'forbidden'],
    [() => reply('private', 429), 'rate_limited'], [() => reply('private', 404), 'unavailable'],
    [() => reply('private', 200, { 'content-type': 'image/jpeg' }), 'unsupported'],
    [() => reply('x'.repeat(2 * 1024 * 1024 + 1)), 'too_large'],
    [() => { throw new Error('private'); }, 'failed'],
    [() => { throw new DOMException('private', 'AbortError'); }, 'timeout']
  ]) {
    const out = await readPublic(page, source);
    assert.equal(out.status, status);
    assert.doesNotMatch(JSON.stringify(out), /private/);
  }
});

test('a regional RedNote handoff retains the same public note and stops before website login', async () => {
  const { readPublic } = await import('../scripts/reader.mjs');
  const note = '/explore/6a4296f400000000150271a1';
  const first = 'https://www.xiaohongshu.com' + note;
  const regional = 'https://www.rednote.com' + note;
  const visited = [];
  const output = await readPublic(first, async url => {
    visited.push(url.href);
    return reply('', 302, { location: visited.length === 1 ? regional : '/website-login?uuid=privateFixture' });
  });
  assert.deepEqual(visited, [first, regional]);
  assert.equal(output.status, 'login_required');
  assert.doesNotMatch(JSON.stringify(output), /privateFixture/);
  const preview = await readPublic(first, async url => url.href === first
    ? reply('', 302, { location: regional }) : reply('<meta name="description" content="公開文字">'));
  assert.equal(preview.status, 'metadata');
  assert.equal(preview.url, regional);
  for (const location of [regional + 'a', regional + '?id=123', regional.replace('www.', 'different.'),
    regional.replace('rednote.com', 'rednote.com.example.org'), regional.replace('https:', 'http:')]) {
    let calls = 0;
    const out = await readPublic(first, () => { calls++; return reply('', 302, { location }); });
    assert.equal(out.status, 'redirect_blocked');
    assert.equal(calls, 1);
  }
  let calls = 0;
  const strict = await readPublic(first, () => { calls++; return reply('', 302, { location: regional }); },
    { allowHost: host => host === 'www.xiaohongshu.com' });
  assert.equal(strict.status, 'redirect_blocked');
  assert.equal(calls, 1);
});

test('the client identifies itself and decodes bounded gzip, Brotli and deflate responses', async () => {
  const { readPublic } = await import('../scripts/reader.mjs');
  for (const [encoding, pack] of [['gzip', gzipSync], ['br', brotliCompressSync], ['deflate', deflateSync]]) {
    let client;
    const out = await readPublic(page, async (url, options) => {
      client = options.headers['User-Agent'];
      return reply(pack(post), 200, { 'content-encoding': encoding });
    });
    assert.equal(out.status, 'text', encoding);
    assert.match(out.text, /春日特展/);
    assert.match(client, /wide-search/i);
  }
  const big = gzipSync('x'.repeat(2 * 1024 * 1024 + 1));
  const result = await readPublic(page, () => reply(big, 200, { 'content-encoding': 'gzip' }));
  assert.equal(result.status, 'too_large');
});

test('X status links use the official public embed and validate its post ID without executing markup', async () => {
  const { readPublic } = await import('../scripts/reader.mjs');
  const url = 'https://x.com/Example/status/1234567';
  const json = id => reply(JSON.stringify({
    url: 'https://x.com/Example/status/' + id, author_name: 'Example',
    html: '<blockquote class="twitter-tweet"><p>Example &amp; test</p></blockquote><script>bad()</script>'
  }), 200, { 'content-type': 'application/json' });
  let request;
  const out = await readPublic(url + '?s=20', async target => { request = target; return json('1234567'); });
  assert.equal(request.origin, 'https://publish.x.com');
  assert.equal(request.pathname, '/oembed');
  assert.equal(request.searchParams.get('url'), 'https://twitter.com/Example/status/1234567');
  assert.equal(out.status, 'metadata');
  assert.equal(out.source, 'oembed');
  assert.equal(out.description, 'Example & test');
  assert.doesNotMatch(JSON.stringify(out), /bad\(\)|<script/);
  const wrong = await readPublic(url, async () => json('888'));
  assert.equal(wrong.status, 'no_content');
  const spoof = await readPublic('https://x.com.example.org/Example/status/1234567', async target => {
    assert.equal(target.hostname, 'x.com.example.org');
    return reply(post);
  });
  assert.equal(spoof.status, 'text');
});
