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

function xPost(url) {
  if (!/^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/.test(url.hostname)) return;
  return /^\/([a-z0-9_]{1,15})\/status\/(\d{1,20})\/?$/i.exec(url.pathname);
}

function extractEmbed(bytes, id) {
  const data = JSON.parse(bytes.toString('utf8'));
  const canonical = URL.parse(data?.url);
  if (!canonical || xPost(canonical)?.[2] !== id || typeof data.html !== 'string') return { status: 'no_content' };
  const $ = loadBuffer(Buffer.from(data.html), { encoding: { defaultEncoding: 'utf-8' } });
  $('script,style').remove();
  const description = clean($('blockquote.twitter-tweet p').first().text()).slice(0, 1200);
  return description ? { status: 'metadata', source: 'oembed', title: clean(data.author_name).slice(0, 300), description }
    : { status: 'no_content' };
}

function accessWall(heading, lead) {
  if (/^(?:access denied|forbidden|403\b)/i.test(heading || lead)) return 'forbidden';
  if (/^(?:captcha\b|just a moment\.\.\.|human verification)/i.test(heading || lead) ||
      /安全验[证證]|安全驗證|请完成验证|人機驗證|verify (?:that )?you are (?:a )?human|complete the captcha/i.test(heading + ' ' + lead)) {
    return 'verification_required';
  }
  if (/^(?:(?:please )?(?:log ?in|sign ?in|登入|登录)(?:\s|$|[•|–-])|账号登录|賬號登入)/i.test(heading) ||
      /(?:log ?in|sign ?in) to (?:continue|view|read|see|access)|请先登录|請先登入|(?:登录|登入)(?:后|後|才可|即可)(?:查看|繼續|继续|閱讀|阅读|瀏覽|浏览)/i.test(lead)) {
    return 'login_required';
  }
}

function extract(bytes, type, url) {
  const charset = type.match(/charset=["']?([a-z0-9_-]+)/i)?.[1];
  const $ = loadBuffer(bytes, { encoding: { defaultEncoding: 'utf-8', transportLayerEncodingLabel: charset } });
  const meta = name => clean($('meta[property="' + name + '"],meta[name="' + name + '"]').first().attr('content'));
  const heading = clean($('title').first().text());
  const title = (meta('og:title') || heading || clean($('h1').first().text())).slice(0, 300);
  const description = (meta('og:description') || meta('description') || meta('twitter:description')).slice(0, 1200);
  $('script,style,noscript,template,svg,iframe,nav,footer,aside,[hidden],[aria-hidden="true"]').remove();
  const lead = clean($('body').text()).slice(0, 260);
  const gate = accessWall(heading, lead);
  if (gate) return { status: gate };
  if ($('form input[type="password"]').length && !$('article').length) return { status: 'login_required' };
  $('form').remove();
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

function sameDestination(current, next) {
  if (next.hostname.replace(/^www\./, '') === current.hostname.replace(/^www\./, '')) return true;
  return current.hostname === 'www.xiaohongshu.com' && next.hostname === 'www.rednote.com' &&
    /^\/explore\/[a-f0-9]{24}$/i.test(current.pathname) && current.pathname === next.pathname && !next.search;
}

export async function readPublic(raw, send = request, { signal: deadline, allowHost } = {}) {
  let url = publicUrl(raw);
  const post = xPost(url);
  // X publishes the same public post as a script-free text preview in our output.
  const embed = post && new URL('https://publish.x.com/oembed?url=' +
    encodeURIComponent('https://twitter.com/' + post[1] + '/status/' + post[2]));
  const timeout = AbortSignal.timeout(7500);
  const signal = deadline ? AbortSignal.any([timeout, deadline]) : timeout;
  const result = status => ({ status, url: url.href });
  try {
    for (let hop = 0; hop <= 3; hop++) {
      const response = await send(embed || url, {
        agent, signal, headers: {
          Accept: embed ? 'application/json' : 'text/html,application/xhtml+xml,text/plain',
          'Accept-Encoding': 'gzip, br, deflate',
          'User-Agent': 'Wide-Search/1.2 (Node.js; +https://github.com/Jaydenlao0210/wide-search)'
        }
      });
      const { statusCode: code, headers } = response;
      if (code !== 200) {
        response.destroy();
        if ([301, 302, 303, 307, 308].includes(code) && headers.location) {
          const next = URL.parse(headers.location, url);
          if (next && /\/(?:login|website-login|signin|sign-in)(?:\/|$)/i.test(next.pathname)) {
            return result('login_required');
          }
          if (embed || !next || !sameDestination(url, next) || (allowHost && !allowHost(next.hostname))) {
            return result('redirect_blocked');
          }
          try { url = publicUrl(next.href); } catch { return result('redirect_blocked'); }
          continue;
        }
        return result(({ 401: 'login_required', 403: 'forbidden', 429: 'rate_limited' })[code] || 'unavailable');
      }
      const type = headers['content-type'] ?? '';
      if (embed && !/^application\/json(?:\s*;|$)/i.test(type)) {
        response.destroy();
        return result('no_content');
      }
      if (!embed && !/^(?:text\/(?:html|plain)|application\/xhtml\+xml)(?:\s*;|$)/i.test(type)) {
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
      if (embed) return { url: url.href, ...extractEmbed(bytes, post[2]) };
      if (/^text\/plain/i.test(type)) {
        const text = bytes.toString('utf8').trim();
        const gate = accessWall('', clean(text.slice(0, 260)));
        if (gate) return result(gate);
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
