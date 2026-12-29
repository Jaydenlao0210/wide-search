import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Exercise the actual locked adapters offline, including manual redirects in the provider.
const fixture = `
  import axios from 'axios';
  const [engine, redirect] = process.argv.slice(1);
  const seen = [];
  axios.defaults.headers.common.Authorization = 'test-fixture';
  axios.defaults.adapter = async config => {
    seen.push({
      protocol: new URL(config.url).protocol,
      credentials: config.headers.has('Cookie') || config.headers.has('Authorization') || !!config.auth,
      redirects: config.maxRedirects
    });
    if (engine === 'csdn') return { status: 200, data: {}, headers: {} };
    if (engine === 'duckduckgo') return {
      status: 200, data: '<html><form id="challenge-form">Verify you are a human</form></html>', headers: {}
    };
    if (seen.length === 1) return {
      status: 302, data: '', headers: { location: redirect + '://www.sogou.com/next', 'set-cookie': ['fixture=1'] }
    };
    return { status: 200, data: '<html></html>', headers: {} };
  };
  process.argv = [process.execPath, 'scripts/public-engine.mjs', engine, 'public test', '1'];
  await import('./scripts/public-engine.mjs');
  console.log(JSON.stringify(seen));
`;

function simulate(engine, redirect) {
  const raw = execFileSync(process.execPath, ['--input-type=module', '-e', fixture, engine, redirect], {
    cwd: fileURLToPath(new URL('../', import.meta.url)), windowsHide: true, encoding: 'utf8', timeout: 8000,
    env: { SystemRoot: process.env.SystemRoot, OPEN_WEBSEARCH_QUIET_STARTUP: 'true', SEARCH_MODE: 'request' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const [report, seen] = raw.trim().split('\n').slice(-2).map(line => JSON.parse(line));
  return { report, seen };
}

for (const [engine, redirect, count] of [['csdn', 'https', 1], ['sogou', 'https', 2], ['sogou', 'http', 1]]) {
  test(engine + ' uses anonymous HTTPS even on ' + redirect + ' redirect attempts', () => {
    const { seen } = simulate(engine, redirect);
    assert.equal(seen.length, count);
    assert.ok(seen.every(row => row.protocol === 'https:' && !row.credentials && row.redirects === 0));
  });
}

test('an engine verification page stops further requests and is never an empty success', () => {
  const { report, seen } = simulate('duckduckgo', 'https');
  assert.equal(seen.length, 1);
  assert.equal(report.status, 'restricted');
});
