// Gmail connector. Read-only listing/parsing plus draft creation. Sending is
// implemented but can never run while SEND_ENABLED=false (policy blocks it
// and the gmail.send scope is not requested).

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

async function gfetch(accessToken, path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', ...(options.headers || {}) },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`gmail ${res.status}: ${text.slice(0, 200)}`);
  }
  return res.status === 204 ? null : res.json();
}

export async function listMessageIds(accessToken, { maxResults = 10, q = 'in:inbox newer_than:7d' } = {}) {
  const data = await gfetch(accessToken, `/messages?maxResults=${maxResults}&q=${encodeURIComponent(q)}`);
  return (data.messages || []).map((m) => m.id);
}

function header(headers, name) {
  const h = (headers || []).find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : '';
}

function decodeBody(part) {
  if (!part) return '';
  if (part.body && part.body.data) {
    return Buffer.from(part.body.data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  }
  for (const sub of part.parts || []) {
    if (sub.mimeType === 'text/plain') {
      const t = decodeBody(sub);
      if (t) return t;
    }
  }
  for (const sub of part.parts || []) {
    const t = decodeBody(sub);
    if (t) return t;
  }
  return '';
}

function listAttachments(part, out = []) {
  if (!part) return out;
  if (part.filename && part.body && part.body.attachmentId) {
    out.push({ filename: part.filename, mimeType: part.mimeType, size: part.body.size || 0 });
  }
  for (const sub of part.parts || []) listAttachments(sub, out);
  return out;
}

export async function getMessage(accessToken, id) {
  const m = await gfetch(accessToken, `/messages/${id}?format=full`);
  const headers = m.payload?.headers || [];
  return {
    id: m.id,
    threadId: m.threadId,
    from: header(headers, 'From'),
    to: header(headers, 'To'),
    subject: header(headers, 'Subject'),
    date: header(headers, 'Date'),
    snippet: m.snippet || '',
    bodyText: decodeBody(m.payload).slice(0, 20000),
    attachments: listAttachments(m.payload),
  };
}

function buildRawMessage({ to, subject, bodyText, threadId }) {
  const lines = [
    `To: ${to.join(', ')}`,
    `Subject: ${subject}`,
    'Content-Type: text/plain; charset=utf-8',
    '',
    bodyText,
  ];
  const raw = Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
  return threadId ? { raw, threadId } : { raw };
}

export async function createDraft(accessToken, { to, subject, bodyText, threadId }) {
  const message = buildRawMessage({ to, subject, bodyText, threadId });
  return gfetch(accessToken, '/drafts', { method: 'POST', body: JSON.stringify({ message }) });
}

export async function sendMessage(accessToken, { to, subject, bodyText, threadId }) {
  const message = buildRawMessage({ to, subject, bodyText, threadId });
  return gfetch(accessToken, '/messages/send', { method: 'POST', body: JSON.stringify(message) });
}
