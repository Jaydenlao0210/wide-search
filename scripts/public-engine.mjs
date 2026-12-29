// Call the locked request service directly. Do not consult a running browser or daemon.
import axios from 'axios';
import { RequestFilteringHttpsAgent } from 'request-filtering-agent';
import { createOpenWebSearchRuntime } from '../node_modules/open-websearch/build/runtime/createRuntime.js';
import { publicHost } from './public-url.mjs';

// This worker serves one search. Providers can set their own headers and follow redirects manually.
const agent = new RequestFilteringHttpsAgent({ keepAlive: false, rejectUnauthorized: true });
let restricted = false;
axios.interceptors.request.use(config => {
  if (restricted) throw Error('Search provider requires verification.');
  const url = URL.parse(config.url, config.baseURL);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || !publicHost(url.hostname)) {
    throw Error('Unsupported search destination.');
  }
  config.headers.delete(['Cookie', 'Authorization', 'Proxy-Authorization']);
  delete config.auth;
  config.maxRedirects = 0;
  config.httpsAgent = agent;
  config.proxy = false;
  return config;
});

// Some providers swallow an access challenge and return [] or try another endpoint.
const denied = response => [401, 403, 429].includes(response?.status);
axios.interceptors.response.use(response => {
  const html = typeof response.data === 'string' ? response.data.slice(0, 65536) : '';
  if (denied(response) || /<form[^>]+id=["']challenge-form["']|<title[^>]*>\s*(?:Just a moment\.\.\.|Access Denied|安全验证|搜狗搜索验证|Verify you are (?:a )?human)/i.test(html)) {
    restricted = true;
    throw Error('Search provider requires verification.');
  }
  return response;
}, error => {
  if (denied(error.response)) restricted = true;
  throw error;
});

const [engine, query, limit] = process.argv.slice(2);
const data = await createOpenWebSearchRuntime().services.search.execute({
  query, engines: [engine], limit: Number(limit), searchMode: 'request'
});
console.log(JSON.stringify(restricted ? { status: 'restricted' } : { status: 'ok', data }));
