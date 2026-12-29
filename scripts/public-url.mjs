import { isIP } from 'node:net';
import sites from './sites.json' with { type: 'json' };

export function matchesHost(host, domains) {
  return domains.some(domain => host === domain || host.endsWith('.' + domain));
}

export function platform(host) {
  return sites.find(site => matchesHost(host, site.domains));
}

export function publicHost(host) {
  return !!host && host.length <= 253 && host.includes('.') && !isIP(host) &&
    !/\.(?:localhost|local|internal|lan|home\.arpa|onion)$/.test(host) &&
    host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

const tracking = /^(?:utm_.*|fbclid|gclid|msclkid|spm|igsh|igshid|share_source|share_medium|vd_source|ref_src)$/i;
const contentId = /^(?:id|p|page|pid|v|bvid|aid|item_?id|sku_?id|video_?id|note_?id|story_fbid|fbid|lang|locale|t|s|index|list|post_?id|article_?id)$/i;
const account = /(?:^|\/)(?:(?:log|sign)[-_]?(?:in|out|up)|website-login|oauth2?|authorize|auth\/callback|magic[-_]?link|verify[-_]?email|email[-_]?verification|reset[-_]?password|password[\/_-]reset)(?:[/.;]|$)/i;
const action = /(?:^|\/)(?:unsubscribe|activate|confirm|delete|checkout|purchase)(?:[/.;]|$)/i;

export function publicUrl(raw) {
  const reject = () => { throw Error('Use a clean, public HTTPS permalink without secrets or account actions.'); };
  if (typeof raw !== 'string' || raw.length > 4096 || !/^https:\/\/[^/?#@%\\\s]+(?:[/?#]|$)/i.test(raw) ||
      /[\\\s\x00-\x1f\x7f]/.test(raw)) reject();
  const url = URL.parse(raw);
  if (!url || url.port || url.username || url.password || !publicHost(url.hostname)) reject();
  let path;
  try { path = decodeURIComponent(url.pathname); } catch { reject(); }
  if (account.test(path) || action.test(path) || /[\\\x00-\x1f]|%[a-f0-9]{2}/i.test(path)) reject();
  url.hash = '';
  for (const [name, value] of [...url.searchParams]) {
    if (tracking.test(name)) url.searchParams.delete(name);
    else if (!contentId.test(name) || !/^[\p{L}\p{N}_.-]{1,128}$/u.test(value)) reject();
  }
  return url;
}
