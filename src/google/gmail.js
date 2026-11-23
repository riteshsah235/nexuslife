import{boundedResponseText}from'../boundedResponse.js';
// Gmail read and draft connector. gmail.compose permits sending, so this
// MVP intentionally contains no send implementation.

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

async function gfetch(accessToken, path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,redirect:'error',
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', ...(options.headers || {}) },
    signal: AbortSignal.timeout(30000),
  });
  if(!res.ok)throw Error('Gmail request unavailable');
  return res.status===204?null:JSON.parse(await boundedResponseText(res,1000000));
}

export async function listMessageIds(accessToken, { maxResults = 10, q = 'in:inbox newer_than:7d' } = {}) {
  if(!Number.isInteger(maxResults)||maxResults<1||maxResults>10||q!=='in:inbox newer_than:7d')throw Error('Unsupported bounded Gmail query');
  const data = await gfetch(accessToken, `/messages?maxResults=${maxResults}&q=${encodeURIComponent(q)}`);
  return (data.messages || []).map((m) => m.id);
}

function header(headers, name) {
  const h = (headers || []).find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : '';
}

function decodeBody(part) {
  if (!part) return '';
  if(part.filename)return '';
  if (['text/plain','text/html'].includes(part.mimeType) && part.body && part.body.data) {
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
    out.push({ filename: part.filename, mimeType: part.mimeType, size: part.body.size || 0, attachmentId:part.body.attachmentId,partId:part.partId });
  }
  for (const sub of part.parts || []) listAttachments(sub, out);
  return out;
}

export async function getMessage(accessToken, id) {
  if(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,500}$/.test(id))throw Error('Invalid message source');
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


// Read only a provider-bound attachment. The body is bounded while streaming,
// before JSON/base64 allocation and before the isolated PDF parser sees it.
export async function getPdfAttachment(accessToken,messageId,attachmentId){
 if(!/^[A-Za-z0-9_-]{1,500}$/.test(messageId)||!/^[A-Za-z0-9_-]{1,1000}$/.test(attachmentId))throw Error('Invalid attachment source');
 const response=await fetch(`${BASE}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,{headers:{authorization:`Bearer ${accessToken}`},redirect:'error',signal:AbortSignal.timeout(30000)});
 if(!response.ok)throw Error('Attachment unavailable from Gmail');
 const declared=Number(response.headers.get('content-length'));if(declared>700000)throw Error('Attachment response exceeds size limit');
 const reader=response.body?.getReader();if(!reader)throw Error('Attachment response unavailable');let chunks=[],size=0;
 try{while(true){const{done,value}=await reader.read();if(done)break;size+=value.length;if(size>700000)throw Error('Attachment response exceeds size limit');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}
 let data;try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Error('Invalid attachment response');}
 if(!Number.isInteger(data.size)||data.size<1||data.size>512000||typeof data.data!=='string'||data.data.length>684000||!/^[A-Za-z0-9_-]+={0,2}$/.test(data.data))throw Error('Attachment exceeds text-only PDF limits');
 const bytes=Buffer.from(data.data,'base64url');if(bytes.length!==data.size||!bytes.subarray(0,5).equals(Buffer.from('%PDF-')))throw Error('Attachment is not a supported PDF');
 return bytes;
}
