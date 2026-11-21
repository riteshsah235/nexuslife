/* NexusLife UI client */
const $ = (sel) => document.querySelector(sel);
const state = { status: null, tab: 'approvals' };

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
  const d = new Date(iso);
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

// ---------- tabs ----------
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.tab = btn.dataset.tab;
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${state.tab}`));
    loadTab();
  });
});

async function loadTab() {
  try {
    if (state.tab === 'approvals') await loadApprovals();
    if (state.tab === 'activity') await loadActivity();
    if (state.tab === 'audit') await loadAudit();
    if (state.tab === 'memory') await loadMemory();
    if (state.tab === 'settings') await loadSettings();
  } catch (err) {
    if (String(err.message).includes('not signed in')) return showSignedOut();
    toast(err.message);
  }
}

function showSignedOut() {
  $('#approval-list').innerHTML = `<div class="empty">${state.status?.googleConfigured
    ? '<a href="/api/auth/google/start"><button class="primary">Sign in with Google</button></a>'
    : 'Not signed in.'}</div>`;
}

// ---------- status ----------
async function loadStatus() {
  state.status = await api('/api/status');
  const chip = $('#mode-chip');
  if (state.status.mode === 'live') { chip.textContent = 'LIVE'; chip.className = 'chip live'; }
  else { chip.textContent = 'DEMO - sample mail'; chip.className = 'chip demo'; }
  $('#user-chip').textContent = state.status.signedIn ? (state.status.connection?.email || 'signed in') : '';
  $('#ingest').textContent = state.status.mode === 'live' ? 'Sync inbox' : 'Run the sample inbox';
  $('#approvals-hint').textContent = state.status.mode === 'live'
    ? 'New mail is triaged, checked against your calendar, and drafted. Nothing is sent here - approvals create Gmail drafts. Sending stays disabled in this deployment.'
    : 'Demo mode runs the full pipeline on bundled sample mail (including a prompt-injection attempt) with sample calendar data. No real account is touched.';
  $('#memory-text').disabled = state.status.mode === 'demo';
  $('#memory-form button').disabled = state.status.mode === 'demo';
  if (state.status.mode === 'demo') $('#memory-text').placeholder = 'Personal memory entry is disabled in this shared demo';
  $('#send-state').textContent = state.status.sendEnabled ? 'enabled' : 'disabled';
  $('#killswitch').style.display = state.status.connection ? '' : 'none';
}

$('#ingest').addEventListener('click', async () => {
  try {
    if (state.status.mode === 'demo' && !state.status.signedIn) await api('/api/demo/start', { method: 'POST', body: '{}' });
    const result = state.status.mode === 'live'
      ? await api('/api/sync', { method: 'POST', body: '{}' })
      : await api('/api/demo/ingest', { method: 'POST', body: '{}' });
    toast(state.status.mode === 'live' ? `Synced ${result.synced} new message(s)` : `Ingested ${result.ingested} sample message(s)`);
    await loadStatus();
    await loadApprovals();
  } catch (err) { toast(err.message); }
});

$('#killswitch').addEventListener('click', async () => {
  if (!confirm('Revoke Google access, remove the connection and cancel all queued actions? The audit trail is preserved.')) return;
  try {
    await api('/api/killswitch', { method: 'POST', body: '{}' });
    toast('Kill switch activated. Google access revoked.');
    await loadStatus();
    await loadTab();
  } catch (err) { toast(err.message); }
});

// ---------- approvals ----------
async function loadApprovals() {
  const { approvals } = await api('/api/approvals');
  const pending = approvals.filter((a) => a.status === 'pending');
  $('#pending-count').textContent = pending.length || '';
  const list = $('#approval-list');
  if (!approvals.length) {
    list.innerHTML = '<div class="empty">No approval cards yet. Run the pipeline above.</div>';
    return;
  }
  list.innerHTML = approvals.map(cardHtml).join('');
  list.querySelectorAll('[data-approve]').forEach((b) => b.addEventListener('click', () => approve(b.dataset.approve)));
  list.querySelectorAll('[data-reject]').forEach((b) => b.addEventListener('click', () => rejectCard(b.dataset.reject)));
  list.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
    const box = document.getElementById(`draftbox-${b.dataset.edit}`);
    box.style.display = box.style.display === 'none' ? '' : 'none';
  }));
}

function cardHtml(a) {
  const v = a.verification || { checks: [] };
  const flags = [];
  if (a.sourceEvent?.demo) flags.push('<span class="flag info">sample data</span>');
  if (a.extractionSummary?.injectionSuspected) flags.push('<span class="flag bad">injection suspected - treated as data</span>');
  if (a.extractionSummary?.deadline) flags.push(`<span class="flag warn">deadline ${esc(new Date(a.extractionSummary.deadline).toLocaleDateString())}</span>`);
  flags.push(v.ok ? '<span class="flag ok">verified</span>' : '<span class="flag warn">unverified</span>');
  const statusFlag = a.status === 'pending' ? '' : `<span class="flag ${a.status === 'rejected' ? 'bad' : 'ok'}">${esc(a.status)}</span>`;

  const checks = (v.checks || []).map((c) => `<li class="${c.ok ? 'ok' : 'fail'}">${esc(c.name)} - ${esc(c.detail)}</li>`).join('');
  const slots = (a.freeSlots || []).map((s) => `<span class="flag ok">${esc(fmtTime(s.start))}</span>`).join('');
  const conflicts = (a.conflicts || []).map((c) => `<span class="flag warn">clashes: ${esc(fmtTime(c.start))}</span>`).join('');

  return `<div class="card ${a.status === 'pending' ? '' : 'done'}">
    <h4>${esc(a.sourceEvent?.subject || '(no subject)')}</h4>
    <div class="meta">from ${esc(a.sourceEvent?.from || '')} &middot; ${esc(fmtTime(a.sourceEvent?.date))} &middot; action: ${esc(a.actionType)}</div>
    <div>${flags.join('')}${statusFlag}</div>
    <dl class="kv">
      <dt>Summary</dt><dd>${esc(a.extractionSummary?.summary || '')}</dd>
      ${conflicts ? `<dt>Conflict</dt><dd>${conflicts}</dd>` : ''}
      ${slots ? `<dt>Free slots</dt><dd>${slots}</dd>` : ''}
      <dt>Policy</dt><dd>${esc((a.policy?.reasons || []).join('; '))}</dd>
    </dl>
    <ul class="checks">${checks}</ul>
    <div class="draft-box">
      <button class="ghost" data-edit="${a.id}" type="button">${a.status === 'pending' ? 'Review / edit draft' : 'View draft'}</button>
      <div id="draftbox-${a.id}" style="display:none; margin-top:10px;">
        <label>To</label><input type="text" value="${esc((a.draft.to || []).join(', '))}" disabled>
        <label>Subject</label><input type="text" id="subject-${a.id}" value="${esc(a.draft.subject)}" ${a.status === 'pending' ? '' : 'disabled'}>
        <label>Body</label><textarea id="body-${a.id}" ${a.status === 'pending' ? '' : 'disabled'}>${esc(a.draft.bodyText)}</textarea>
      </div>
    </div>
    <div class="source"><strong>Source excerpt</strong> (${a.sourceEvent?.demo ? 'sample' : 'inbox'}): ${esc(a.sourceEvent?.snippet || '')}</div>
    ${a.status === 'pending' ? `<div class="card-actions">
      <button class="ok" data-approve="${a.id}">${state.status?.mode === 'live' ? 'Approve &amp; create Gmail draft' : 'Approve &amp; record draft (sample only, nothing sent)'}</button>
      <button class="danger ghost" data-reject="${a.id}">Reject</button>
    </div>` : ''}
  </div>`;
}

async function approve(id) {
  const subject = document.getElementById(`subject-${id}`)?.value;
  const bodyText = document.getElementById(`body-${id}`)?.value;
  try {
    const result = await api(`/api/approvals/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ draft: subject !== undefined ? { subject, bodyText } : undefined }),
    });
    toast(result.approval?.status === 'executed' ? 'Approved. Draft created (nothing sent).' : 'Approved.');
    await loadApprovals();
  } catch (err) { toast(err.message); }
}

