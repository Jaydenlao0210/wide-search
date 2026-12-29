import { get } from 'node:https';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { loadBuffer } from 'cheerio';
import { RequestFilteringHttpsAgent } from 'request-filtering-agent';
import { platform, publicUrl } from './public-url.mjs';

// Validate the address used by the socket, including fresh DNS answers on every hop.
const agent = new RequestFilteringHttpsAgent({ keepAlive: false, rejectUnauthorized: true });
const maxBytes = 2 * 1024 * 1024;
const clean = value => (value ?? '').replace(/\s+/g, ' ').trim();

function request(url, options) {
  return new Promise((resolve, reject) => get(url, options, resolve).on('error', reject));
}

function extract(bytes, type, url) {
  const charset = type.match(/charset=["']?([a-z0-9_-]+)/i)?.[1];
  const $ = loadBuffer(bytes, { encoding: { defaultEncoding: 'utf-8', transportLayerEncodingLabel: charset } });
  const meta = name => clean($('meta[property="' + name + '"],meta[name="' + name + '"]').first().attr('content'));
  const heading = clean($('title').first().text());
  const title = (meta('og:title') || heading || clean($('h1').first().text())).slice(0, 300);
  const description = (meta('og:description') || meta('description') || meta('twitter:description')).slice(0, 1200);
  $('script,style,noscript,template,svg,iframe,nav,footer,form,aside,[hidden],[aria-hidden="true"]').remove();
  const lead = clean($('body').text()).slice(0, 260);
  const gate = heading + ' ' + lead;
  if (/captcha|安全验[证證]|安全驗證|请完成验证|verify (?:that )?you are human|just a moment\.\.\.|人機驗證/i.test(gate)) {
    return { status: 'verification_required' };
  }
  if (/^(access denied|forbidden|403\b)/i.test(heading || lead)) return { status: 'forbidden' };
  if (/^(?:(?:log ?in|sign ?in|登入|登录)(?:\s|$|[•|–-])|账号登录|賬號登入)/i.test(heading) ||
      /(?:please |must |^)(?:log ?in|sign ?in) to (?:continue|view|read|see)|(?:请先|請先)?(?:登录|登入)(?:后|後|才可|即可)(?:查看|繼續|继续|閱讀|阅读|瀏覽|浏览)/i.test(lead)) {
    return { status: 'login_required' };
  }
  // These shells often contain a sign-up banner or recommendations instead of the post.
  const preview = description ? { status: 'metadata', title, description } : { status: 'no_content' };
  if (platform(url.hostname)) return preview;
  $('br,p,div,h1,h2,h3,li,tr,section').after(' ');
  const main = $('article,main,[role="main"],.article-content,.post-content').first();
  const text = clean(main.length ? main.text() : $('body p').map((_, el) => $(el).text()).get().join(' '));
  if (text.length >= (main.length ? 20 : 100)) {
    return { status: 'text', title, text: text.slice(0, 4000), truncated: text.length > 4000 };
  }
  return preview;
}

export async function readPublic(raw, send = request) {
  let url = publicUrl(raw);
  const signal = AbortSignal.timeout(7500);
  const result = status => ({ status, url: url.href });
  try {
    for (let hop = 0; hop <= 3; hop++) {
      const response = await send(url, {
        agent, signal, headers: {
          Accept: 'text/html,application/xhtml+xml,text/plain', 'Accept-Encoding': 'gzip, br, deflate',
          'User-Agent': 'Wide-Search/1.2 (Node.js; +https://github.com/Jaydenlao0210/wide-search)'
        }
      });
      const { statusCode: code, headers } = response;
      if (code !== 200) {
        response.destroy();
        if ([301, 302, 303, 307, 308].includes(code) && headers.location) {
          const next = URL.parse(headers.location, url);
          if (next && /\/(?:login|signin|sign-in|accounts\/login|i\/flow\/login)(?:\/|$)/i.test(next.pathname)) {
            return result('login_required');
          }
          if (!next || next.hostname.replace(/^www\./, '') !== url.hostname.replace(/^www\./, '')) {
            return result('redirect_blocked');
          }
          try { url = publicUrl(next.href); } catch { return result('redirect_blocked'); }
          continue;
        }
        return result(({ 401: 'login_required', 403: 'forbidden', 429: 'rate_limited' })[code] || 'unavailable');
      }
      const type = headers['content-type'] ?? '';
      if (!/^(?:text\/(?:html|plain)|application\/xhtml\+xml)(?:\s*;|$)/i.test(type)) {
        response.destroy();
        return result('unsupported');
      }
      let size = 0;
      const chunks = [];
      for await (const chunk of response) {
        size += chunk.length;
        if (size > maxBytes) return result('too_large');
        chunks.push(chunk);
      }
      let bytes = Buffer.concat(chunks);
      const encoding = headers['content-encoding']?.toLowerCase();
      if (encoding && encoding !== 'identity') {
        const decoders = { gzip: gunzipSync, br: brotliDecompressSync, deflate: inflateSync };
        if (!Object.hasOwn(decoders, encoding)) return result('unsupported');
        bytes = decoders[encoding](bytes, { maxOutputLength: maxBytes });
      }
      if (/^text\/plain/i.test(type)) {
        const text = bytes.toString('utf8').trim();
        return text ? { ...result('text'), text: text.slice(0, 4000), truncated: text.length > 4000 } : result('no_content');
      }
      return { url: url.href, ...extract(bytes, type, url) };
    }
    return result('redirect_blocked');
  } catch (error) {
    if (error.code === 'ERR_BUFFER_TOO_LARGE') return result('too_large');
    return result(signal.aborted || error.name === 'AbortError' ? 'timeout' : 'failed');
  }
}
