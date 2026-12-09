'use strict';
/* ZemcoZone Unified Panel — single-page admin UI (no framework). */

const $app = document.getElementById('app');
const $modal = document.getElementById('modal-root');
const $toast = document.getElementById('toast-root');

const state = {
  user: null,
  setupRequired: false,
  workspaces: [],
  workspaceId: Number(localStorage.getItem('zp_workspace')) || null,
  modules: [],
  vault: [],
  users: [],
  dash: null,
  view: 'dashboard',
};

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function toast(msg, isErr) {
  const el = document.createElement('div');
  el.className = 'toast' + (isErr ? ' err' : '');
  el.textContent = msg;
  $toast.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status})`);
  return data;
}

/* ---------------- modal ---------------- */
function openModal(html) { $modal.innerHTML = `<div class="modal-back"><div class="modal">${html}</div></div>`; }
function closeModal() { $modal.innerHTML = ''; }
$modal.addEventListener('click', (e) => { if (e.target.classList.contains('modal-back')) closeModal(); });

/* ---------------- auth screens ---------------- */
function renderAuth(mode) {
  const isSetup = mode === 'setup';
  $app.innerHTML = `
  <div class="auth-wrap"><div class="auth-card">
    <div class="brand-mark">Z</div>
    <h1>${isSetup ? 'Create the Owner account' : 'ZemcoZone Panel'}</h1>
    <p>${isSetup
      ? 'First run: create the Owner account for this panel. You can add your team afterwards in Settings.'
      : 'Unified Commerce Panel — sign in to continue.'}</p>
    <div class="auth-err" id="authErr"></div>
    ${isSetup ? '<div class="field"><label>Your name</label><input id="aName" autocomplete="name"></div>' : ''}
    <div class="field"><label>Email</label><input id="aEmail" type="email" autocomplete="username"></div>
    <div class="field"><label>Password</label><input id="aPass" type="password" autocomplete="${isSetup ? 'new-password' : 'current-password'}"></div>
    <button class="btn" style="width:100%;justify-content:center" id="aGo">${isSetup ? 'Create account & sign in' : 'Sign in'}</button>
  </div></div>`;
  document.getElementById('aGo').addEventListener('click', async () => {
    const err = document.getElementById('authErr');
    err.style.display = 'none';
    try {
      const body = {
        email: document.getElementById('aEmail').value.trim(),
        password: document.getElementById('aPass').value,
      };
      if (isSetup) body.name = document.getElementById('aName').value.trim();
      const r = await api(isSetup ? '/auth/setup' : '/auth/login', { method: 'POST', body });
      state.user = r.user;
      state.setupRequired = false;
      await loadAll();
      render();
    } catch (e) {
      err.textContent = e.message;
      err.style.display = 'block';
    }
  });
}

/* ---------------- shell ---------------- */
const NAV = [
  ['dashboard', 'Dashboard', '▦'],
  ['connections', 'Connections', '⇄'],
  ['vault', 'Token Vault', '⬢'],
  ['workspaces', 'Workspaces', '▤'],
  ['settings', 'Settings & Team', '⚙︎'],
];

function currentWorkspace() {
  return state.workspaces.find((w) => Number(w.id) === Number(state.workspaceId)) || null;
}

function shell(content) {
  const wsOptions = state.workspaces.length
    ? state.workspaces.map((w) => `<option value="${w.id}" ${Number(w.id) === Number(state.workspaceId) ? 'selected' : ''}>${esc(w.name)}</option>`).join('')
    : '<option value="">No workspaces yet</option>';
  $app.innerHTML = `
  <div class="layout">
    <aside class="sidebar">
      <div class="brand"><div class="brand-mark">Z</div>
        <div><div class="brand-name">ZemcoZone</div><div class="brand-sub">Unified Commerce Panel</div></div>
      </div>
      <nav class="nav">
        ${NAV.map(([key, label, ico]) => `<a href="#" data-nav="${key}" class="${state.view === key ? 'active' : ''}"><span class="nav-ico">${ico}</span>${label}</a>`).join('')}
      </nav>
      <div class="side-foot">
        <div class="who">${esc(state.user.name)}</div>
        <div class="role">${esc(state.user.role)} · ${esc(state.user.email)}</div>
        <div style="margin-top:9px"><button class="btn small secondary" id="logoutBtn">Sign out</button></div>
      </div>
    </aside>
    <main class="main">${content}</main>
  </div>`;
  document.querySelectorAll('[data-nav]').forEach((a) =>
    a.addEventListener('click', (e) => { e.preventDefault(); state.view = a.dataset.nav; render(); })
  );
  document.getElementById('logoutBtn').addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST' });
    state.user = null;
    render();
  });
  const sel = document.getElementById('wsSelect');
  if (sel) sel.addEventListener('change', async () => {
    state.workspaceId = Number(sel.value) || null;
    localStorage.setItem('zp_workspace', state.workspaceId || '');
    await loadWorkspaceData();
    render();
  });
}

function topbar(title, extra = '') {
  return `<div class="topbar"><h1>${esc(title)}</h1><div class="spacer"></div>
    <div class="ws-switch"><label style="margin:0">Workspace</label>
    <select id="wsSelect">${state.workspaces.length
      ? state.workspaces.map((w) => `<option value="${w.id}" ${Number(w.id) === Number(state.workspaceId) ? 'selected' : ''}>${esc(w.name)}</option>`).join('')
      : '<option value="">No workspaces yet</option>'}</select></div>${extra}</div>`;
}

function availabilityPill(m) {
  if (m.connected) return '<span class="pill ok">Connected</span>';
  switch (m.availability) {
    case 'available': return '<span class="pill info">Available — connect now</span>';
    case 'approval': return '<span class="pill warn">Needs platform approval</span>';
    case 'draft_only': return '<span class="pill warn">Draft / inbox mode only</span>';
    case 'locked': return '<span class="pill lock">Partner Network only — locked</span>';
    default: return '';
  }
}

function canWrite() { return state.user && (state.user.role === 'Owner' || state.user.role === 'Admin'); }

/* ---------------- views ---------------- */

function viewDashboard() {
  const d = state.dash || { workspaceCount: 0, connectionCount: 0, testedOkCount: 0, moduleCount: 11 };
  const ws = currentWorkspace();
  const moduleCards = state.modules.map((m) => `
    <div class="card">
      <div class="rowflex" style="justify-content:space-between">
        <h3>${esc(m.name)}</h3>${availabilityPill(m)}
      </div>
      <div class="api">${esc(m.api)}</div>
      <div class="small mut">${m.connected
        ? `${m.connections.length} account(s) saved in the vault${m.connections.some((c) => c.lastTestOk) ? ' · at least one tested OK' : ''}.`
        : 'No account connected for this workspace yet.'}</div>
    </div>`).join('');
  return shell(`
    ${topbar('Dashboard')}
    ${ws ? '' : `<div class="empty mb"><b>No workspace selected.</b><br>Create a workspace for a client or brand first — every connection belongs to a workspace.<br><br><button class="btn" data-goto="workspaces">Go to Workspaces</button></div>`}
    <div class="stat-row">
      <div class="stat"><div class="num">${d.workspaceCount}</div><div class="lbl">Workspaces</div></div>
      <div class="stat"><div class="num">${d.connectionCount}</div><div class="lbl">Saved connections${ws ? ` in “${esc(ws.name)}”` : ''}</div></div>
      <div class="stat"><div class="num">${d.testedOkCount}</div><div class="lbl">Connections tested OK</div></div>
      <div class="stat"><div class="num">${d.moduleCount}</div><div class="lbl">Platform modules</div></div>
    </div>
    <h2 style="margin:6px 0 12px;font-size:1.08rem">Module status</h2>
    <div class="cards">${moduleCards}</div>
  `) || bindGoto();
}

function bindGoto() {
  document.querySelectorAll('[data-goto]').forEach((b) =>
    b.addEventListener('click', () => { state.view = b.dataset.goto; render(); }));
}

function connectionRow(c) {
  const testPill = c.lastTestOk === null
    ? '<span class="pill mut">Not tested</span>'
    : c.lastTestOk
      ? '<span class="pill ok">Test passed</span>'
      : '<span class="pill bad">Test failed</span>';
  return `<div class="conn-item">
    <div class="rowflex" style="justify-content:space-between">
      <div><b>${esc(c.label)}</b> ${testPill}<br>
      <span class="small mut">${esc(c.hint || '')}${c.lastTestedAt ? ` · tested ${esc(c.lastTestedAt)} UTC` : ''}</span>
      ${c.lastTestMessage ? `<br><span class="small">${esc(c.lastTestMessage)}</span>` : ''}</div>
      <div class="rowflex">
        ${c.hasConnector ? `<button class="btn small secondary" data-test="${c.id}">Test</button>
        <button class="btn small secondary" data-data="${c.id}">View data</button>` : ''}
        ${canWrite() ? `<button class="btn small danger" data-delvault="${c.id}">Delete</button>` : ''}
      </div>
    </div>
    <div id="data-${c.id}"></div>
  </div>`;
}

function viewConnections() {
  const ws = currentWorkspace();
  const cards = state.modules.map((m) => `
    <div class="card">
      <div class="rowflex" style="justify-content:space-between"><h3>${esc(m.name)}</h3>${availabilityPill(m)}</div>
      <div class="api">${esc(m.api)} · ${esc(m.group)}</div>
      ${m.availability === 'locked'
        ? `<div class="req"><b>Locked.</b> ${esc(m.requirement)}</div>`
        : m.availability === 'draft_only'
          ? `<div class="req"><b>Platform policy:</b> ${esc(m.requirement)}</div>`
          : m.availability === 'approval'
            ? `<div class="req"><b>Before connecting:</b> ${esc(m.requirement)}</div>`
            : `<div class="small mut">${esc(m.requirement)}</div>`}
      ${m.connections.map(connectionRow).join('')}
      <div class="mt">
        ${m.availability === 'locked'
          ? '<button class="btn small secondary" disabled>Unavailable — Partner Network only</button>'
          : ws
            ? (canWrite()
              ? `<button class="btn small" data-connect="${m.key}">+ Connect account</button>`
              : '<span class="small mut">Ask an Owner or Admin to connect accounts.</span>')
            : '<span class="small mut">Select a workspace first.</span>'}
      </div>
    </div>`).join('');
  return shell(`
    ${topbar('Connections')}
    ${ws ? `<p class="mut" style="margin-top:-8px">Accounts for workspace <b>${esc(ws.name)}</b>${ws.client_name ? ` · ${esc(ws.client_name)}` : ''}. Credentials are stored encrypted in the token vault and are never shown again after saving.</p>`
      : `<div class="empty mb"><b>No workspace yet.</b><br>Connections belong to a workspace — create one first.<br><br><button class="btn" data-goto="workspaces">Go to Workspaces</button></div>`}
    <div class="cards">${cards}</div>
  `) || bindConnections();
}

function bindConnections() {
  bindGoto();
  document.querySelectorAll('[data-connect]').forEach((b) =>
    b.addEventListener('click', () => openConnectForm(b.dataset.connect)));
  document.querySelectorAll('[data-test]').forEach((b) =>
    b.addEventListener('click', async () => {
      b.disabled = true; b.textContent = 'Testing…';
      try {
        const r = await api(`/connections/${b.dataset.test}/test`, { method: 'POST' });
        toast(r.result.message, !r.result.ok);
      } catch (e) { toast(e.message, true); }
      await loadWorkspaceData(); render();
    }));
  document.querySelectorAll('[data-data]').forEach((b) =>
    b.addEventListener('click', () => loadConnectionData(Number(b.dataset.data))));
  document.querySelectorAll('[data-delvault]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('Delete this saved connection? The stored credentials will be removed.')) return;
      try { await api(`/vault/${b.dataset.delvault}`, { method: 'DELETE' }); toast('Connection deleted'); }
      catch (e) { toast(e.message, true); }
      await loadWorkspaceData(); render();
    }));
}

async function loadConnectionData(entryId) {
  const host = document.getElementById('data-' + entryId);
  if (!host) return;
  host.innerHTML = '<p class="small mut">Loading live data…</p>';
  try {
    const r = await api(`/connections/${entryId}/data`);
    const d = r.data;
    if (d.shop) {
      host.innerHTML = `<div class="mt small">
        <b>${esc(d.shop.name)}</b> · ${esc(d.shop.myshopifyDomain)} · ${esc(d.shop.currencyCode || '')}
        ${d.shop.plan ? ` · Plan: ${esc(d.shop.plan.displayName)}` : ''}
        <br>Products in catalog: <b>${d.productCount === null ? 'n/a' : d.productCount}</b></div>`;
    } else if (d.posts || d.pages) {
      const list = (title, items) => `<div class="mt"><b class="small">${title}</b>${
        items.length
          ? `<ul class="small" style="margin:6px 0 0;padding-left:18px">${items.map((p) => `<li><a href="${esc(p.link)}" target="_blank" rel="noopener">${esc(p.title || '(no title)')}</a> <span class="mut">· ${esc(p.status)} · ${esc((p.modified || '').slice(0, 10))}</span></li>`).join('')}</ul>`
          : '<div class="small mut">None found.</div>'}</div>`;
      host.innerHTML = list('Recent posts', d.posts || []) + list('Recent pages', d.pages || []);
    } else if (d.orders) {
      host.innerHTML = `<div class="mt"><b class="small">Orders — last 7 days${d.marketplaceId ? ` · ${esc(d.marketplaceId)}` : ''}</b>${
        d.orders.length
          ? `<ul class="small" style="margin:6px 0 0;padding-left:18px">${d.orders.map((o) => `<li><b>${esc(o.id)}</b> <span class="mut">· ${esc(o.status)} · ${esc(o.total || 'no total')} · ${o.items} item(s) · ${esc((o.purchaseDate || '').slice(0, 10))}</span></li>`).join('')}</ul>`
          : '<div class="small mut">No orders in the last 7 days.</div>'}</div>`;
    } else if (d.campaigns) {
      host.innerHTML = `<div class="mt"><b class="small">Sponsored Products campaigns${d.profileId ? ` · Profile ${esc(String(d.profileId))}` : ''}</b>${
        d.campaigns.length
          ? `<ul class="small" style="margin:6px 0 0;padding-left:18px">${d.campaigns.map((c) => `<li><b>${esc(c.name || '(unnamed)')}</b> <span class="mut">· ${esc(c.state)}${c.budget !== null && c.budget !== undefined ? ` · budget ${esc(String(c.budget))}${c.budgetType ? ` (${esc(c.budgetType)})` : ''}` : ''}</span></li>`).join('')}</ul>`
          : `<div class="small mut">${esc(d.note || 'No campaigns found.')}</div>`}</div>`;
    } else {
      host.innerHTML = `<pre class="json">${esc(JSON.stringify(d, null, 2))}</pre>`;
    }
  } catch (e) {
    host.innerHTML = `<p class="small" style="color:var(--bad)">${esc(e.message)}</p>`;
  }
}

/* Connect forms — fields per platform; connector platforms get guided
   fields, the rest store a credentials JSON in the vault for later phases. */
const CONNECT_FIELDS = {
  wordpress: [
    ['baseUrl', 'Site URL (https://…)', 'text'],
    ['username', 'WordPress username', 'text'],
    ['appPassword', 'Application Password', 'password'],
  ],
  shopify: [
    ['storeDomain', 'Store domain (your-store.myshopify.com)', 'text'],
    ['accessToken', 'Admin API access token (shpat_…)', 'password'],
  ],
  amazon_seller: [
    ['clientId', 'LWA Client ID', 'text'],
    ['clientSecret', 'LWA Client Secret', 'password'],
    ['refreshToken', 'Refresh Token', 'password'],
    ['awsAccessKeyId', 'AWS Access Key ID', 'text'],
    ['awsSecretAccessKey', 'AWS Secret Access Key', 'password'],
    ['sellerId', 'Seller ID', 'text'],
    ['marketplaceId', 'Marketplace ID (US: ATVPDKIKX0DER)', 'text'],
  ],
  amazon_ppc: [
    ['clientId', 'LWA Client ID', 'text'],
    ['clientSecret', 'LWA Client Secret', 'password'],
    ['refreshToken', 'Refresh Token', 'password'],
    ['profileId', 'Profile ID (optional — blank = first profile)', 'text', 'optional'],
  ],
};

function openConnectForm(platformKey) {
  const m = state.modules.find((x) => x.key === platformKey);
  const ws = currentWorkspace();
  if (!m || !ws) return;
  const fields = CONNECT_FIELDS[platformKey];
  const guided = Boolean(fields);
  openModal(`
    <h2>Connect ${esc(m.name)}</h2>
    <div class="sub">Workspace: <b>${esc(ws.name)}</b>. Credentials are encrypted in the vault and never displayed again.</div>
    <div class="field"><label>Label (e.g. client store name)</label><input id="cLabel"></div>
    ${guided
      ? fields.map(([k, l, t]) => `<div class="field"><label>${esc(l)}</label><input id="cf-${k}" type="${t}" autocomplete="off"></div>`).join('')
      : `<div class="field"><label>Credentials (JSON)</label><textarea id="cf-json" rows="5" placeholder='{"accessToken": "…"}'></textarea></div>
         <p class="small mut">This platform's connector arrives in a later phase; the credentials are stored encrypted in the vault now so nothing has to be re-entered.</p>`}
    <div class="modal-actions">
      <button class="btn secondary" id="cCancel">Cancel</button>
      <button class="btn" id="cSave">Save${guided ? ' & test' : ''}</button>
    </div>`);
  document.getElementById('cCancel').addEventListener('click', closeModal);
  document.getElementById('cSave').addEventListener('click', async () => {
    const label = document.getElementById('cLabel').value.trim();
    if (!label) { toast('Give this connection a label', true); return; }
    let credentials;
    if (guided) {
      credentials = {};
      let missingRequired = false;
      for (const [k, , , opt] of fields) {
        const v = document.getElementById('cf-' + k).value.trim();
        if (!v && opt === 'optional') continue; // optional fields are omitted when blank
        if (!v) missingRequired = true;
        credentials[k] = v;
      }
      if (missingRequired) { toast('Fill in every required field', true); return; }
    } else {
      try { credentials = JSON.parse(document.getElementById('cf-json').value); }
      catch { toast('Credentials must be valid JSON', true); return; }
    }
    try {
      const r = await api('/vault', { method: 'POST', body: { workspaceId: ws.id, platform: platformKey, label, credentials } });
      closeModal();
      toast('Connection saved to the vault');
      if (guided) {
        const t = await api(`/connections/${r.entry.id}/test`, { method: 'POST' });
        toast(t.result.message, !t.result.ok);
      }
    } catch (e) { toast(e.message, true); }
    await loadWorkspaceData(); render();
  });
}

function viewVault() {
  const ws = currentWorkspace();
  const rows = state.vault.map((e) => {
    const m = state.modules.find((x) => x.key === e.platform);
    return `<tr>
      <td><b>${esc(e.label)}</b><br><span class="small mut">${esc(e.hint || '')}</span></td>
      <td>${esc(m ? m.name : e.platform)}</td>
      <td>${e.lastTestOk === null ? '<span class="pill mut">Not tested</span>' : e.lastTestOk ? '<span class="pill ok">Test passed</span>' : '<span class="pill bad">Test failed</span>'}
      ${e.lastTestMessage ? `<br><span class="small mut">${esc(e.lastTestMessage)}</span>` : ''}</td>
      <td class="small mut">${esc((e.createdAt || '').slice(0, 10))}</td>
      <td>${canWrite() ? `<button class="btn small danger" data-delvault="${e.id}">Delete</button>` : ''}</td>
    </tr>`;
  }).join('');
  return shell(`
    ${topbar('Token Vault')}
    <p class="mut" style="margin-top:-8px">Every account credential lives here, encrypted with AES-256-GCM. Secrets are <b>never</b> shown again after saving — only the label and a non-secret hint (site URL / store domain) are visible.</p>
    ${ws ? '' : '<div class="empty mb"><b>No workspace selected.</b></div>'}
    ${state.vault.length
      ? `<table><thead><tr><th>Connection</th><th>Platform</th><th>Last test</th><th>Saved</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
      : `<div class="empty"><b>No credentials saved${ws ? ` for “${esc(ws.name)}”` : ''} yet.</b><br>Connect an account from the Connections page and it will appear here.</div>`}
  `) || bindConnections();
}

