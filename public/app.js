/* NexusLife UI client */
const $ = (sel) => document.querySelector(sel);
const state = { status: null, tab: 'brief' };
document.getElementById('main')?.setAttribute('class', 'tab-brief');
const setPendingCount = (n) => document.querySelectorAll('.pending-count').forEach((el) => { el.textContent = n || ''; });

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'content-type': 'application/json', 'x-nexuslife-request': '1' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `request failed (${res.status})`);
  return data;
}

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 3200);
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtTime(iso) {
  if (!iso) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso + ' (date only)';
  const d = new Date(iso);
  return d.toLocaleString(undefined, {year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
}

// ---------- tabs ----------
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.tab = btn.dataset.tab;
    document.querySelectorAll('.tab').forEach(b => b.setAttribute('aria-current', b.dataset.tab === state.tab ? 'page' : 'false'));
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));
    $('#main')?.setAttribute('class', 'tab-' + state.tab);
    const more = $('#more-menu'); if (more) { more.open = false; more.classList.toggle('has-active', !!more.querySelector('.tab.active')); }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${state.tab}`));
    loadTab();
  });
});

$('#bottom-more')?.addEventListener('click', () => { const m = $('#more-menu'); if (m) { m.open = true; window.scrollTo({ top: 0, behavior: 'smooth' }); m.querySelector('.tab')?.focus({ preventScroll: true }); } });
document.addEventListener('click', (e) => { const m = $('#more-menu'); if (m?.open && !m.contains(e.target) && !e.target.closest('#bottom-more')) m.open = false; });

async function loadTab() {
  try {
    if (state.tab === 'brief') await loadBrief();
    if (state.tab === 'triage') await loadTriage();
    if (state.tab === 'tasks') await loadTasks();
    if (state.tab === 'ledger') await loadLedger();
    if (state.tab === 'packs') await loadPacks();
    if (state.tab === 'privacy') loadPrivacy();
    if (state.tab === 'approvals') await loadApprovals();
    if (state.tab === 'activity') await loadActivity();
    if (state.tab === 'audit') await loadAudit();
    if (state.tab === 'memory') await loadMemory();
    if (state.tab === 'settings') {await loadSettings();await loadPasskeys();}
  } catch (err) {
    if (String(err.message).includes('not signed in')) return showSignedOut();
    toast(err.message);
  }
}

function showSignedOut(target = '#approval-list') {
  $(target).innerHTML = `<div class="auth-card"><div class="eyebrow">YOUR PRIVATE WORKSPACE</div><h3>Welcome to NexusLife.</h3><p class="hint">Choose how to sign in. Inbox access is separate and optional. Google and email logins have separate workspaces, even for the same address.</p>${state.status?.googleConfigured ? '<a class="login-link" href="/api/auth/google/start">Continue with Google</a><p class="hint">Google sign-in is in private testing.</p>' : ''}${state.status?.emailAuth?.enabled ? `<div class="auth-divider">or use your email</div><form id="email-auth-form"><label for="auth-email">Email address</label><input id="auth-email" type="email" autocomplete="email" required maxlength="254" placeholder="you@example.com"><label for="auth-password">Password</label><input id="auth-password" type="password" autocomplete="current-password" required minlength="12" maxlength="128" placeholder="At least 12 characters"><div class="card-actions"><button class="primary" type="submit" name="intent" value="login">Sign in</button><button class="ghost" type="submit" name="intent" value="signup">Create account</button></div><div class="card-actions"><button class="text-button" type="button" id="email-reset">Forgot password?</button><button class="text-button" type="button" id="email-resend">Resend verification</button></div><p id="email-auth-message" class="hint" role="status" aria-live="polite">Verify your address before your first sign-in. Passwords go directly to Firebase, never to NexusLife. Email sessions last one hour.</p></form>` : ''}</div>`;
  const pk=document.createElement('button');pk.disabled=state.status?.demo===true;pk.className='ghost';pk.textContent='Sign in with a passkey';pk.onclick=()=>performPasskey('authenticate');$(target).querySelector('.auth-card').append(pk);
  const form = $('#email-auth-form');
  if (!form) return;
  form.addEventListener('submit', e => { e.preventDefault(); emailAuth(e.submitter?.value || 'login'); });
  $('#email-reset').addEventListener('click', () => emailAuth('reset'));
  $('#email-resend').addEventListener('click', () => emailAuth('resend'));
}

async function firebaseRequest(action, body) {
  const key = state.status.emailAuth.apiKey;
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:' + action + '?key=' + encodeURIComponent(key), {
    method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000)
  });
  const data = await r.json();
  if (!r.ok) {
    const code = data.error?.message || '';
    if (code.startsWith('WEAK_PASSWORD')) throw new Error('Use at least 12 characters, with upper and lower case letters and a number.');
    if (code.includes('TOO_MANY') || code.includes('QUOTA')) throw new Error('Email service limit reached. Please wait and try later.');
    if (code.includes('EMAIL_EXISTS')) throw new Error('Could not create this account. Try sign-in or password reset.');
    throw new Error('Could not complete this step. Check your email and password, or try password reset.');
  }
  return data;
}

async function emailAuth(intent) {
  const email = $('#auth-email').value.trim();
  const password = $('#auth-password').value;
  const message = $('#email-auth-message');
  if (!$('#auth-email').reportValidity() || (intent !== 'reset' && !$('#auth-password').reportValidity())) return;
  const buttons = [...$('#email-auth-form').querySelectorAll('button')];
  buttons.forEach(b => b.disabled = true);
  message.textContent = 'Working...';
  try {
    if (intent === 'reset') {
      try { await firebaseRequest('sendOobCode', { requestType: 'PASSWORD_RESET', email }); } catch { /* Do not enumerate registered addresses. */ }
      message.textContent = 'If this address has an account, check its inbox and spam folder for password reset instructions.';
      return;
    }
    if (intent === 'signup' && !/^(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{12,128}$/.test(password)) throw new Error('Use at least 12 characters, with upper and lower case letters and a number.');
    const credentials = await firebaseRequest(intent === 'signup' ? 'signUp' : 'signInWithPassword', { email, password, returnSecureToken: true });
    // Tokens remain in this function only. No localStorage or refresh-token persistence.
    const info = await firebaseRequest('lookup', { idToken: credentials.idToken });
    if (!info.users?.[0]?.emailVerified || intent === 'resend') {
      if (info.users?.[0]?.emailVerified) { message.textContent = 'This email is already verified. Choose Sign in.'; return; }
      await firebaseRequest('sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: credentials.idToken });
      message.textContent = 'Verification email sent. Open the Firebase link in your inbox or spam folder, then return here and sign in. Your workspace stays locked until verified.';
      return;
    }
    await api('/api/auth/email/session', { method: 'POST', body: JSON.stringify({ idToken: credentials.idToken }) });
    location.assign('/');
  } catch (err) { message.textContent = err.message; }
  finally { $('#auth-password').value = ''; buttons.forEach(b => b.disabled = false); }
}

// ---------- status ----------
async function loadStatus() {
  state.status = await api('/api/status');
  const chip = $('#mode-chip');
  if (state.status.mode === 'live') { chip.textContent = 'LIVE'; chip.className = 'chip live'; }
  else { chip.textContent = 'Sample data'; chip.className = 'chip demo'; }
  $('#user-chip').textContent = state.status.mode === 'live' && state.status.signedIn ? (state.status.user?.email || state.status.connection?.email || 'Signed in') : '';
  $('#ingest').textContent = state.status.mode === 'live' ? 'Check inbox now' : 'Load sample inbox';
  $('#demo-notice').classList.toggle('hidden', state.status.mode !== 'demo');
  const live = state.status.mode === 'live';
  const signedIn = state.status.signedIn;
  $('#rail-connection').textContent = state.status.connection ? 'Google connected' : live ? (signedIn ? 'Google not connected' : 'Sign in required') : 'Sample workspace';
  $('#rail-connection-copy').textContent = state.status.connection ? 'Your Google account is connected. Sending stays disabled.' : live ? (signedIn ? 'Your account is ready. Gmail access is optional and separate from login.' : 'Your private workspace is hidden until you sign in. No sample data is shown.') : 'Google is not connected. Only sample data is in use.';
  $('#ingest').disabled = live && (!signedIn || !state.status.connection);
  $('#logout').classList.toggle('hidden', !live || !signedIn);
  const hour = new Date().getHours();
  const name = (state.status.user?.name || '').split(' ')[0];
  $('#greeting').textContent = (hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening') + (name ? ', ' + name : '') + '.';
  $('#panel-memory > .hint').textContent = live ? 'Memory entries stay in your private workspace and are available after sign-in.' : 'Personal memory entry is unavailable in the shared demo.';
  $('#approvals-hint').textContent = state.status.mode === 'live'
    ? (state.status.draftsEnabled ? 'Suggested replies with the original email beside them. Review before creating a Gmail draft. Nothing is sent.' : 'Suggested replies for emails that need an answer. Copy one, paste it into Gmail and send it yourself. Nothing is sent from here.')
    : 'Suggested replies for the sample emails. Approving only records it in this demo. Nothing goes to Gmail.';
  $('#memory-text').disabled = state.status.mode === 'demo' || !signedIn;
  $('#memory-form button').disabled = state.status.mode === 'demo' || !signedIn;
  if (state.status.mode === 'demo') $('#memory-text').placeholder = 'Personal memory entry is disabled in this shared demo';
  $('#send-state').textContent = state.status.sendEnabled ? 'enabled' : 'disabled';
  $('#killswitch').classList.toggle('hidden', !state.status.connection);
}

$('#ingest').addEventListener('click', async () => {
  $('#ingest').disabled = true;
  $('#ingest').setAttribute('aria-busy', 'true');
  try {
    if (state.status.mode === 'demo' && !state.status.signedIn) await api('/api/demo/start', { method: 'POST', body: '{}' });
    const result = state.status.mode === 'live'
      ? await api('/api/sync', { method: 'POST', body: '{}' })
      : await api('/api/demo/ingest', { method: 'POST', body: '{}' });
    toast(state.status.mode === 'live' ? 'Checking your inbox. New items appear in a minute.' : `Loaded ${result.ingested} sample email${result.ingested === 1 ? '' : 's'}`);
    await loadStatus();
    await loadApprovals();
    if (state.tab !== 'approvals') await loadTab();
  } catch (err) { toast(err.message); }
  finally { $('#ingest').disabled = false; $('#ingest').removeAttribute('aria-busy'); }
});

$('#killswitch').addEventListener('click', async () => {
  if (!confirm('Revoke Google access, remove the connection and cancel all queued actions? The audit trail is preserved.')) return;
  try {
    const result = await api('/api/killswitch', { method: 'POST', body: '{}' });
    toast(result.providerRevoked ? 'Gmail access revoked. Connection removed.' : 'Local connection removed. Check Google Account connections to confirm provider access is revoked.');
    await loadStatus();
    await loadTab();
  } catch (err) { toast(err.message); }
});

$('#logout').addEventListener('click', async () => {
  try { await api('/api/logout', { method: 'POST', body: '{}' }); location.assign('/'); }
  catch (err) { toast(err.message); }
});

// ---------- approvals ----------
async function loadApprovals() {
  if (state.status?.mode === 'live' && !state.status.signedIn) return showSignedOut();
  const [{ approvals }, { events }] = await Promise.all([api('/api/approvals'), api('/api/events')]);
  if (state.status?.mode === 'live' && !state.status.connection && !approvals.length) {
    setPendingCount(0);
    $('#approval-list').innerHTML = `<div class="empty"><strong>Welcome to your private workspace.</strong><p>Signing in does not grant inbox access. You can save preferences in Memory now.</p><p class="hint">${state.status.gmailConnectionAllowed ? 'Connect Gmail separately if you want this trial to read your inbox. Google will show its testing warning; review read-only access before continuing.' : 'Gmail connection is limited to the approved private trial account. Broader Gmail access needs a separate Google release review.'}</p>${state.status.gmailConnectionAllowed ? '<a class="primary login-link" href="/api/integrations/google/start">Connect Gmail read-only</a>' : ''}</div>`;
    return;
  }
  const pending = approvals.filter((a) => a.status === 'pending');
  setPendingCount(pending.length);
  state.pendingCount = pending.length;
  renderFreeRail(approvals);
  const list = $('#approval-list');
  if (!approvals.length) {
    list.innerHTML = state.status.mode === 'live' ? '<div class="empty"><strong>Your review queue is clear.</strong><p>Sync your connected inbox to check for new messages. Nothing is sent.</p></div>' : '<div class="empty"><strong>No replies yet.</strong><p>Load the sample inbox to see how suggested replies work. No real account is touched.</p></div>';
    return;
  }
  list.innerHTML = (state.status.mode === 'live' && !state.status.connection ? '<div class="empty"><strong>Gmail is disconnected.</strong><p>Your saved review cards remain available below. Sync is paused. Reconnecting is optional and requires fresh consent from Settings.</p></div>' : '') + approvals.map(cardHtml).join('');
  list.querySelectorAll('[data-approve]').forEach((b) => b.addEventListener('click', () => approve(b.dataset.approve)));
  list.querySelectorAll('[data-reject]').forEach((b) => b.addEventListener('click', () => rejectCard(b.dataset.reject)));
  list.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
    const box = document.getElementById(`draftbox-${b.dataset.edit}`), view = document.getElementById(`draftview-${b.dataset.edit}`);
    const editing = box.style.display === 'none';
    box.style.display = editing ? '' : 'none'; if (view) view.style.display = editing ? 'none' : '';
    b.textContent = editing ? 'Done editing' : 'Edit';
    if (!editing && view) view.textContent = document.getElementById(`body-${b.dataset.edit}`)?.value || '';
  }));
  list.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copyReply(b.dataset.copy)));
}

function shortDate(iso, withTime = true) {
  if (!iso) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  const d = new Date(iso);
  return d.toLocaleString(undefined, withTime ? { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' } : { weekday: 'short', day: 'numeric', month: 'short' });
}
function senderName(from) { return String(from || '').replace(/<[^>]*>/, '').replace(/"/g, '').trim() || 'Unknown sender'; }

function cardHtml(a) {
  const storedVerification=a.verification||{checks:[]};
  const v={...storedVerification,checks:(storedVerification.checks||[]).map(c=>c.name==='deadline_consistent'&&!c.status?{...c,skipped:true,status:'not-checked',detail:'Older deadline check did not record a comparable citation. Verify the source yourself.'}:c)};
  const live = state.status?.mode === 'live';
  const pending = a.status === 'pending';
  const tags = [];
  if (a.draft?.generator === 'groq') tags.push('<span class="tag info">Written by AI, check it carefully</span>');
  if (a.draft?.needsInput) tags.push('<span class="tag warn">Needs your input</span>');
  if (a.extractionSummary?.injectionSuspected) tags.push('<span class="tag bad">Suspicious email, treated as text only</span>');
  if (a.extractionSummary?.deadline) tags.push(`<span class="tag warn">Deadline ${esc(shortDate(a.extractionSummary.deadline))}, check the email</span>`);
  if (!pending) tags.push(`<span class="tag ${a.status === 'rejected' ? 'bad' : ['uncertain', 'executing'].includes(a.status) ? 'warn' : 'ok'}">${esc({ rejected: 'Dismissed', executed: 'Approved', approved: 'Approved', done: 'Approved' }[a.status] || a.status)}</span>`);
  const measuredChecks=v.checks.filter(c=>!c.skipped),passedChecks=measuredChecks.filter(c=>c.ok).length,skippedChecks=v.checks.filter(c=>c.skipped).length;
  const checkNames = { recipient_in_thread: 'Reply goes to the person who wrote', proposed_slots_free: 'Suggested times are free', no_new_links: 'No new links added', no_new_body_addresses:'No new email addresses added', deadline_consistent: 'Deadline matches the email' };
  const checks = (v.checks || []).map((c) => `<li class="${c.skipped?'not-checked':c.ok ? 'ok' : 'fail'}">${c.skipped?'Not checked: ':c.ok?'':'Problem: '}${esc(checkNames[c.name] || c.name)}. <span class="meta">${esc(c.detail)}</span></li>`).join('');
  const slots = (a.freeSlots || []).map((s) => `<span class="slot">${esc(shortDate(s.start))}</span>`).join('');
  const conflicts = (a.conflicts || []).map((c) => `<span class="tag warn">You're busy at ${esc(shortDate(c.start))}</span>`).join('');
  const quality = a.replyQuality?.findings?.length ? '<ul>' + a.replyQuality.findings.map(f => `<li>${esc(f.text)}</li>`).join('') + '</ul>' : '';
  const canApprove = !live || state.status?.draftsEnabled;
  const primary = pending ? (canApprove
      ? `<button class="ok" data-approve="${a.id}">${live ? 'Approve Gmail draft' : 'Approve and copy'}</button>`
      : `<button class="ok" data-copy="${a.id}">Copy reply</button>`) : `<button class="ghost" data-copy="${a.id}">Copy reply</button>`;
  return `<article class="card reply-card ${pending ? '' : 'done'}">
    <div class="card-head"><div><h3>${esc(a.sourceEvent?.subject || '(no subject)')}</h3>
    <div class="meta">${esc(senderName(a.sourceEvent?.from))} · ${esc(shortDate(a.sourceEvent?.date))}${a.sourceEvent?.demo ? ' · sample' : ''}</div></div></div>
    ${tags.length ? `<div class="tags">${tags.join('')}</div>` : ''}
    <p class="ask"><span>From the email:</span> ${esc(plainPreview(a.extractionSummary?.summary || a.sourceEvent?.snippet || ''))}</p>
    ${conflicts ? `<div class="tags">${conflicts}</div>` : ''}
    ${slots ? `<div class="slots" aria-label="Free times you could offer">${slots}</div>` : ''}
    ${a.draft?.needsInput ? `<p class="ask"><span>Decide first:</span> ${esc(a.draft.questionForUser)}</p>` : ''}
    <div class="draft-view" id="draftview-${a.id}">${esc(a.draft.bodyText)}</div>
    <div id="draftbox-${a.id}" class="draft-edit" style="display:none">
      <label for="subject-${a.id}">Subject</label><input type="text" id="subject-${a.id}" value="${esc(a.draft.subject)}" ${pending ? '' : 'disabled'}>
      <label for="body-${a.id}">Reply</label><textarea id="body-${a.id}" rows="8" ${pending ? '' : 'disabled'}>${esc(a.draft.bodyText)}</textarea>
      <p class="hint">To: ${esc((a.draft.to || []).join(', '))}</p>
    </div>
    ${a.status === 'uncertain' ? '<p class="action-note">The Gmail result was not confirmed. Check Gmail drafts before any further action. Automatic retry is disabled.</p>' : ''}
    <div class="card-actions">${primary}${pending ? `<button class="ghost" data-edit="${a.id}" type="button">Edit</button><button class="ghost" data-reject="${a.id}">Dismiss</button>` : ''}<span class="action-note">${live && state.status?.draftsEnabled ? 'Creates a Gmail draft. Never sends.' : 'Nothing is sent. You paste it into Gmail yourself.'}</span></div>
    <details class="why"><summary>Why this reply${skippedChecks || !v.ok || a.replyQuality?.needsReview ? ' · worth a second look' : ''}</summary>
      <p class="hint">${a.draft?.generator === 'groq' ? 'Written by AI (Groq) from the email text.' : 'Written from a template using the email text. No AI was used.'} ${passedChecks} of ${v.checks.length} safety checks passed${skippedChecks ? `, ${skippedChecks} could not be checked` : ''}.</p>
      <ul class="checks">${checks}</ul>${quality}
      <p class="hint"><strong>Original email:</strong> ${esc(plainPreview(a.sourceEvent?.snippet || ''))}</p>
    </details>
  </article>`;
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch { const t = document.createElement('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok; }
}
async function copyReply(id) {
  const body = document.getElementById(`body-${id}`)?.value || document.getElementById(`draftview-${id}`)?.textContent || '';
  toast(await copyText(body) ? 'Reply copied. Paste it into Gmail to send it yourself.' : 'Could not copy. Select the reply text and copy it manually.');
}

function renderFreeRail(approvals) {
  const el = $('#rail-free-list'); if (!el) return;
  const seen = new Set(), slots = [];
  for (const a of approvals) for (const s of a.freeSlots || []) if (!seen.has(s.start) && Date.parse(s.start) > Date.now()) { seen.add(s.start); slots.push(s); }
  slots.sort((x, y) => Date.parse(x.start) - Date.parse(y.start));
  el.innerHTML = slots.length ? slots.slice(0, 5).map((s) => `<div class="free-row"><span>${esc(shortDate(s.start, false))}</span><span>${esc(new Date(s.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))}${s.end ? ' to ' + esc(new Date(s.end).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })) : ''}</span></div>`).join('') : '<p class="hint">Free times appear here when an email asks to meet and a calendar is available.</p>';
}

async function approve(id) {
  const subject = document.getElementById(`subject-${id}`)?.value;
  const bodyText = document.getElementById(`body-${id}`)?.value;
  try {
    const result = await api(`/api/approvals/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ draft: subject !== undefined ? { subject, bodyText } : undefined }),
    });
    const copied = state.status.mode === 'demo' && await copyText(bodyText || '');
    toast(state.status.mode === 'demo' ? (copied ? 'Approved and copied. Nothing was sent.' : 'Approved in the demo. Nothing was sent.') : 'Gmail draft created. Nothing sent.');
    await loadApprovals();
  } catch (err) { toast(err.message); }
}

async function rejectCard(id) {
  try {
    await api(`/api/approvals/${id}/reject`, { method: 'POST', body: '{}' });
    toast('Dismissed. Nothing will happen with this reply.');
    await loadApprovals();
  } catch (err) { toast(err.message); }
}

// ---------- brief ----------
function dateBlock(iso) {
  if (!iso) return '<div class="date-block none"><small>No</small><strong>date</strong></div>';
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(iso + 'T12:00:00') : new Date(iso);
  return `<div class="date-block"><small>${esc(d.toLocaleDateString(undefined, { weekday: 'short' }))}</small><strong>${d.getDate()}</strong></div>`;
}
function deadlineRow(t, withActions = false) {
  const dateOnly = t.deadline && /^\d{4}-\d{2}-\d{2}$/.test(t.deadline);
  const past = t.deadline && Date.parse(t.deadline) < Date.now() && t.status === 'open';
  const when = t.deadline ? (dateOnly ? 'date only' : new Date(t.deadline).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })) : '';
  const tag = t.deadline ? `<span class="tag ${past ? 'bad' : 'warn'}">${past ? 'Date may have passed' : 'Date from email, check it'}</span>` : '<span class="tag info">No date in the email</span>';
  const actions = withActions && state.status?.mode !== 'demo' ? (t.status === 'open' ? `<button class="ghost small" data-task-done="${esc(t.id)}">Done</button><button class="ghost small" data-task-dismiss="${esc(t.id)}">Hide</button>` : `<button class="ghost small" data-task-reopen="${esc(t.id)}">Reopen</button>`) : '';
  return `<div class="deadline-row ${t.status === 'open' ? '' : 'done'}">${dateBlock(t.deadline)}<div class="deadline-main"><h3>${esc(t.title)}</h3><div class="meta">${esc(senderName(t.source?.from))}${when ? ' · ' + esc(when) : ''} ${tag}${t.extractor === 'groq' ? ' <span class="tag info">Read by AI</span>' : ''}${t.status !== 'open' ? ` <span class="tag ok">${t.status === 'done' ? 'Done' : 'Hidden'}</span>` : ''}</div>${!(t.source?.subject || '').includes(t.title) ? `<div class="meta">Email: ${esc(t.source?.subject || '(no subject)')}</div>` : ''}</div><div class="row-actions">${actions}${t.eventId ? `<a class="ghost small link-pill" href="/source.html?id=${encodeURIComponent(t.eventId)}" target="_blank" rel="noopener">Open email</a>` : ''}</div></div>`;
}
function sortByDeadline(tasks) {
  return [...tasks].sort((x, y) => (x.deadline ? Date.parse(x.deadline) : Infinity) - (y.deadline ? Date.parse(y.deadline) : Infinity));
}
function updateSummary(deadlines, replies) {
  const parts = [];
  parts.push(deadlines ? `<strong>${deadlines} deadline${deadlines === 1 ? '' : 's'}</strong> coming up` : 'No deadlines found');
  parts.push(replies ? `<strong>${replies} repl${replies === 1 ? 'y' : 'ies'}</strong> waiting for you` : 'no replies waiting');
  $('#summary-line').innerHTML = parts.join(' and ') + '.';
}

async function loadBrief() {
  if (state.status?.mode === 'live' && !state.status.signedIn) return showSignedOut('#brief-body');
  const [brief, taskData] = await Promise.all([api('/api/brief'), api('/api/tasks').catch(() => ({ tasks: [] }))]);
  $('#brief-generated').textContent = '';
  const open = (taskData.tasks || []).filter((t) => t.status === 'open');
  const dated = sortByDeadline(open.filter((t) => t.deadline));
  const pending = brief.pendingApprovals;
  setPendingCount(pending.count);
  updateSummary(dated.length, pending.count);
  const avail = brief.availability || { status: 'not_checked', todayBusy: [], freeToday: [] };
  const t = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const busy = (avail.todayBusy || []).map((x) => `<span class="tag warn">Busy ${esc(t(x.start))} to ${esc(t(x.end))}</span>`).join('');
  const free = (avail.freeToday || []).map((x) => `<span class="slot">Free ${esc(t(x.start))} to ${esc(t(x.end))}</span>`).join('');
  const dl = brief.deadlines;
  const empty = !open.length && !pending.count;
  $('#brief-body').innerHTML = empty
    ? `<div class="empty"><strong>Nothing needs you right now.</strong><p>${state.status?.mode === 'demo' ? 'Load the sample inbox to see how NexusLife finds deadlines and prepares replies.' : state.status?.connection ? 'When an email asks you to do something, it shows up here with its date.' : 'Connect Gmail (read-only) in Settings so NexusLife can find deadlines in your email.'}</p></div>`
    : `<section class="today-block"><div class="block-head"><h2 class="eyebrow-title">Coming up</h2>${open.length > dated.length ? `<button class="text-button" data-goto="tasks" type="button">All ${open.length} tasks</button>` : ''}</div>
      ${dated.length ? `<div class="deadline-list">${dated.slice(0, 5).map((x) => deadlineRow(x)).join('')}</div>` : '<p class="hint">No dates found in your email yet.</p>'}
      ${dl.quarantinedCount ? `<p class="hint">${dl.quarantinedCount} suspicious email${dl.quarantinedCount === 1 ? ' was' : 's were'} held back and not turned into tasks.</p>` : ''}</section>
    <section class="today-block"><div class="block-head"><h2 class="eyebrow-title">Replies to review</h2>${pending.count ? '<button class="text-button" data-goto="approvals" type="button">Review replies</button>' : ''}</div>
      ${pending.count ? `<div class="deadline-list">${pending.top.map((p) => `<button class="reply-row" data-goto="approvals" type="button"><span><strong>${esc(p.subject)}</strong><span class="meta">${esc(senderName(p.from))}</span></span><span aria-hidden="true">→</span></button>`).join('')}</div>` : '<p class="hint">No replies waiting.</p>'}</section>
    <section class="today-block"><div class="block-head"><h2 class="eyebrow-title">Your day</h2></div>
      ${avail.status === 'not_checked' ? `<p class="hint">Your calendar is not connected${avail.label ? ' (' + esc(avail.label) + ')' : ''}. You can import a calendar file in Settings.</p>` : `<div class="tags">${busy}${free}${!busy && !free ? '<span class="tag info">No busy time found today</span>' : ''}</div><p class="hint">Checked against ${esc(avail.label || 'your calendar')}${avail.status === 'incomplete' ? '. Some events could not be read fully' : ''}.</p>`}
      ${brief.dayReview ? `<p class="hint">Today so far: ${brief.dayReview.processedToday} email${brief.dayReview.processedToday === 1 ? '' : 's'} checked, ${brief.dayReview.completedToday} task${brief.dayReview.completedToday === 1 ? '' : 's'} done, ${brief.dayReview.stillOpen} still open.</p>` : ''}</section>`;
  document.querySelectorAll('#brief-body [data-goto]').forEach((b) => b.addEventListener('click', () => {
    document.querySelector(`.tab[data-tab="${b.dataset.goto}"]`)?.click();
  }));
  loadCycles();
}

// ---------- scheduled summaries ----------
async function loadCycles() {
  const box = $('#cycles-body'); if (!box) return;
  let meta, list;
  try { [meta, list] = await Promise.all([api('/api/cycles/settings'), api('/api/notifications')]); } catch { box.innerHTML = ''; return; }
  const st = meta.settings;
  if (!meta.available) { box.innerHTML = ''; return; }
  const items = (list.notifications || []).map((n) => {
    const c = n.payload?.content, b = c?.brief, r = c?.review;
    const lines = n.payload ? [
      b ? `${b.pendingApprovals.count} approval card${b.pendingApprovals.count === 1 ? '' : 's'} waiting; ${b.deadlines.openCount} open task${b.deadlines.openCount === 1 ? '' : 's'} (dates found in text are unconfirmed)` : '',
      r ? `${r.processedToday} message${r.processedToday === 1 ? '' : 's'} processed today` : ''
    ].filter(Boolean) : ['This summary could not be decrypted.'];
    return `<div class="card"><h4>${n.cycle === 'morning' ? 'Morning brief' : 'Evening review'} <span class="meta">${esc(fmtTime(n.createdAt))}</span> ${n.read ? '' : '<span class="flag ok">new</span>'}</h4>${lines.map((l) => `<p>${esc(l)}</p>`).join('')}${n.read ? '' : `<button class="btn" data-read="${esc(n.id)}">Mark read</button>`}</div>`;
  }).join('');
  box.innerHTML = `<div class="card"><h3>Scheduled summaries</h3>` + (meta.available
    ? `<p class="hint">In-app only. Nothing is emailed or pushed. A summary is prepared the next time you open the app after its time, and a missed one is still made for up to 12 hours.</p>
       <label class="row"><input type="checkbox" id="cyc-enabled" ${st.enabled ? 'checked' : ''}> <strong>Prepare morning and evening summaries</strong></label>
       <div class="cyc-times"><label>Morning<input type="time" id="cyc-morning" value="${esc(st.morning)}"></label><label>Evening<input type="time" id="cyc-evening" value="${esc(st.evening)}"></label></div>
       <button class="btn" id="cyc-save">Save</button></div>${items || '<div class="card"><p class="hint">No summaries yet.</p></div>'}`
    : '<p class="hint">Not switched on for this deployment, so no summaries are prepared. The brief above is still made when you open this page.</p></div>');
  $('#cyc-save')?.addEventListener('click', async () => {
    try {
      await api('/api/cycles/settings', { method: 'PUT', body: JSON.stringify({ enabled: $('#cyc-enabled').checked, morning: $('#cyc-morning').value, evening: $('#cyc-evening').value, tzOffsetMin: -new Date().getTimezoneOffset() }) });
      toast('Saved.'); loadCycles();
    } catch (err) { toast(err.message); }
  });
  box.querySelectorAll('[data-read]').forEach((b) => b.addEventListener('click', async () => {
    try { await api(`/api/notifications/${b.dataset.read}/read`, { method: 'POST', body: '{}' }); loadCycles(); } catch (err) { toast(err.message); }
  }));
}

// ---------- tasks ----------
function sourceLink(id) { return id ? `<a href="/source.html?id=${encodeURIComponent(id)}" target="_blank" rel="noopener">View saved source message</a>` : ''; }
// ---------- packs ----------
function renderPackOutput(id, out) {
  if (!out) return '';
  if (id === 'study-planner') {
    if (!out.plan.length) return `<div class="empty"><strong>No dated tasks to plan around.</strong><p>${out.undatedOpen ? `${out.undatedOpen} open task${out.undatedOpen === 1 ? ' has' : 's have'} no date found in text.` : 'No open tasks from synced mail.'}</p></div>`;
    return `<p class="hint">${esc(out.note)}</p>` + out.plan.map((p) => `<div class="card"><div class="card-head"><div><h4>${esc(p.title)}</h4><div class="meta">${esc(p.source?.subject || '')}</div><p>${sourceLink(p.eventId)}</p></div></div><p><span class="flag ${p.overdue ? 'warn' : 'info'}">${p.overdue ? 'possibly past its date' : p.daysLeft === 0 ? 'date found is today' : `${p.daysLeft} day${p.daysLeft === 1 ? '' : 's'} left`} </span> <span class="meta">date found in text: ${esc(fmtTime(p.deadline))} (unconfirmed)</span></p></div>`).join('');
  }
  if (id === 'travel-parser') {
    const notes = out.quarantined ? `<p class="hint">${out.quarantined} travel-looking message${out.quarantined === 1 ? ' was' : 's were'} held back as suspicious.</p>` : '';
    if (!out.entries.length) return `<div class="empty"><strong>No travel bookings found.</strong><p>When synced mail carries a ticket, PNR or booking confirmation, it appears here.</p></div>${notes}`;
    return `<p class="hint">${esc(out.note)}</p>` + out.entries.map((e) => `<div class="card"><div class="card-head"><div><h4>${esc(e.kind === 'stay' ? 'Stay' : e.kind.charAt(0).toUpperCase() + e.kind.slice(1))} ${e.refText ? `<span class="flag info">${esc(e.refText)}</span>` : ''}</h4><div class="meta">${esc(e.source.from)}${e.source.date ? ' · ' + esc(fmtTime(e.source.date)) : ''}</div></div></div><p>${esc(e.source.subject)}${e.routeText ? `<br><span class="meta">route text found: ${esc(e.routeText)}</span>` : ''}</p><p>${sourceLink(e.eventId)}</p></div>`).join('') + notes;
  }
  return '';
}

async function loadPacks() {
  if (state.status?.mode === 'live' && !state.status.signedIn) return showSignedOut('#pack-list');
  const [meta, data] = await Promise.all([api('/api/packs'), api('/api/packs/output')]);
  const outById = Object.fromEntries((data.outputs || []).map((o) => [o.id, o.output]));
  $('#pack-list').innerHTML = meta.packs.map((p) => `<div class="card"><label class="row"><input type="checkbox" data-pack="${esc(p.id)}" ${p.enabled ? 'checked' : ''} ${meta.demo ? 'disabled' : ''}> <strong>${esc(p.name)}</strong></label><p class="hint">${esc(p.description)}</p>${p.enabled ? renderPackOutput(p.id, outById[p.id]) : ''}</div>`).join('');
  if (meta.demo) $('#pack-list').insertAdjacentHTML('beforeend', '<p class="hint">The shared sample workspace previews every pack. Sign in to choose your own.</p>');
  $('#pack-list').querySelectorAll('input[data-pack]').forEach((cb) => cb.addEventListener('change', async () => {
    const enabled = [...document.querySelectorAll('#pack-list input[data-pack]:checked')].map((i) => i.dataset.pack);
    try { await api('/api/packs', { method: 'PUT', body: JSON.stringify({ enabled }) }); toast('Pack settings saved.'); } catch (err) { toast(err.message); }
    loadPacks();
  }));
  $('#pack-pending').innerHTML = (meta.pending || []).map((p) => `<div class="empty"><strong>${esc(p.name)}</strong><p>${esc(p.reason)}</p></div>`).join('');
}

// ---------- ledger ----------
async function loadLedger() {
  if (state.status?.mode === 'live' && !state.status.signedIn) return showSignedOut('#ledger-list');
  const data = await api('/api/ledger');
  await loadLedgerSnapshots();
  $('#ledger-count').textContent = data.entries.length ? data.entries.length + ' found' : '';
  const list = $('#ledger-list');
  const dateMentions=e=>(e.dateMentions||[]).map(d=>`<p class="hint">${esc(d.type)}: ${esc(d.date)} (date only, unconfirmed) · ${esc(d.status)}<br>Copied text: ${esc(d.text)}, source characters ${d.sourceStart+1}-${d.sourceEnd}</p>`).join('');
  const alerts=(data.dueAlerts||[]).length?`<div class="card"><h3>Dates worth checking</h3><p class="hint">As of ${esc(data.today)} in ${esc(data.timezone)}. Dates found in saved mail, not confirmed bills or reminders. This updates when opened, no push delivery.</p>${data.dueAlerts.map(d=>`<p>${esc(d.label)}<br>${esc(d.type)} ${esc(d.date)} · ${esc(d.status)} (unconfirmed)<br>${sourceLink(d.eventId)}</p>`).join('')}</div>`:'';
  const notices=(data.notices||[]).map(e=>`<div class="card"><h3>${esc(e.label)}</h3><p>No readable amount, not a verified bill.</p>${dateMentions(e)}${sourceLink(e.eventId)}${saveLedgerButton(e.eventId)}</div>`).join('');
  const notes = [data.sourceFormat||''];
  if (data.withoutAmount) notes.push(`${data.withoutAmount} payment-related message${data.withoutAmount === 1 ? '' : 's'} had no readable amount. Explicit dated notices may still appear.`);
  if (data.quarantined) notes.push(`${data.quarantined} payment-looking message${data.quarantined === 1 ? ' was' : 's were'} held back as suspicious.`);
  if (!data.entries.length) {
    list.innerHTML = alerts+notices+`<div class="empty"><strong>No payment amounts found yet.</strong><p>${state.status?.mode === 'demo' ? 'Run the sample inbox and payment-looking sample mail will appear here.' : 'Sync your inbox. When a synced message mentions a payment with a readable amount, it appears here.'}</p>${notes.length ? `<p class="hint">${esc(notes.join(' '))}</p>` : ''}</div>`;
    return;
  }
  list.innerHTML = alerts+notices+data.entries.map((e) => `<div class="card">
    <div class="card-head"><span class="sender-avatar" aria-hidden="true">${esc((e.source?.from || 'N').charAt(0).toUpperCase())}</span><div><h4>${esc(e.amountText)} <span class="flag info">unconfirmed amount</span></h4>
    <div class="meta">${esc(e.source?.from || '')}${e.source?.date ? ' · ' + esc(fmtTime(e.source.date)) : ''}</div></div></div>
    <p>${esc(e.label)}</p><p class="hint">${esc(e.kind)}. ${e.amountCandidates?.length>1?'Multiple amounts found, do not assume which is the total.':''}</p>${(e.amountCandidates||[]).map(a=>`<p class="hint">${esc(a.text)} (unconfirmed${a.role&&a.role!=='unclassified'?', nearby label: '+esc(a.role):''}), source characters ${a.sourceStart+1}-${a.sourceEnd}</p>`).join('')}${dateMentions(e)}
    <div class="source"><strong>From</strong> ${e.source?.demo ? 'sample message' : 'message'}: ${esc(e.source?.subject || '(no subject)')}<p>${sourceLink(e.eventId)}</p></div>${saveLedgerButton(e.eventId)}
  </div>`).join('') + (notes.length ? `<p class="hint">${esc(notes.join(' '))}</p>` : '');
}

async function loadTasks() {
  if (state.status?.mode === 'live' && !state.status.signedIn) return showSignedOut('#task-list');
  const data = await api('/api/tasks');
  const demo = state.status?.mode === 'demo';
  $('#tasks-open-count').textContent = data.openCount ? data.openCount + ' open' : '';
  const list = $('#task-list');
  if (!data.tasks.length) {
    list.innerHTML = `<div class="empty"><strong>No deadlines yet.</strong><p>${demo ? 'Load the sample inbox to see deadlines found in sample email.' : 'When an email asks you to do something, it appears here with its date.'}</p></div>`;
    return;
  }
  const open = data.tasks.filter((t) => t.status === 'open'), closed = data.tasks.filter((t) => t.status !== 'open');
  list.innerHTML = `<div class="deadline-list">${sortByDeadline(open).map((t) => deadlineRow(t, true)).join('') || '<p class="hint">No open tasks.</p>'}</div>`
    + (closed.length ? `<details class="why"><summary>Done and hidden (${closed.length})</summary><div class="deadline-list">${closed.map((t) => deadlineRow(t, true)).join('')}</div></details>` : '');
  const setState = async (id, taskState) => {
    try { await api('/api/tasks/' + encodeURIComponent(id) + '/state', { method: 'POST', body: JSON.stringify({ state: taskState }) }); await loadTasks(); }
    catch (err) { toast(err.message); }
  };
  list.querySelectorAll('[data-task-done]').forEach((b) => b.addEventListener('click', () => setState(b.dataset.taskDone, 'done')));
  list.querySelectorAll('[data-task-dismiss]').forEach((b) => b.addEventListener('click', () => setState(b.dataset.taskDismiss, 'dismissed')));
  list.querySelectorAll('[data-task-reopen]').forEach((b) => b.addEventListener('click', () => setState(b.dataset.taskReopen, 'open')));
}

// ---------- activity ----------
async function loadActivity() {
  $('#run-list').innerHTML='<div class="empty" role="status">Loading activity...</div>';
  const [{ runs }, { events }, work] = await Promise.all([api('/api/runs'), api('/api/events'), api('/api/processing')]);
  $('#job-list').innerHTML = `<div class="card"><h3>Background work</h3>${(work.quotaAlerts||[]).map(a=>`<p class="flag warn">${esc(a.text)}</p>`).join('')}<p class="hint">${esc(work.schedule)}</p><p class="hint">${esc(work.limit)}${work.budget?' Your workspace: '+esc(work.budget.attempts)+' / '+esc(work.budget.limit)+' attempts on '+esc(work.budget.day)+' UTC.':''}</p><button class="ghost" id="refresh-jobs">Refresh status</button>${work.jobs.length ? `<div class="table-wrap"><table><tr><th>Work</th><th>Status</th><th>Attempts</th><th>Detail</th></tr>${work.jobs.map(j => `<tr><td data-label="Work">${esc(j.kind)}</td><td data-label="Status">${esc(j.status)}</td><td data-label="Attempts">${esc(j.attempts)}</td><td data-label="Detail">${j.batch?.kind==='low-priority-noon'?'<span class="flag warn">Noon batch, may contain missed urgency</span> ':''}${esc(j.error || (j.finishedAt ? fmtTime(j.finishedAt) : fmtTime(j.availableAt)))} ${j.status === 'failed' ? `<button class="ghost" data-retry-job="${esc(j.id)}">Retry</button>` : ''}</td></tr>`).join('')}</table></div>` : '<p class="hint">No queued work yet.</p>'}</div>`;
  $('#refresh-jobs').addEventListener('click', () => loadTab());
  document.querySelectorAll('[data-retry-job]').forEach(b => b.addEventListener('click', async () => {
    b.disabled = true;
    try { await api('/api/processing/' + encodeURIComponent(b.dataset.retryJob) + '/retry', { method: 'POST', body: '{}' }); await loadActivity(); }
    catch (err) { toast(err.message); b.disabled = false; }
  }));
  const eventsById = Object.fromEntries(events.map((e) => [e.id, e]));
  const STATE_LABEL = { done: ['Processed', 'ok'], approval_pending: ['Waiting for your review', 'warn'], failed: ['Failed', 'bad'], blocked: ['Stopped for safety', 'bad'] };
  const stepLabel = (s) => {
    if (s.name === 'extract') return s.injectionSuspected ? 'flagged suspicious content' : 'read message';
    if (s.name === 'calendar') {
      if(s.skipped)return 'calendar read skipped by bounded plan';
      if (s.ok === false) return 'availability not checked';
      return s.complete === false ? 'availability check incomplete' : 'checked availability';
    }
    if (s.name === 'draft') return 'prepared reply';
    if (s.name === 'verify') {
      if (s.ok !== false) return 'checked draft';
      const failed = (s.checks || []).filter((c) => c.ok === false).map((c) => c.name);
      return failed.length > 0 && failed.every((n) => n === 'proposed_slots_free') ? 'checked draft, availability unverified' : 'draft check found issues';
    }
    if (s.name === 'policy') return s.ok === false ? 'stopped by safety review' : 'safety review';
    if (s.name === 'done') return s.note === 'no reply needed' ? 'no reply needed' : 'finished';
    return s.name;
  };
  const stepTone = (s) => s.skipped?'':(s.ok === false ? (s.name === 'calendar' ? '' : 'fail') : 'ok');
  $('#run-list').innerHTML = runs.length ? `<table><tr><th>Message</th><th>Status</th><th>What happened</th><th>Started</th></tr>${runs.map((r) => {
    const ev = eventsById[r.eventId];
    const label = ev ? (ev.subject || ev.from || 'A message') : 'A message';
    const [stateText, stateTone] = STATE_LABEL[r.state] || [r.state, 'info'];
    return `<tr>
    <td data-label="Message">${esc(label)}</td>
    <td data-label="Status"><span class="flag ${stateTone}">${esc(stateText)}</span></td>
    <td data-label="What happened">${(r.steps || []).map((s) => `<span class="step ${stepTone(s)}">${esc(stepLabel(s))}${Number.isFinite(s.durationMs)?` · ${esc(s.durationMs)} ms`:''}</span>`).join('')}<details><summary>Workflow measurements</summary>${r.workflow?.version===3?`<p class="hint">Adaptive read-only DAG: ${esc(r.workflow.plan?.route||'unknown')}. Selected nodes: ${esc((r.workflow.nodes||[]).map(n=>n.id).join(' → '))}. Persisted trusted node/dependency selection, no arbitrary tools or replan loop.</p>`:''}${(r.steps||[]).find(s=>s.plan)?.plan?`<p class="hint">Bounded read plan: ${esc((r.steps||[]).find(s=>s.plan).plan.route)}. ${esc((r.steps||[]).find(s=>s.plan).plan.reason)} No model-selected tools, writes or automatic decisions. Limits apply per processing attempt; the existing workflow retry limit still applies.</p>`:''}<p class="hint">${Number.isFinite(r.elapsedMs)?'Elapsed including waits/retries: '+esc(r.elapsedMs)+' ms.':'Elapsed time not recorded for this run.'}</p><p class="hint">${r.inference?.calls?`${esc(r.inference.calls)} attributed AI call(s), ${esc(r.inference.reportedTokens)} provider-reported tokens, ${esc(r.inference.unknownCalls)} unknown-usage call(s). ${esc(r.inference.networkMs)} ms measured across ${esc(r.inference.networkMeasuredCalls)} call(s).`: 'No attributed AI call records. Older calls may predate tracing; this does not prove zero usage.'} Not a cost or latency guarantee.</p><p class="hint">${r.services?.calls?`${esc(r.services.calls)} measured Calendar free/busy request(s), ${esc(r.services.networkMs)} ms, ${esc(r.services.failures)} failed response(s).`:'No attributed Calendar request timing. Older or missing measurements are unknown, not zero.'} Provider request only, not token refresh or overall run time. Latest 200 service measurements per workspace retained.</p>${r.services?.stages?.length?`<ul>${r.services.stages.map(s=>`<li>${esc(s.stage)} · ${esc(s.service)}: ${esc(s.durationMs)} ms · ${esc(s.outcome)}</li>`).join('')}</ul>`:''}${r.inference?.stages?.length?`<ul>${r.inference.stages.map(s=>`<li>${esc(s.stage)}: ${s.usageKnown?esc(s.reportedTokens)+' tokens':'usage unknown'}, ${s.networkMs===null?'network time unknown':esc(s.networkMs)+' ms'}</li>`).join('')}</ul>`:''}</details></td>
    <td data-label="Started">${esc(fmtTime(r.createdAt))}</td>
  </tr>`;}).join('')}</table>` : '<div class="empty">No activity yet. Processed messages will appear here.</div>';
  $('#event-list').innerHTML = events.length ? `<table><tr><th>From</th><th>Subject</th><th>Source</th><th>Received</th></tr>${events.map((e) => `<tr>
    <td data-label="From">${esc(e.from)}</td><td data-label="Subject">${esc(e.subject)}</td>
    <td data-label="Source">${e.demo ? '<span class="flag info">sample</span>' : 'gmail'}</td>
    <td data-label="Received">${esc(fmtTime(e.receivedAt))}</td>
  </tr>`).join('')}</table>` : '<div class="empty">No mail ingested yet.</div>';
}

// ---------- audit ----------
async function loadAudit() {
  const { verification, entries } = await api('/api/audit');
  const chip = $('#audit-status');
  chip.textContent = verification.scope === 'workspace' ? `${verification.count} private entries` : verification.ok ? `chain intact (${verification.count})` : 'Verification unavailable';
  chip.className = 'chip';
  $('#audit-list').innerHTML = entries.length ? `<table><tr><th>#</th><th>Type</th><th>At</th><th>Hash</th></tr>${entries.map((e) => `<tr>
    <td>${e.seq}</td><td>${esc(e.type)}</td><td>${esc(fmtTime(e.at))}</td>
    <td class="mono">${esc(e.hash.slice(0, 16))}...</td>
  </tr>`).join('')}</table>` : '<div class="empty">No audit entries yet.</div>';
}

// ---------- memory ----------
async function loadMemory() {
  const { memories } = await api('/api/memories');
  await loadContextRecords();
  $('#memory-list').innerHTML = memories.length
    ? memories.map((m) => `<div class="memory-item"><span>${esc(m.text)}</span><div class="card-actions"><button class="ghost" data-editmem="${m.id}">Edit</button><button class="ghost" data-delmem="${m.id}">Delete</button></div></div>`).join('')
    : '<div class="empty">No memories yet.</div>';
  document.querySelectorAll('[data-editmem]').forEach(b=>b.addEventListener('click',async()=>{
    const memory=memories.find(m=>m.id===b.dataset.editmem);
    const text=prompt('Edit your saved memory',memory?.text || '');if(text===null)return;
    try{await api('/api/memories/'+b.dataset.editmem,{method:'PUT',body:JSON.stringify({text})});toast('Memory updated.');await loadMemory();}catch(err){toast(err.message);}
  }));
  document.querySelectorAll('[data-delmem]').forEach((b) => b.addEventListener('click', async () => {
    await api(`/api/memories/${b.dataset.delmem}`, { method: 'DELETE' });
    toast('Memory deleted.');
    loadMemory();
  }));
}

$('#memory-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('#memory-text').value.trim();
  if (!text) return;
  try {
    await api('/api/memories', { method: 'POST', body: JSON.stringify({ text }) });
    $('#memory-text').value = '';
    toast('Remembered.');
    loadMemory();
  } catch (err) { toast(err.message); }
});

// ---------- settings ----------
const LEVEL_OPTIONS = ['L0', 'L1', 'L2', 'L3', 'L4'];
const LEVEL_LABEL = { L0: 'L0 · Observe', L1: 'L1 · Suggest', L2: 'L2 · Approve', L3: 'L3 · Automatic', L4: 'L4 · Never' };

async function loadSettings() {
  const { levels } = await api('/api/delegations');
  const meta = await api('/api/status');
  const actionNames = { 'calendar.read': meta.calendarConnected ? 'Read calendar free/busy' : 'Read calendar (not connected)', 'mail.read': 'Read mail', 'draft.create': meta.draftsEnabled ? 'Create a Gmail draft' : 'Gmail drafts (not connected)', 'email.send': 'Send email (not connected)', 'archive.email': 'Archive mail (not connected)', 'delete.email': 'Delete mail (not connected)', payment: 'Payments (not connected)', 'share.external': 'External sharing (not connected)' };
  const rows = Object.entries(levels).map(([type, level]) => `<div class="delegation-row">
    <div><strong>${esc(actionNames[type] || type)}</strong></div>
    <select data-del="${esc(type)}">${LEVEL_OPTIONS.map((l) => `<option value="${l}" ${l === level ? 'selected' : ''}>${LEVEL_LABEL[l]}</option>`).join('')}</select>
  </div>`).join('');
  $('#delegation-list').innerHTML = '<div id="processing-controls"></div>' + rows + '<div style="margin-top:12px"><button class="primary" id="save-del">Save autonomy levels</button></div>';
  const work = await api('/api/processing');
  $('#processing-controls').innerHTML = `<div class="card"><h3>AI and background processing</h3><p class="hint">${esc(work.schedule)}</p><p class="hint">${esc(work.limit)}${work.budget?' Your workspace: '+esc(work.budget.attempts)+' / '+esc(work.budget.limit)+' attempts on '+esc(work.budget.day)+' UTC.':''}</p>${work.tokenAllowance?`<p class="hint">AI quota today: ${esc(work.tokenAllowance.accountedUnits)} / ${esc(work.tokenAllowance.limit)} allowance units; ${esc(work.tokenAllowance.reportedTokens)} provider-reported tokens. Unknown calls keep their full allowance. Not a cost estimate.</p>`:''}<label class="row"><input id="auto-sync" type="checkbox" ${work.settings.autoSync ? 'checked' : ''} ${!meta.connection ? 'disabled' : ''}> Check Gmail read-only hourly while awake</label><label class="row"><input id="low-priority-batch" type="checkbox" ${work.settings.lowPriorityBatchEnabled?'checked':''}> Hold likely bulk-reading mail for the next noon review batch</label><p class="hint">Default off. Applies only to newly queued saved mail, not provider retrieval. Local rules may miss urgency. Explicit asks, deadlines, account/security and payment patterns stay immediate. Deferred mail is already visible in Sources; review cards wait until noon at the app's configured offset, or later if hosting is asleep. Turning off releases unclaimed deferred jobs. No cloud request combines messages and no punctual delivery is promised.</p><label class="row"><input id="attachments-enabled" type="checkbox" ${work.settings.attachmentsEnabled?'checked':''} ${!meta.connection?'disabled':''}> I agree to automatic text-PDF review on new synced mail</label><p class="hint">Default off. At most two PDFs per sync, each up to 500 KB and 10 pages. Downloads from the connected Gmail account, processes only on NexusLife and saves encrypted extracted review in this workspace. Never sent to AI. No OCR, links or automatic actions. Applies only to newly synced messages, not older mail. Disable to stop future reads. Export/removal include saved PDF reviews.</p><p class="hint">Cloud AI sends selected message text and drafting facts to Groq in the US. Email addresses, links and common secrets are redacted first, but this is not full anonymisation. Groq Zero Data Retention must be enabled. No AI tools or automatic sending.</p><p class="hint">${work.inferenceAvailable ? 'Provider ready: Groq / ' + esc(work.model) : 'AI is off: private provider setup is not complete. Rules and templates remain available.'}</p><label class="row"><input id="ai-enabled" type="checkbox" ${work.settings.aiEnabled ? 'checked' : ''} ${!work.inferenceAvailable ? 'disabled' : ''}> I agree to this Groq processing for this workspace</label><p class="hint"><a href="https://console.groq.com/docs/your-data" target="_blank" rel="noopener noreferrer">Groq data policy</a>. Turning AI off stops future queued messages from using cloud AI. A request already sent cannot be recalled. Switching on does not reprocess existing review cards.</p><button class="primary" id="save-processing">Save processing settings</button><h4>Try AI without your inbox</h4><p class="hint">A fixed sample message only. No Gmail access or saved review cards are changed. Up to two checks per account daily.</p><button class="ghost" id="test-ai" ${work.inferenceAvailable ? '' : 'disabled'}>Run sample AI check</button><div id="ai-test-result" role="status" aria-live="polite"></div></div><h3 class="subhead">Autonomy boundaries</h3><p class="hint">Loosening a rule requires identity verification within five minutes. Restricting a rule does not. Google users: <a href="/api/auth/google/stepup">Verify again</a>. Email users: sign out and sign in again. Verification changes no mail/calendar permission.</p>`;
  $('#test-ai').addEventListener('click', async () => {
    const button = $('#test-ai'); button.disabled = true; $('#ai-test-result').textContent = 'Checking with Groq using a synthetic message...';
    try {
      const result = await api('/api/processing/test', { method: 'POST', body: '{}' });
      $('#ai-test-result').innerHTML = `<p class="hint">Real ${esc(result.provider)} inference completed. No inbox message was used.</p><dl class="kv"><dt>Sample summary</dt><dd>${esc(result.summary)}</dd><dt>Reply suggestion</dt><dd class="prewrap">${esc(result.draft.bodyText)}</dd>${result.draft.needsInput ? `<dt>Question for you</dt><dd>${esc(result.draft.questionForUser)}</dd>` : ''}</dl>`;
    } catch (err) { $('#ai-test-result').textContent = err.message; }
    finally { button.disabled = false; }
  });
  const cal = meta.mode === 'live' ? await api('/api/calendar') : null;
  if (cal) {
  const calCard = document.createElement('div');
  calCard.className = 'card';
  const when = cal.imported ? new Date(cal.importedAt).toLocaleString() : '';
  calCard.innerHTML = `<h3>${cal.googleCalendarConnected ? 'Calendar availability (live Google Calendar)' : 'Calendar availability (from a file)'}</h3><p class="hint">${esc(cal.note)}</p>` +
    (cal.imported ? `<dl class="kv"><dt>Imported</dt><dd>${esc(when)}</dd><dt>Busy blocks kept</dt><dd>${cal.busyBlocks}</dd><dt>Status</dt><dd>${cal.fresh ? 'Current (valid for 3 days)' : 'Out of date. Re-import before relying on availability'}${cal.complete ? '' : '. Some items could not be read, so checks are flagged incomplete'}</dd></dl>` : (cal.googleCalendarConnected ? '<p class="hint">Live free/busy is used for reply checks. A file import is optional and only a fallback if the connection is removed.</p>' : '<p class="hint">Nothing imported. Reply suggestions will say availability was not checked.</p>')) +
    `<label class="row" for="cal-file"><span>${cal.googleCalendarConnected ? 'Optional fallback: choose an .ics export' : 'Choose an .ics export'}</span></label><input id="cal-file" type="file" accept=".ics,text/calendar"><div class="row"><button class="primary" id="cal-import" disabled>Import busy times</button>${cal.imported ? '<button class="ghost danger" id="cal-remove">Remove calendar data</button>' : ''}</div>${cal.googleCalendarConnected ? '<div class="row"><button class="ghost" id="cal-check">Check live calendar now</button></div>' : ''}<div id="cal-result" role="status" aria-live="polite" class="hint"></div>`;
  const subhead = $('#processing-controls').querySelector('.subhead');
  $('#processing-controls').insertBefore(calCard, subhead);
  $('#cal-file').addEventListener('change', () => { $('#cal-import').disabled = !$('#cal-file').files.length; });
  $('#cal-import').addEventListener('click', async () => {
    const file = $('#cal-file').files[0]; if (!file) return;
    if (file.size > 500000) { $('#cal-result').textContent = 'File is too large. Export a shorter date range.'; return; }
    $('#cal-import').disabled = true;
    try {
      await api('/api/calendar', { method: 'PUT', body: JSON.stringify({ ics: await file.text() }) });
      toast('Busy times imported. Titles and details were discarded.'); await loadSettings();
    } catch (err) { $('#cal-result').textContent = err.message; $('#cal-import').disabled = false; }
  });
  const checkBtn = $('#cal-check');
  if (checkBtn) checkBtn.addEventListener('click', async () => {
    checkBtn.disabled = true; $('#cal-result').textContent = 'Checking free/busy...';
    try { const r = await api('/api/calendar/check', { method: 'POST', body: '{}' }); $('#cal-result').textContent = 'Live check worked: ' + r.busyBlocksNext7Days + ' busy block(s) in the next 7 days. Only times were read.'; }
    catch (err) { $('#cal-result').textContent = err.message; }
    finally { checkBtn.disabled = false; }
  });
  const removeBtn = $('#cal-remove');
  if (removeBtn) removeBtn.addEventListener('click', async () => {
    try { await api('/api/calendar', { method: 'DELETE' }); toast('Calendar data removed.'); await loadSettings(); } catch (err) { toast(err.message); }
  });
  }
  $('#save-processing').addEventListener('click', async () => {
    const button = $('#save-processing'); button.disabled = true;
    try {
      await api('/api/processing', { method: 'PUT', body: JSON.stringify({ autoSync: $('#auto-sync').checked, aiEnabled: $('#ai-enabled').checked,lowPriorityBatchEnabled:$('#low-priority-batch').checked,attachmentsEnabled:$('#attachments-enabled').checked,attachmentConsent:'pdf-local-v1', consent: 'groq-zdr-v1' }) });
      toast('Processing settings saved. Nothing will be sent to Gmail.'); await loadStatus(); await loadSettings();
    } catch (err) { toast(err.message); button.disabled = false; }
  });
  document.querySelectorAll('[data-del]').forEach((sel) => sel.addEventListener('change', () => { levels[sel.dataset.del] = sel.value; }));
  $('#save-del').addEventListener('click', async () => {
    try {
      await api('/api/delegations', { method: 'PUT', body: JSON.stringify({ levels }) });
      toast('Autonomy levels saved.');
    } catch (err) { toast(err.message); }
  });
  const conn = meta.connection;
  $('#connection-info').innerHTML = conn
    ? `<div class="card"><div class="kv"><dt>Provider</dt><dd>Google</dd><dt>Account</dt><dd>${esc(conn.email)}</dd><dt>Scopes</dt><dd class="mono">${esc(conn.scopes.join(' '))}</dd></div>${meta.calendarEnabled && !meta.calendarConnected ? '<p class="hint"><a href="/api/integrations/google/start">Add live Google Calendar free/busy (read-only)</a>. Google asks for consent again. NexusLife reads busy times only, never event titles, and cannot create or change events.</p>' : ''}</div>`
    : `<div class="empty">${meta.googleConfigured ? (meta.gmailConnectionAllowed ? 'Not connected. <a href="/api/integrations/google/start">Connect Gmail read-only</a>. Google testing restrictions apply.' : 'Gmail is not connected. Your workspace is private; Gmail access is currently limited to the approved trial account.') : 'Not connected. This is a shared sample workspace. Private Google access stays disabled until durable storage and account setup are ready.'}</div>`;
}

document.querySelectorAll('[data-open-settings]').forEach(b => b.addEventListener('click', () => document.querySelector('[data-tab=settings]').click()));
// ---------- boot ----------
(async () => {
  // The free server can still be starting. Retry quietly for up to 2 minutes.
  for (let attempt = 0; ; attempt++) {
    try { await loadStatus(); break; }
    catch {
      if (attempt >= 24) { $('#brief-body').innerHTML = '<div class="empty"><strong>NexusLife could not be reached.</strong><p>Check your internet connection and refresh the page.</p></div>'; $('#summary-line').textContent = 'Not connected.'; return; }
      $('#brief-body').innerHTML = '<div class="empty"><strong>NexusLife is waking up.</strong><p>The free server sleeps when nobody uses it and takes about a minute to start. This page will continue by itself.</p></div>';
      $('#summary-line').textContent = 'Starting up…';
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  const params = new URLSearchParams(location.search);
  const errors = { expired: 'Sign-in expired. Please start again.', cancelled: 'Google sign-in was cancelled. No new access was granted.', session_changed: 'Your session changed. Start Gmail connection again.', account_mismatch: 'Use the same account you signed in with.', gmail_testing_only: 'Gmail connection is limited to the private trial account.', gmail_scope_missing: 'Gmail read-only permission was not granted.', refresh_missing: 'Google did not provide offline access. The existing connection has not been removed.', failed: 'Sign-in could not finish. Please try again.' };
  if (params.has('auth_error')) toast(errors[params.get('auth_error')] || errors.failed);
  else if (params.has('auth')) toast(params.get('auth') === 'gmail_connected' ? 'Gmail connected. Sending stays disabled.' : 'Signed in to your private workspace.');
  if (params.has('auth') || params.has('auth_error')) history.replaceState({}, '', '/workspace');
  if (state.status.mode === 'live' && !state.status.signedIn) { location.replace('/login' + location.search); return; }
  if (state.status.signedIn) { await loadApprovals(); await loadTab(); }
  else if (state.status.mode === 'demo') {
    try { await api('/api/demo/start', { method: 'POST', body: '{}' }); await loadStatus(); await loadApprovals(); await loadTab(); }
    catch { showSignedOut(); }
  } else showSignedOut();
  setInterval(() => { if (state.tab === 'approvals' && state.status?.signedIn && !document.hidden) loadApprovals().catch(() => {}); }, 20000);
})();

function loadPrivacy() {
  const el = $('#privacy-controls');
  if (!state.status?.signedIn || state.status.mode === 'demo') { el.innerHTML = '<p>Sign in to a private workspace to export or remove your data. These controls are disabled in the sample workspace.</p>'; return; }
  el.innerHTML = `<h3>Export your workspace</h3><p>The download contains private synced mail, memories, tasks and review cards. Store it securely. It excludes login sessions, OAuth tokens and encryption keys. This is not an importable backup.</p><a class="login-link" href="/api/workspace/export" download>Download private JSON export</a><h3>Delete app workspace</h3><p>This removes active workspace data and all app sessions, not your external accounts. Audit history and provider-managed backups may remain. Sign in within the last ten minutes, disable hourly processing and wait for running jobs first. Export before deleting if you want a copy.</p><form id="delete-workspace-form"><label for="delete-email">Workspace email</label><input id="delete-email" type="email" required autocomplete="off"><label for="delete-confirmation">Type DELETE MY WORKSPACE</label><input id="delete-confirmation" required autocomplete="off"><button class="danger ghost" type="submit">Delete app workspace</button></form><p id="delete-result" role="status" aria-live="polite"></p>`;
  $('#delete-workspace-form').addEventListener('submit',async e=>{
    e.preventDefault();
    if (!confirm('Permanently remove active data from this app workspace? External accounts and audit history are not deleted.')) return;
    const button=e.target.querySelector('button');button.disabled=true;
    try {const r=await api('/api/workspace',{method:'DELETE',body:JSON.stringify({email:$('#delete-email').value,confirmation:$('#delete-confirmation').value})});$('#delete-result').textContent=r.note;e.target.remove();}
    catch(err){$('#delete-result').textContent=err.message;button.disabled=false;}
  });
}

$('#study-pdf-run').addEventListener('click',async()=>{
 const file=$('#study-pdf').files[0];const el=$('#study-pdf-result');if(!file){el.textContent='Choose a text PDF first.';return;}if(file.size>512000){el.textContent='File exceeds 500 KB.';return;}
 const button=$('#study-pdf-run');button.disabled=true;el.textContent='Reading text locally on the app server...';
 try{const bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);const r=await api('/api/knowledge/pdf',{method:'POST',body:JSON.stringify({base64:btoa(binary)})});el.innerHTML=`<p>${esc(r.note)}</p>${r.quarantined?'':`<p>${esc(r.summary)}</p><ul>${r.checklist.map(t=>`<li>${esc(t)}</li>`).join('')}</ul>${r.deadline?`<p>Unconfirmed date found: ${esc(fmtTime(r.deadline))}</p>`:''}`}`;}catch(err){el.textContent=err.message;}finally{button.disabled=false;}
});

$('#manual-pack-run').addEventListener('click',async()=>{
 const el=$('#manual-pack-result');try{const r=await api('/api/packs/prepare',{method:'POST',body:JSON.stringify({kind:$('#manual-pack-kind').value,text:$('#manual-pack-text').value})});el.innerHTML=`<p>${esc(r.note)}</p>${r.quarantined?'':`<ul>${r.checklist.map(t=>`<li>${esc(t.text)} (unconfirmed)</li>`).join('')}</ul><h4>Questions to settle</h4><ul>${r.questions.map(q=>`<li>${esc(q)}</li>`).join('')}</ul>${r.deadline?`<p>Date found: ${esc(fmtTime(r.deadline))}, unconfirmed</p>`:''}`}`;}catch(err){el.textContent=err.message;}
});

// ---------- read-only four-class triage ----------
async function loadTriage() {
  if (state.status?.mode === 'live' && !state.status.signedIn) return showSignedOut('#triage-list');
  $('#triage-list').innerHTML='<div class="empty" role="status">Loading inbox suggestions...</div>';
  const data=await api('/api/triage');
  $('#triage-note').textContent=data.note;
  $('#triage-counts').innerHTML=Object.entries(data.counts).map(([label,count])=>`<span class="flag ${label==='Urgent'?'warn':'info'}">${esc(label)}: ${esc(count)}</span>`).join('')+`<span class="meta">Held back: ${esc(data.heldBack)}</span>`;
  $('#triage-list').innerHTML=data.items.length ? data.items.map(i=>`<div class="card"><div class="card-head"><h3>${esc(i.subject)}</h3><span class="flag ${i.label==='Urgent'?'warn':'info'}">${esc(i.label)}${i.reviewNeeded?' · review needed':i.label==='Archive'?' suggestion':''}</span></div><p class="meta">${esc(i.from)}${i.date?' · '+esc(fmtTime(i.date)):''}</p><p>${esc(i.reason)}</p>${i.deadline?`<p class="hint">Date found: ${esc(fmtTime(i.deadline))} (unconfirmed)</p>`:''}<p>${sourceLink(i.eventId)}</p></div>`).join('') : '<div class="empty">No processed messages to classify yet.</div>';
}

$('#knowledge-search-form').addEventListener('submit',async e=>{
 e.preventDefault();const buttons=[...e.target.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);const synth=e.submitter?.value==='synthesize';$('#knowledge-status').textContent=synth?'Building saved-source brief...':'Searching saved context...';
 try{const payload={query:$('#knowledge-query').value,...(e.submitter?.value==='related'?{mode:'related'}:{})};if(synth){payload.notes=$('#knowledge-notes').value;const file=$('#knowledge-pdf').files[0];if(file){if(file.size>512000)throw Error('PDF exceeds 500 KB');const bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(const b of bytes)binary+=String.fromCharCode(b);payload.pdfBase64=btoa(binary);}}const d=await api(synth?'/api/knowledge/synthesize':'/api/knowledge/search',{method:'POST',body:JSON.stringify(payload)});$('#knowledge-note').textContent=d.note;const results=synth?d.sources:d.results;$('#knowledge-status').textContent=results.length+(synth?' matching source(s). ':' saved source(s). ')+d.heldBack+' suspicious message(s) excluded.'+(synth?' '+(d.manualHeldBack||0)+' temporary source(s) held back. '+(d.savedPdfHeldBack||0)+' saved PDF review(s) held back.':'');
 const briefLink=i=>i.ephemeral?`<span class="hint">${esc(i.sourceLocation)}${Number.isInteger(i.sourceStart)?`, characters ${i.sourceStart+1}-${i.sourceEnd}`:''}. Temporary input, not saved.</span>`:(i.savedPdf?`<span class="hint">${esc(i.sourceLocation)}${Number.isInteger(i.sourceStart)?`, characters ${i.sourceStart+1}-${i.sourceEnd}`:''}. Saved snapshot.</span> `:'')+sourceLink(i.sourceId);
 const plan=synth&&d.reviewPlan?`<div class="card"><h3>Source review plan</h3><p class="hint">${esc(d.reviewPlan.note)}</p>${d.reviewPlan.gaps.length?'<h4>Decisions still open</h4>'+d.reviewPlan.gaps.map(g=>`<p>${esc(g.question)}</p>`).join(''):''}${d.reviewPlan.steps.length?'<ol>'+d.reviewPlan.steps.map(s=>`<li><strong>${esc(s.instruction)}</strong><p>${esc(s.sourceText)} (unconfirmed)</p>${briefLink(s)}${s.possibleDates.length?`<p class="hint">Possible source dates: ${s.possibleDates.map(esc).join(', ')}. Not a commitment.</p>`:''}</li>`).join('')+'</ol>':''}</div>`:'';
 const relationships=synth&&d.relations?`<div class="card"><h3>Related source hints</h3><p class="hint">${esc(d.relations.note)}</p>${d.relations.edges.length?'<ul>'+d.relations.edges.map(e=>`<li>${esc(d.sources.find(s=>s.id===e.from)?.title||e.from)} ↔ ${esc(d.sources.find(s=>s.id===e.to)?.title||e.to)}<p>${esc(e.type==='owner-added-reference'?'Owner-added reference':'Inferred shared wording')}: ${esc(e.evidence?.map(p=>p.left.text).join(', ')||'saved source link')}. ${esc(e.note)}</p></li>`).join('')+'</ul>':'<p>No relationship hint met the bounded source rules.</p>'}</div>`:'';
 const brief=synth?`${plan}${relationships}<div class="card"><h3>Possible milestones</h3><p class="hint">Dates found in source text, not a schedule. Conflicting dates stay separate.</p>${d.milestones.length?d.milestones.map(m=>`<p>${esc(m.label)}<br><strong>${esc(fmtTime(m.date))}</strong> (unconfirmed)<br>${briefLink(m)}</p>`).join(''):'<p>No dated milestone found in matching sources.</p>'}<h3>Possible action lines</h3>${d.checklist.length?`<ul>${d.checklist.map(i=>`<li>${esc(i.text)} (unconfirmed) ${briefLink(i)}</li>`).join('')}</ul>`:'<p>No action lines found by the source rules.</p>'}</div><h3>Source excerpts</h3>`:'';
 $('#knowledge-results').innerHTML=brief+(results.map(r=>`<div class="card"><span class="flag info">${esc(r.kind)}</span><h3>${esc(r.title)}</h3>${synth?`<p class="hint">Literal opening summary, unconfirmed</p><p class="prewrap">${esc(plainPreview(r.summary))}</p>`:''}<p class="hint">${d.method?'Related excerpt, some query words may be absent. Similarity '+esc(r.score)+', not confidence.':'Matching excerpt'}</p><p class="prewrap">${esc(plainPreview(r.excerpt))}</p>${r.date?`<p class="meta">Saved source date: ${esc(fmtTime(r.date))}</p>`:''}${r.kind==='message'?sourceLink(r.id):r.kind==='saved-pdf'?`<p class="hint">${esc(r.location||'Saved PDF page '+r.page)}. Saved snapshot, not current Gmail state.</p>${sourceLink(r.eventId)}`:r.ephemeral?'<p class="hint">Temporary input, not saved. Re-select the PDF or paste notes to build again.</p>':'<p class="hint">View or edit this entry in Memory. Owner-authored context, never permission to act.</p>'}</div>`).join('')||'<div class="empty">No match in the bounded saved context. This does not mean the information does not exist.</div>');
 }catch(err){$('#knowledge-status').textContent=err.message;}finally{buttons.forEach(b=>b.disabled=false);}
});

async function loadContextRecords(){
 const [data,eventData]=await Promise.all([api('/api/context-records'),api('/api/events')]);
 $('#context-form').querySelectorAll('input,textarea,select,button').forEach(e=>e.disabled=state.status?.mode==='demo');
 $('#context-note').textContent=data.note;$('#context-status').textContent=data.unavailable?data.unavailable+' record(s) unavailable. Existing encrypted data has not been changed.':'';
 $('#context-sources').innerHTML=eventData.events.slice(-100).map(e=>`<option value="${esc(e.id)}">${esc(e.subject||'(no subject)')}</option>`).join('');
 const sources=new Map(eventData.events.map(e=>[e.id,e]));
 $('#context-list').innerHTML=data.records.map(r=>`<div class="card"><span class="flag ${r.status==='active'?'info':'warn'}">${esc(r.kind)} · ${esc(r.status)}</span><h3>${esc(r.title)}</h3><p class="prewrap">${esc(r.text)}</p><p class="hint">Saved ${esc(fmtTime(r.updatedAt||r.createdAt))}. Owner-authored, not verified or permission to act.</p>${r.sources.map(s=>s.available?`<p>${esc(sources.get(s.id)?.subject||'Saved source')} ${sourceLink(s.id)}</p>`:'<p class="hint">Source reference unavailable. Do not treat it as verified.</p>').join('')}<div class="card-actions"><button class="ghost" data-context-edit="${esc(r.id)}">Edit</button><button class="ghost" data-context-status="${esc(r.id)}">${r.status==='active'?'Mark superseded':'Mark active'}</button><button class="danger" data-context-delete="${esc(r.id)}">Delete private record</button></div></div>`).join('')||'<div class="empty">No structured context or decisions saved.</div>';
 document.querySelectorAll('[data-context-edit]').forEach(b=>b.addEventListener('click',async()=>{const r=data.records.find(r=>r.id===b.dataset.contextEdit);const title=prompt('Edit record title',r.title);if(title===null)return;const text=prompt('Edit context or decision and reason',r.text);if(text===null)return;try{await api('/api/context-records/'+encodeURIComponent(r.id),{method:'PUT',body:JSON.stringify({...r,title,text})});await loadContextRecords();}catch(e){$('#context-status').textContent=e.message;}}));
 document.querySelectorAll('[data-context-status]').forEach(b=>b.addEventListener('click',async()=>{const r=data.records.find(r=>r.id===b.dataset.contextStatus);try{await api('/api/context-records/'+encodeURIComponent(r.id),{method:'PUT',body:JSON.stringify({...r,status:r.status==='active'?'superseded':'active'})});await loadContextRecords();}catch(e){$('#context-status').textContent=e.message;}}));
 document.querySelectorAll('[data-context-delete]').forEach(b=>b.addEventListener('click',async()=>{try{await api('/api/context-records/'+encodeURIComponent(b.dataset.contextDelete),{method:'DELETE'});await loadContextRecords();}catch(e){$('#context-status').textContent=e.message;}}));
}
$('#context-form').addEventListener('submit',async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;try{const sourceIds=[...$('#context-sources').selectedOptions].map(o=>o.value);if(sourceIds.length>5)throw Error('Choose at most five saved messages');await api('/api/context-records',{method:'POST',body:JSON.stringify({kind:$('#context-kind').value,status:'active',title:$('#context-title').value,text:$('#context-text').value,sourceIds})});e.target.reset();await loadContextRecords();$('#context-status').textContent='Private record saved. No task, grant or external action created.';}catch(err){$('#context-status').textContent=err.message;}finally{button.disabled=false;}});

async function performPasskey(purpose){
 try{if(!window.PublicKeyCredential||!window.SimpleWebAuthnBrowser)throw Error('Passkeys are not available in this browser. Use your original sign-in method.');
 const optionsJSON=await api('/api/passkeys/'+purpose+'/options',{method:'POST',body:'{}'});
 const response=purpose==='register'?await SimpleWebAuthnBrowser.startRegistration({optionsJSON}):await SimpleWebAuthnBrowser.startAuthentication({optionsJSON});
 await api('/api/passkeys/'+purpose+'/verify',{method:'POST',body:JSON.stringify(response)});
 if(purpose==='authenticate')location.reload();else{toast('Passkey added. Keep your original sign-in for recovery.');await loadPasskeys();}
 }catch(err){toast(err.name==='NotAllowedError'?'Passkey request cancelled. Your existing sign-in still works.':err.message);}
}
async function loadPasskeys(){const el=$('#passkey-list');if(!el)return;const add=$('#add-passkey');add.disabled=!state.status?.signedIn||state.status?.demo;add.onclick=()=>performPasskey('register');if(add.disabled){el.textContent='Available only in a private signed-in workspace.';return;}const data=await api('/api/passkeys');el.innerHTML=data.passkeys.map((p,i)=>`<div class="card"><h4>Passkey ${i+1}</h4><p>Added ${esc(fmtTime(p.createdAt))}</p><p class="hint">${p.lastUsedAt?'Last used '+esc(fmtTime(p.lastUsedAt)):'Not used to sign in yet'}. ${p.backedUp?'Authenticator reports a backup.':'No backup reported by authenticator.'}</p><button class="danger ghost" data-passkey-remove="${esc(p.id)}">Remove passkey</button></div>`).join('')||'<p>No passkeys added.</p>';el.querySelectorAll('[data-passkey-remove]').forEach(b=>b.onclick=async()=>{if(!confirm('Remove this passkey and revoke all other app sessions? Keep your original sign-in for recovery.'))return;try{await api('/api/passkeys/'+encodeURIComponent(b.dataset.passkeyRemove),{method:'DELETE'});await loadPasskeys();toast('Passkey removed. Other app sessions revoked.');}catch(e){toast(e.message);}});}

function saveLedgerButton(eventId){return `<button class="ghost" data-ledger-save="${esc(eventId)}" ${state.status?.demo?'disabled':''}>Save or replace encrypted snapshot</button>`;}
document.addEventListener('click',async e=>{const b=e.target.closest('[data-ledger-save]');if(!b)return;b.disabled=true;try{await api('/api/ledger/snapshots',{method:'POST',body:JSON.stringify({eventId:b.dataset.ledgerSave})});await loadLedgerSnapshots();toast('Encrypted evidence snapshot saved. Amounts remain unconfirmed.');}catch(err){toast(err.message);}finally{b.disabled=false;}});
async function loadLedgerSnapshots(){const el=$('#ledger-snapshot-list');if(!el)return;const data=await api('/api/ledger/snapshots');el.innerHTML=`<p class="hint">${esc(data.note)}</p>`+data.snapshots.map(s=>`<div class="card"><h4>${esc(s.entry.label)}</h4><p class="hint">Captured ${esc(fmtTime(s.capturedAt))}. Current saved source: ${esc(s.sourceStatus)}.</p>${s.sourceStatus!=='matches-saved-snapshot'?'<p class="flag warn">Source changed or unavailable. Check the original before relying on this snapshot.</p>':''}${s.entry.amountCandidates.map(a=>`<p>${esc(a.text)} <span class="flag info">unconfirmed${a.role&&a.role!=='unclassified'?' '+esc(a.role):' source amount'}</span></p>`).join('')}${s.entry.dateMentions.map(d=>`<p>${esc(d.type)} ${esc(d.date)} · ${esc(d.status)} (date only, unconfirmed)</p>`).join('')}${sourceLink(s.entry.eventId)}<button class="danger ghost" data-ledger-delete="${esc(s.id)}">Delete private snapshot</button></div>`).join('')+(data.snapshots.length?'':'<p>No private snapshots saved.</p>')+(data.unavailable?`<p class="flag warn">${esc(data.unavailable)} saved snapshots could not be read.</p>`:'');el.querySelectorAll('[data-ledger-delete]').forEach(b=>b.onclick=async()=>{if(!confirm('Delete this saved private evidence snapshot? The source message is kept.'))return;try{await api('/api/ledger/snapshots/'+encodeURIComponent(b.dataset.ledgerDelete),{method:'DELETE'});await loadLedgerSnapshots();}catch(err){toast(err.message);}});}
