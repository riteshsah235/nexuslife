// Operational helpers: client address behind the hosting proxy, and error logs
// that never carry message content, tokens or email addresses.

const IP_RE = /^[0-9a-fA-F:.]{2,45}$/;

// On Render every request reaches the app through Render's proxy (fronted by
// Cloudflare), so the socket address is the proxy, not the visitor. Without
// this, all logged-out visitors share one rate-limit bucket.
// Only trusted when trustProxy is on (production on Render).
export function clientAddress(req, { trustProxy = false } = {}) {
  const socket = req.socket?.remoteAddress || 'unknown';
  if (!trustProxy) return socket;
  const h = req.headers || {};
  // Cloudflare overwrites cf-connecting-ip with the real visitor address.
  const cf = String(h['cf-connecting-ip'] || '').trim();
  if (IP_RE.test(cf)) return cf;
  const first = String(h['x-forwarded-for'] || '').split(',')[0].trim();
  return IP_RE.test(first) ? first : socket;
}

const REDACTIONS = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
  [/\b(?:gsk|sk|ghp|gho|github_pat|GOCSPX|AIza)[-_A-Za-z0-9]{8,}/g, '[secret]'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[token]'],
  [/postgres(?:ql)?:\/\/\S+/gi, '[database-url]'],
  [/https?:\/\/\S+/g, '[url]'],
  [/\b\d{6,}\b/g, '[number]'],
];

export function redactForLog(text, max = 200) {
  let s = String(text ?? '');
  for (const [re, rep] of REDACTIONS) s = s.replace(re, rep);
  return s.length > max ? s.slice(0, max) + '…' : s;
}

// One JSON line per error so Render's log search can filter it. No request
// bodies, headers, cookies or user ids are logged.
export function logError(context, err, { write = (line) => console.error(line) } = {}) {
  const stackTop = String(err?.stack || '').split('\n').slice(1, 3).map((l) => l.trim().replace(/\(.*[\\/](src[\\/][^)]+)\)/, '($1)'));
  const entry = {
    level: 'error',
    at: new Date().toISOString(),
    context: redactForLog(context, 120),
    name: err?.name || 'Error',
    code: typeof err?.code === 'string' ? err.code.slice(0, 40) : undefined,
    message: redactForLog(err?.message ?? err),
    stack: stackTop.map((l) => redactForLog(l, 160)),
  };
  write(JSON.stringify(entry));
  return entry;
}

export class BodyTooLarge extends Error {
  constructor() { super('Request body too large'); this.name = 'BodyTooLarge'; this.status = 413; }
}