function viewWorkspaces() {
  const cards = state.workspaces.map((w) => `
    <div class="card">
      <div class="rowflex" style="justify-content:space-between"><h3>${esc(w.name)}</h3>
      ${Number(w.id) === Number(state.workspaceId) ? '<span class="pill info">Selected</span>' : ''}</div>
      ${w.client_name ? `<div class="small">Client: ${esc(w.client_name)}</div>` : ''}
      ${w.notes ? `<div class="small mut">${esc(w.notes)}</div>` : ''}
      <div class="small mut">Created ${esc((w.created_at || '').slice(0, 10))}</div>
      <div class="rowflex mt">
        <button class="btn small secondary" data-selws="${w.id}">Select</button>
        ${canWrite() ? `<button class="btn small secondary" data-editws="${w.id}">Edit</button>
        <button class="btn small danger" data-delws="${w.id}">Delete</button>` : ''}
      </div>
    </div>`).join('');
  return shell(`
    ${topbar('Workspaces', canWrite() ? '<button class="btn" id="newWs">+ New workspace</button>' : '')}
    <p class="mut" style="margin-top:-8px">A workspace is one client or brand. All of its platform accounts, tokens and (in later phases) reports live inside it.</p>
    ${state.workspaces.length ? `<div class="cards">${cards}</div>`
      : `<div class="empty"><b>No workspaces yet.</b><br>Create the first one — for example “ZemcoZone” for your own accounts, or a client's brand name.</div>`}
  `) || bindWorkspaces();
}

function workspaceForm(w) {
  openModal(`
    <h2>${w ? 'Edit workspace' : 'New workspace'}</h2>
    <div class="sub">One workspace per client / brand.</div>
    <div class="field"><label>Workspace name</label><input id="wName" value="${esc(w ? w.name : '')}"></div>
    <div class="field"><label>Client name (optional)</label><input id="wClient" value="${esc(w ? w.client_name : '')}"></div>
    <div class="field"><label>Notes</label><textarea id="wNotes" rows="3">${esc(w ? w.notes : '')}</textarea></div>
    <div class="modal-actions"><button class="btn secondary" id="wCancel">Cancel</button>
    <button class="btn" id="wSave">Save</button></div>`);
  document.getElementById('wCancel').addEventListener('click', closeModal);
  document.getElementById('wSave').addEventListener('click', async () => {
    const body = {
      name: document.getElementById('wName').value.trim(),
      clientName: document.getElementById('wClient').value.trim(),
      notes: document.getElementById('wNotes').value.trim(),
    };
    if (!body.name) { toast('Workspace name is required', true); return; }
    try {
      if (w) await api(`/workspaces/${w.id}`, { method: 'PATCH', body });
      else {
        const r = await api('/workspaces', { method: 'POST', body });
        state.workspaceId = Number(r.workspace.id);
        localStorage.setItem('zp_workspace', state.workspaceId);
      }
      closeModal(); toast('Workspace saved');
      await loadAll(); render();
    } catch (e) { toast(e.message, true); }
  });
}

function bindWorkspaces() {
  const nw = document.getElementById('newWs');
  if (nw) nw.addEventListener('click', () => workspaceForm(null));
  document.querySelectorAll('[data-selws]').forEach((b) =>
    b.addEventListener('click', async () => {
      state.workspaceId = Number(b.dataset.selws);
      localStorage.setItem('zp_workspace', state.workspaceId);
      await loadWorkspaceData(); state.view = 'dashboard'; render();
    }));
  document.querySelectorAll('[data-editws]').forEach((b) =>
    b.addEventListener('click', () => workspaceForm(state.workspaces.find((w) => Number(w.id) === Number(b.dataset.editws)))));
  document.querySelectorAll('[data-delws]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('Delete this workspace and all of its saved connections?')) return;
      try {
        await api(`/workspaces/${b.dataset.delws}`, { method: 'DELETE' });
        if (Number(state.workspaceId) === Number(b.dataset.delws)) state.workspaceId = null;
        toast('Workspace deleted');
      } catch (e) { toast(e.message, true); }
      await loadAll(); render();
    }));
}

function viewSettings() {
  const isManager = state.user.role === 'Owner' || state.user.role === 'Admin';
  const rows = state.users.map((u) => `<tr>
      <td><b>${esc(u.name)}</b><br><span class="small mut">${esc(u.email)}</span></td>
      <td><span class="pill ${u.role === 'Owner' ? 'info' : u.role === 'Admin' ? 'ok' : 'mut'}">${esc(u.role)}</span></td>
      <td class="small mut">${esc((u.created_at || '').slice(0, 10))}</td>
      <td>${isManager ? `<button class="btn small secondary" data-edituser="${u.id}">Edit</button>
        ${state.user.role === 'Owner' && Number(u.id) !== Number(state.user.id) ? ` <button class="btn small danger" data-deluser="${u.id}">Delete</button>` : ''}` : ''}</td>
    </tr>`).join('');
  return shell(`
    ${topbar('Settings & Team')}
    <div class="card mb">
      <h3>Signed in as ${esc(state.user.name)}</h3>
      <div class="small mut">${esc(state.user.email)} · Role: ${esc(state.user.role)}</div>
      <div class="small mt">Roles — <b>Owner</b>: everything, including deleting users. <b>Admin</b>: workspaces, vault and Staff users. <b>Staff</b>: view and test connections only.</div>
    </div>
    <div class="rowflex" style="justify-content:space-between"><h2 style="font-size:1.08rem;margin:0">Team</h2>
    ${isManager ? '<button class="btn" id="newUser">+ Add team member</button>' : ''}</div>
    <div class="mt">${state.users.length
      ? `<table><thead><tr><th>User</th><th>Role</th><th>Since</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
      : '<div class="empty"><b>Team list is visible to Owner and Admin accounts.</b></div>'}</div>
    <div class="card mt">
      <h3>Platform approvals — Phase 0 checklist</h3>
      <div class="small">While the panel runs on the modules that need no approval (WordPress, Shopify, Facebook Page), submit these in parallel so later phases unlock: Meta business verification (for Meta Ads advanced access), Amazon SP-API developer registration, Amazon Ads API application, TikTok Marketing API app, TikTok Shop Partner Center (US), Walmart Solution Provider application. Walmart PPC has no application — it requires Walmart Connect Partner Network membership.</div>
    </div>
  `) || bindSettings();
}

function userForm(u) {
  openModal(`
    <h2>${u ? 'Edit team member' : 'Add team member'}</h2>
    <div class="sub">${u ? 'Leave the password blank to keep the current one.' : 'They sign in with this email and password.'}</div>
    <div class="field"><label>Name</label><input id="uName" value="${esc(u ? u.name : '')}"></div>
    ${u ? '' : '<div class="field"><label>Email</label><input id="uEmail" type="email"></div>'}
    <div class="field"><label>${u ? 'New password (optional)' : 'Password'}</label><input id="uPass" type="password"></div>
    <div class="field"><label>Role</label><select id="uRole">
      ${['Owner', 'Admin', 'Staff'].map((r) => `<option ${u && u.role === r ? 'selected' : ''}>${r}</option>`).join('')}
    </select></div>
    <div class="modal-actions"><button class="btn secondary" id="uCancel">Cancel</button>
    <button class="btn" id="uSave">Save</button></div>`);
  document.getElementById('uCancel').addEventListener('click', closeModal);
  document.getElementById('uSave').addEventListener('click', async () => {
    try {
      if (u) {
        const body = { name: document.getElementById('uName').value.trim(), role: document.getElementById('uRole').value };
        const pw = document.getElementById('uPass').value;
        if (pw) body.password = pw;
        await api(`/users/${u.id}`, { method: 'PATCH', body });
      } else {
        await api('/users', {
          method: 'POST',
          body: {
            name: document.getElementById('uName').value.trim(),
            email: document.getElementById('uEmail').value.trim(),
            password: document.getElementById('uPass').value,
            role: document.getElementById('uRole').value,
          },
        });
      }
      closeModal(); toast('Team member saved');
      await loadUsers(); render();
    } catch (e) { toast(e.message, true); }
  });
}

function bindSettings() {
  const nu = document.getElementById('newUser');
  if (nu) nu.addEventListener('click', () => userForm(null));
  document.querySelectorAll('[data-edituser]').forEach((b) =>
    b.addEventListener('click', () => userForm(state.users.find((u) => Number(u.id) === Number(b.dataset.edituser)))));
  document.querySelectorAll('[data-deluser]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('Delete this user? They will be signed out everywhere.')) return;
      try { await api(`/users/${b.dataset.deluser}`, { method: 'DELETE' }); toast('User deleted'); }
      catch (e) { toast(e.message, true); }
      await loadUsers(); render();
    }));
}

