import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/search.mjs', import.meta.url));
function run(...args) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: fileURLToPath(new URL('.', import.meta.url)), encoding: 'utf8',
    env: { ...process.env, ALLOWED_SEARCH_ENGINES: 'none' }, timeout: 5000, windowsHide: true
  });
}

test('login returns only a browser destination, even outside the skill folder', () => {
  const result = run('--login', ' IG ');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    status: 'browser_required', url: 'https://www.instagram.com/accounts/login/',
    home: 'https://www.instagram.com/'
  });
});

test('short names and Chinese variants select the intended HTTPS entry', async () => {
  const { loginTarget } = await import('../scripts/login.mjs');
  for (const [names, url, home] of [
    [['IG', 'instagram'], 'https://www.instagram.com/accounts/login/', 'https://www.instagram.com/'],
    [['FB', 'Facebook', '臉書'], 'https://www.facebook.com/login/', 'https://www.facebook.com/'],
    [['X', 'Twitter', '推特'], 'https://x.com/i/flow/login', 'https://x.com/'],
    [['B站', 'bilibili', '哔哩哔哩'], 'https://passport.bilibili.com/login', 'https://www.bilibili.com/'],
    [['淘寶', '淘宝', 'Taobao'], 'https://login.taobao.com/member/login.jhtml', 'https://www.taobao.com/'],
    [['抖音', 'Douyin'], 'https://www.douyin.com/', 'https://www.douyin.com/'],
    [['小紅書', '小红书', 'xhs', 'xiaohongshu'], 'https://www.xiaohongshu.com/explore', 'https://www.xiaohongshu.com/']
  ]) {
    for (const name of names) {
      assert.deepEqual(loginTarget(name), { status: 'browser_required', url, home }, name);
    }
  }
});

test('other sites use only their own HTTPS homepage, even for IDNs and action paths', async () => {
  const { loginTarget } = await import('../scripts/login.mjs');
  for (const [input, home] of [
    ['Docs.Python.org', 'https://docs.python.org/'],
    ['https://example.com/account/logout', 'https://example.com/'],
    ['https://例子.公司/', 'https://xn--fsqu00a.xn--55qx5d/'],
    ['bücher.de', 'https://xn--bcher-kva.de/'],
    ['https://x.com.example.org/', 'https://x.com.example.org/']
  ]) {
    assert.deepEqual(loginTarget(input), { status: 'browser_required', url: home, home });
  }
});

test('malformed or sensitive inputs cannot become a destination or leak in errors', async () => {
  const { loginTarget } = await import('../scripts/login.mjs');
  for (const input of [
    '', '  ', 'a brand', 'constructor', 'https://', '//example.com', 'http://example.com',
    'javascript:alert(1)', 'file:///tmp/file', 'https:///example.com', 'https://x.com\\@example.org',
    'https://person:private@example.org/', 'ig@example.org', 'https://@example.org',
    'https://example.com/?code=private', 'example.org/#private', 'example.org:8080',
    'example..org', '-bad.example', 'bad-.example', 'a_b.example', 'example.org\n.evil.org',
    'foo.localhost', 'printer.local', '127.1', '0x7f000001', 'https://[::1]/', '10.0.0.1',
    '%65xample.org', 'a'.repeat(64) + '.net'
  ]) {
    assert.throws(() => loginTarget(input), error => !error.message.includes('private'), input);
  }
});

test('login cannot be mixed with a query or search options and never echoes sensitive values', () => {
  for (const args of [
    ['--login'], ['--login', 'ig', '--links-only'], ['q', '--login', 'ig'],
    ['--login', 'ig', '--region', 'cn'], ['--login', 'ig', '--login', 'x'],
    ['--login', 'https://example.org/?code=private'], ['--login=private']
  ]) {
    const result = run(...args);
    assert.equal(result.status, 2, args.join(' '));
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.trim());
    assert.doesNotMatch(result.stderr, /private/);
  }
});

test('help cannot make a malformed login look successful', () => {
  for (const args of [['--login', '--help'], ['--login', 'ig', '--help'], ['--help', '--login', 'x']]) {
    const result = run(...args);
    assert.equal(result.status, 2, args.join(' '));
    assert.equal(result.stdout, '');
  }
  const help = run('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--login/);
});

test('a literal --login after the option terminator remains searchable text', () => {
  const result = run('--links-only', 'how to use', '--', '--login');
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, 'links_only');
  assert.equal(report.query, 'how to use --login');
});

test('legacy help invocations still stop before public search', () => {
  const result = run('why', '--', '--help');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^node scripts\/search\.mjs/);
});
