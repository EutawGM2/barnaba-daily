// The subscription slot (Phase 5, switched on later): paid newsletters forwarded to a Cloudflare Email Routing
// address arrive here. We keep only the sender, the subject and a "view online" link, and list them as headlines
// that link out. We never copy the newsletter's text.
//
// To switch it on (needs a domain on Cloudflare; Email Routing itself is free):
//   Cloudflare dashboard → your domain → Email → Email Routing → Routing rules → Create address
//   (e.g. news@yourdomain.com) → Action "Send to a Worker" → barnaba-daily.

const MAX_RAW = 2 * 1024 * 1024;

function storyId(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return 'nl' + (h >>> 0).toString(36) + s.length.toString(36);
}

function decodeHeader(v) {
  // =?utf-8?B?...?= and =?utf-8?Q?...?= encoded words
  return String(v || '').replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (m, cs, enc, text) => {
    try {
      const bytes = enc.toLowerCase() === 'b'
        ? Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
        : Uint8Array.from(text.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (x, hx) => String.fromCharCode(parseInt(hx, 16))), (c) => c.charCodeAt(0));
      return new TextDecoder(cs).decode(bytes);
    } catch { return m; }
  }).replace(/\s+/g, ' ').trim();
}

export function findViewOnline(raw) {
  // Undo quoted-printable line breaks and "=3D" so links can be found.
  const text = raw.replace(/=\r?\n/g, '').replace(/=3D/gi, '=');
  const links = [...text.matchAll(/<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]{0,300}?)<\/a>/gi)]
    .map((m) => ({ url: m[1].replace(/&amp;/g, '&'), label: m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() }));
  const view = links.find((l) => /view (it )?(in|on) (your )?(browser|web|online)|view online|read online|open in browser|web version|read on the web/i.test(l.label));
  if (view) return view.url;
  const plain = text.match(/(?:view|read)[^\n]{0,40}(?:online|browser|web)[^\n]{0,20}?(https?:\/\/\S+)/i);
  if (plain) return plain[1].replace(/[>)\]]+$/, '');
  const other = links.find((l) => !/unsubscribe|preferences|manage|privacy|mailto|twitter|facebook|instagram|linkedin/i.test(l.url + l.label));
  return other ? other.url : null;
}

export async function handleEmail(message, env) {
  const subject = decodeHeader(message.headers.get('subject')).slice(0, 300) || '(no subject)';
  const fromHeader = decodeHeader(message.headers.get('from'));
  const name = (fromHeader.match(/^"?([^"<]+?)"?\s*</) || [])[1] || message.from;
  let link = null;
  if (message.rawSize <= MAX_RAW) link = findViewOnline(await new Response(message.raw).text());
  const t = Math.floor(Date.now() / 1000);
  const url = link || `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(`subject:"${subject}"`)}`;
  const id = storyId(`${message.from}|${subject}|${message.headers.get('message-id') || t}`);
  await env.DB.prepare(
    `INSERT OR IGNORE INTO stories (id, url, title, title_key, summary, source, source_domain, image, tab, section, reason,
      is_top, priority, watch, tags, published_at, fetched_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?, NULL, 'newsletters', NULL, ?, 0, 0, NULL, NULL, ?, ?)`
  ).bind(id, url, subject, `nl:${id}`, name.slice(0, 200), (message.from.split('@')[1] || '').slice(0, 200),
    'From a newsletter you subscribe to.', t, t).run();
}