/* ---------------- data loading + render ---------------- */

async function loadUsers() {
  if (state.user && (state.user.role === 'Owner' || state.user.role === 'Admin')) {
    try { state.users = (await api('/users')).users; } catch { state.users = []; }
  } else state.users = [];
}

async function loadWorkspaceData() {
  const wsId = state.workspaceId;
  const [mods, vaultRes, dash] = await Promise.all([
    api('/modules' + (wsId ? `?workspace_id=${wsId}` : '')),
    api('/vault' + (wsId ? `?workspace_id=${wsId}` : '')),
    api('/dashboard' + (wsId ? `?workspace_id=${wsId}` : '')),
  ]);
  state.modules = mods.modules;
  state.vault = vaultRes.entries;
  state.dash = dash;
}

async function loadAll() {
  state.workspaces = (await api('/workspaces')).workspaces;
  if (!state.workspaceId && state.workspaces.length) {
    state.workspaceId = Number(state.workspaces[0].id);
  }
  if (state.workspaceId && !state.workspaces.some((w) => Number(w.id) === Number(state.workspaceId))) {
    state.workspaceId = state.workspaces.length ? Number(state.workspaces[0].id) : null;
  }
  await loadWorkspaceData();
  await loadUsers();
}

function render() {
  if (state.setupRequired) return renderAuth('setup');
  if (!state.user) return renderAuth('login');
  switch (state.view) {
    case 'connections': return viewConnections();
    case 'vault': return viewVault();
    case 'workspaces': return viewWorkspaces();
    case 'settings': return viewSettings();
    default: return viewDashboard();
  }
}

(async function boot() {
  try {
    const s = await api('/auth/state');
    state.setupRequired = s.setupRequired;
    state.user = s.user;
    if (state.user) await loadAll();
  } catch (e) {
    $app.innerHTML = `<div class="boot">Could not reach the panel server: ${esc(e.message)}</div>`;
    return;
  }
  render();
})();