async function rejectCard(id) {
  try {
    await api(`/api/approvals/${id}/reject`, { method: 'POST', body: '{}' });
    toast('Rejected. Nothing will be executed.');
    await loadApprovals();
  } catch (err) { toast(err.message); }
}

// ---------- activity ----------
async function loadActivity() {
  const [{ runs }, { events }] = await Promise.all([api('/api/runs'), api('/api/events')]);
  $('#run-list').innerHTML = runs.length ? `<table><tr><th>Run</th><th>State</th><th>Steps</th><th>Started</th></tr>${runs.map((r) => `<tr>
    <td class="mono">${esc(r.id.slice(0, 14))}...</td>
    <td>${esc(r.state)}</td>
    <td>${(r.steps || []).map((s) => `<span class="step ${s.ok === false ? 'fail' : 'ok'}">${esc(s.name)}</span>`).join('')}</td>
    <td>${esc(fmtTime(r.createdAt))}</td>
  </tr>`).join('')}</table>` : '<div class="empty">No runs yet.</div>';
  $('#event-list').innerHTML = events.length ? `<table><tr><th>From</th><th>Subject</th><th>Source</th><th>Received</th></tr>${events.map((e) => `<tr>
    <td>${esc(e.from)}</td><td>${esc(e.subject)}</td>
    <td>${e.demo ? '<span class="flag info">sample</span>' : 'gmail'}</td>
    <td>${esc(fmtTime(e.receivedAt))}</td>
  </tr>`).join('')}</table>` : '<div class="empty">No mail ingested yet.</div>';
}

