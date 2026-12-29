import { isIP } from 'node:net';
import sites from './sites.json' with { type: 'json' };

// Return only the origin. Never replay a pasted action path, query or fragment.
function homepage(site) {
  const match = /^(?:https:\/\/)?([^/:@%?#\\\s]+)(?:\/[^?#\\\s]*)?$/i.exec(site);
  const host = match && URL.parse('https://' + match[1])?.hostname;
  if (!host || host.length > 253 || !host.includes('.') || isIP(host) ||
      /\.(localhost|local|internal|lan|home\.arpa)$/.test(host) ||
      !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw Error('Provide a known site name or a public HTTPS domain without credentials, query or fragment.');
  }
  return 'https://' + host + '/';
}

export function loginTarget(input) {
  const site = input.trim();
  const known = sites.find(row => row.aliases.includes(site.toLowerCase()));
  if (known) return { status: 'browser_required', url: known.url, home: known.home };

  const home = homepage(site);
  return { status: 'browser_required', url: home, home };
}