// ---------- audit ----------
async function loadAudit() {
  const { verification, entries } = await api('/api/audit');
  const chip = $('#audit-status');
  chip.textContent = verification.ok ? `chain intact (${verification.count})` : `BROKEN at #${verification.brokenAt}`;
  chip.className = `chip ${verification.ok ? 'ok' : 'bad'}`;
  $('#audit-list').innerHTML = entries.length ? `<table><tr><th>#</th><th>Type</th><th>At</th><th>Hash</th></tr>${entries.map((e) => `<tr>
    <td>${e.seq}</td><td>${esc(e.type)}</td><td>${esc(fmtTime(e.at))}</td>
    <td class="mono">${esc(e.hash.slice(0, 16))}...</td>
  </tr>`).join('')}</table>` : '<div class="empty">No audit entries yet.</div>';
}

// ---------- memory ----------
async function loadMemory() {
  const { memories } = await api('/api/memories');
  $('#memory-list').innerHTML = memories.length
    ? memories.map((m) => `<div class="memory-item"><span>${esc(m.text)}</span><button class="ghost" data-delmem="${m.id}">Delete</button></div>`).join('')
    : '<div class="empty">No memories yet.</div>';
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
const LEVEL_LABEL = { L0: 'L0 observe', L1: 'L1 suggest', L2: 'L2 approve', L3: 'L3 auto+undo', L4: 'L4 never' };

async function loadSettings() {
  const { levels } = await api('/api/delegations');
  const meta = await api('/api/status');
  const rows = Object.entries(levels).map(([type, level]) => `<div class="delegation-row">
    <div><strong>${esc(type)}</strong></div>
    <select data-del="${esc(type)}">${LEVEL_OPTIONS.map((l) => `<option value="${l}" ${l === level ? 'selected' : ''}>${LEVEL_LABEL[l]}</option>`).join('')}</select>
  </div>`).join('');
  $('#delegation-list').innerHTML = rows + '<div style="margin-top:12px"><button class="primary" id="save-del">Save autonomy levels</button></div>';
  document.querySelectorAll('[data-del]').forEach((sel) => sel.addEventListener('change', () => { levels[sel.dataset.del] = sel.value; }));
  $('#save-del').addEventListener('click', async () => {
    try {
      await api('/api/delegations', { method: 'PUT', body: JSON.stringify({ levels }) });
      toast('Autonomy levels saved.');
    } catch (err) { toast(err.message); }
  });
  const conn = meta.connection;
  $('#connection-info').innerHTML = conn
    ? `<div class="card"><div class="kv"><dt>Provider</dt><dd>Google</dd><dt>Account</dt><dd>${esc(conn.email)}</dd><dt>Scopes</dt><dd class="mono">${esc(conn.scopes.join(' '))}</dd></div></div>`
    : `<div class="empty">${meta.googleConfigured ? 'Not connected. <a href="/api/auth/google/start">Sign in with Google</a>' : 'Google OAuth is not configured on this deployment. The app is running on sample mail. See the README for setup.'}</div>`;
}

// ---------- boot ----------
(async () => {
  await loadStatus();
  if (state.status.signedIn) await loadApprovals();
  else if (state.status.mode === 'demo') {
    try { await api('/api/demo/start', { method: 'POST', body: '{}' }); await loadStatus(); await loadApprovals(); }
    catch { showSignedOut(); }
  } else showSignedOut();
  setInterval(() => { if (state.tab === 'approvals') loadApprovals().catch(() => {}); }, 20000);
})();
