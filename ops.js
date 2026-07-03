/* ============================================================
   TRANSCOLINK — internal ops desk (LIVE DATA + AUTH)
   Requires a Supabase Auth login. Reads/writes real rates,
   transactions, and feed items enforced by Row Level Security.
   ============================================================ */

const CURRENCIES = { XAF: 'FCFA', GHS: 'GH₵', NGN: '₦' };
const ISSUE_TYPES = ['Delayed settlement', 'Recipient details mismatch', 'Rate dispute', 'Duplicate charge query'];

let RATES = {};       // keyed by "BASE-QUOTE"
let TRANSACTIONS = [];

function pairKey(b, q) { return `${b}-${q}`; }
function getRate(b, q) {
  if (b === q) return 1;
  const d = RATES[pairKey(b, q)]; if (d) return d.rate;
  const i = RATES[pairKey(q, b)]; if (i) return 1 / i.rate;
  return null;
}
function fmt(v, c) { return `${CURRENCIES[c] || c} ${Number(v).toLocaleString('en-US', { maximumFractionDigits: c === 'XAF' ? 0 : 2 })}`; }
function timeAgo(ts) {
  const mins = (Date.now() - ts) / 60000;
  if (mins < 60) return `${Math.round(mins)}m`;
  const hrs = mins / 60; if (hrs < 24) return `${Math.round(hrs)}h`;
  const days = hrs / 24; if (days < 30) return `${Math.round(days)}d`;
  return `${Math.round(days / 30)}mo`;
}

/* ============================================================
   AUTH
   ============================================================ */
async function checkSession() {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (session) {
    showOpsApp(session.user);
  } else {
    showLoginGate();
  }
}

function showLoginGate() {
  document.getElementById('loginGate').style.display = 'flex';
  document.getElementById('opsApp').classList.add('ops-hidden');
}

async function showOpsApp(user) {
  document.getElementById('loginGate').style.display = 'none';
  document.getElementById('opsApp').classList.remove('ops-hidden');
  document.getElementById('opsUserEmail').textContent = user.email;
  await loadAllData();
  renderEverything();
}

async function handleLogin(e) {
  e.preventDefault();
  const email = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value;
  const errorEl = document.getElementById('loginError');
  errorEl.textContent = '';

  const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
  if (error) {
    errorEl.textContent = error.message === 'Invalid login credentials'
      ? 'Incorrect email or password.'
      : error.message;
    return;
  }
  showOpsApp(data.user);
}

async function handleSignOut() {
  await supabaseClient.auth.signOut();
  showLoginGate();
}

/* ============================================================
   FETCH REAL DATA
   ============================================================ */
async function loadAllData() {
  const [ratesRes, txRes] = await Promise.all([
    supabaseClient.from('rates').select('*'),
    supabaseClient.from('transactions').select('*').order('created_at', { ascending: false }).limit(300),
  ]);

  if (ratesRes.error) { showOpsToast('Could not load rates: ' + ratesRes.error.message); }
  else {
    RATES = {};
    ratesRes.data.forEach(r => {
      RATES[r.id] = { rate: Number(r.rate), prevRate: Number(r.prev_rate), manual: r.manual, base: r.base, quote: r.quote };
    });
  }

  if (txRes.error) { showOpsToast('Could not load transactions: ' + txRes.error.message); }
  else {
    TRANSACTIONS = txRes.data.map(t => ({
      id: t.id, base: t.base, quote: t.quote,
      sendAmt: Number(t.send_amount), receiveAmt: Number(t.receive_amount),
      customer: t.customer_name, status: t.status, issue: t.issue,
      ts: new Date(t.created_at).getTime(),
    }));
  }
}

function renderEverything() {
  renderKpis();
  renderQueue();
  renderRateControl();
  renderVolumeChart();
  renderCorridorBars();
  renderIssueBreakdown();
}

/* ============================================================
   KPI ROW
   ============================================================ */
function renderKpis() {
  const now = Date.now();
  const last24h = TRANSACTIONS.filter(t => now - t.ts < 86400000);
  const flagged = TRANSACTIONS.filter(t => t.status === 'flagged');
  const pending = TRANSACTIONS.filter(t => t.status === 'pending');
  const completed = TRANSACTIONS.filter(t => t.status === 'completed');
  const successRate = TRANSACTIONS.length ? (completed.length / TRANSACTIONS.length * 100).toFixed(1) : '—';

  const kpis = [
    { label: 'Transactions (24h)', value: last24h.length, sub: `${TRANSACTIONS.length} total on record`, cls: '' },
    { label: 'Flagged / open issues', value: flagged.length, sub: 'needs support review', cls: 'bad' },
    { label: 'Pending settlement', value: pending.length, sub: 'in progress', cls: 'warn' },
    { label: 'Success rate', value: successRate + (successRate !== '—' ? '%' : ''), sub: 'completed without issue', cls: 'good' },
    { label: 'Rate pairs published', value: Object.keys(RATES).length, sub: 'live on public site', cls: '' },
  ];
  document.getElementById('opsKpiRow').innerHTML = kpis.map(k => `
    <div class="ops-kpi">
      <div class="ops-kpi-label">${k.label}</div>
      <div class="ops-kpi-value ${k.cls} mono">${k.value}</div>
      <div class="ops-kpi-sub">${k.sub}</div>
    </div>`).join('');
}

/* ============================================================
   SUPPORT QUEUE
   ============================================================ */
let currentQueueFilter = 'all';
function renderQueue() {
  let rows = TRANSACTIONS.filter(t => t.status === 'flagged' || t.status === 'pending');
  if (currentQueueFilter === 'flagged') rows = rows.filter(t => t.status === 'flagged');
  if (currentQueueFilter === 'delayed') rows = rows.filter(t => t.issue === 'Delayed settlement');
  if (currentQueueFilter === 'open') rows = rows.filter(t => t.status === 'flagged' || t.status === 'pending');

  document.getElementById('queueCount').textContent = `${rows.length} open`;
  const body = document.getElementById('queueBody');

  if (rows.length === 0) {
    body.innerHTML = `<tr><td colspan="7" style="color:#9A9DA3; text-align:center; padding:24px;">No open items. Add a transaction below to get started.</td></tr>`;
    return;
  }

  body.innerHTML = rows.slice(0, 25).map(t => `
    <tr>
      <td class="ref-cell mono">${t.id}</td>
      <td>${t.base}→${t.quote}</td>
      <td class="mono">${fmt(t.sendAmt, t.base)}</td>
      <td>${t.customer || '—'}</td>
      <td><span class="status-pill ${t.status}">${t.status}</span></td>
      <td class="issue-cell ${t.issue ? '' : 'none'}">${t.issue || '—'}</td>
      <td class="mono">${timeAgo(t.ts)}</td>
    </tr>`).join('');
}

/* ============================================================
   RATE CONTROL (writes to Supabase)
   ============================================================ */
function renderRateControl() {
  const wrap = document.getElementById('rateControlList');
  const keys = Object.keys(RATES);
  if (keys.length === 0) {
    wrap.innerHTML = `<p style="color:#9A9DA3; font-size:13px;">No rates found. Run setup.sql in Supabase first.</p>`;
    return;
  }
  wrap.innerHTML = keys.map(key => {
    const r = RATES[key];
    const [base, quote] = key.split('-');
    return `
      <div class="rc-row" data-key="${key}">
        <div class="rc-top">
          <span class="rc-pair">${base} → ${quote}</span>
          <div class="rc-mode-toggle">
            <button class="rc-mode-btn ${!r.manual ? 'active' : ''}" data-mode="auto">Auto</button>
            <button class="rc-mode-btn ${r.manual ? 'active' : ''}" data-mode="manual">Manual</button>
          </div>
        </div>
        <div class="rc-input-row">
          <input type="number" step="any" class="rc-input" value="${r.rate}" ${!r.manual ? 'disabled' : ''}>
          <button class="rc-save" ${!r.manual ? 'disabled' : ''}>Publish</button>
        </div>
        <div class="rc-current mono">Live on public site: ${r.rate}</div>
      </div>`;
  }).join('');

  wrap.querySelectorAll('.rc-row').forEach(row => {
    const key = row.dataset.key;
    row.querySelectorAll('.rc-mode-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const isManual = btn.dataset.mode === 'manual';
        const { error } = await supabaseClient.from('rates').update({ manual: isManual }).eq('id', key);
        if (error) { showOpsToast('Failed: ' + error.message); return; }
        RATES[key].manual = isManual;
        renderRateControl();
        showOpsToast(`${key.replace('-', ' → ')} set to ${isManual ? 'manual' : 'auto'}`);
      });
    });
    const input = row.querySelector('.rc-input');
    const saveBtn = row.querySelector('.rc-save');
    saveBtn?.addEventListener('click', async () => {
      const val = parseFloat(input.value);
      if (!val || val <= 0) { showOpsToast('Enter a valid rate'); return; }
      const { error } = await supabaseClient.from('rates').update({
        prev_rate: RATES[key].rate,
        rate: val,
        updated_at: new Date().toISOString(),
      }).eq('id', key);
      if (error) { showOpsToast('Failed: ' + error.message); return; }
      RATES[key].prevRate = RATES[key].rate;
      RATES[key].rate = val;
      renderRateControl();
      renderKpis();
      showOpsToast(`Published new rate for ${key.replace('-', ' → ')}`);
    });
  });
}

/* ============================================================
   VOLUME CHART
   ============================================================ */
let currentRange = 'daily';
function bucketTransactions(range) {
  const now = Date.now();
  let buckets, windowMs, labelFn;
  if (range === 'daily') { buckets = 24; windowMs = 3600000; }
  else if (range === 'monthly') { buckets = 30; windowMs = 86400000; }
  else { buckets = 12; windowMs = 30 * 86400000; }
  const values = new Array(buckets).fill(0);
  TRANSACTIONS.forEach(t => {
    const age = now - t.ts; const idx = buckets - 1 - Math.floor(age / windowMs);
    if (idx >= 0 && idx < buckets) { const rate = getRate(t.base, 'NGN') || 1; values[idx] += t.sendAmt * rate; }
  });
  return values;
}
function renderVolumeChart() {
  const values = bucketTransactions(currentRange);
  const svg = document.getElementById('opsVolumeChart');
  const w = 800, h = 220, pad = 16;
  const max = Math.max(...values, 1);
  const gap = (w - pad * 2) / values.length;
  const barW = gap * 0.6;
  const bars = values.map((v, i) => {
    const barH = (v / max) * (h - pad * 2 - 8);
    const x = pad + i * gap + (gap - barW) / 2, y = h - pad - barH;
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="2" fill="${i === values.length - 1 ? '#B8863E' : '#0B0C0E'}" opacity="${i === values.length - 1 ? '1' : '0.82'}"/>`;
  }).join('');
  svg.innerHTML = `<line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="#E4E2DC" stroke-width="1"/>${bars}`;
}

/* ============================================================
   CORRIDOR BARS
   ============================================================ */
function renderCorridorBars() {
  const counts = {};
  TRANSACTIONS.forEach(t => { const k = `${t.base}→${t.quote}`; counts[k] = (counts[k] || 0) + 1; });
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const max = sorted[0] ? sorted[0][1] : 1;
  const el = document.getElementById('opsCorridorBars');
  if (sorted.length === 0) { el.innerHTML = `<p style="color:#9A9DA3; font-size:13px;">No transactions logged yet.</p>`; return; }
  el.innerHTML = sorted.map(([label, count]) => `
    <div class="ocbar-row">
      <span class="ocbar-label mono">${label}</span>
      <div class="ocbar-track"><div class="ocbar-fill" style="width:${(count / max * 100).toFixed(0)}%"></div></div>
      <span class="ocbar-val mono">${count}</span>
    </div>`).join('');
}

/* ============================================================
   ISSUE BREAKDOWN
   ============================================================ */
function renderIssueBreakdown() {
  const now = Date.now();
  const recent = TRANSACTIONS.filter(t => t.issue && (now - t.ts) < 30 * 86400000);
  const counts = {};
  ISSUE_TYPES.forEach(i => counts[i] = 0);
  recent.forEach(t => { counts[t.issue] = (counts[t.issue] || 0) + 1; });
  document.getElementById('issueBreakdown').innerHTML = Object.entries(counts).map(([name, count]) => `
    <div class="issue-item">
      <div class="issue-count mono">${count}</div>
      <div class="issue-name">${name}</div>
    </div>`).join('');
}

/* ============================================================
   ADD TRANSACTION (manual entry, since there's no send flow)
   ============================================================ */
async function addTransaction(payload) {
  const id = 'TCL' + Math.floor(100000 + Math.random() * 899999);
  const rate = getRate(payload.base, payload.quote) || 1;
  const receiveAmt = +(payload.sendAmt * rate).toFixed(2);

  const { error } = await supabaseClient.from('transactions').insert({
    id, base: payload.base, quote: payload.quote,
    send_amount: payload.sendAmt, receive_amount: receiveAmt,
    customer_name: payload.customer, status: payload.status,
    issue: payload.issue || null,
  });
  if (error) { showOpsToast('Failed to save: ' + error.message); return false; }

  TRANSACTIONS.unshift({ id, ...payload, receiveAmt, ts: Date.now() });
  renderEverything();
  showOpsToast(`Logged transaction ${id}`);
  return true;
}

/* ============================================================
   TOAST
   ============================================================ */
let toastTimeout;
function showOpsToast(msg) {
  const t = document.getElementById('opsToast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => t.classList.remove('show'), 3200);
}

/* ============================================================
   INIT
   ============================================================ */
document.addEventListener('DOMContentLoaded', () => {
  checkSession();

  document.getElementById('loginForm').addEventListener('submit', handleLogin);
  document.getElementById('signOutBtn').addEventListener('click', handleSignOut);

  document.querySelectorAll('.qf').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.qf').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentQueueFilter = btn.dataset.filter;
      renderQueue();
    });
  });

  document.querySelectorAll('.ot').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.ot').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentRange = btn.dataset.range;
      renderVolumeChart();
    });
  });

  supabaseClient.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') showLoginGate();
  });

  document.getElementById('logTxForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const base = document.getElementById('ltfBase').value;
    const quote = document.getElementById('ltfQuote').value;
    const sendAmt = parseFloat(document.getElementById('ltfAmount').value);
    const customer = document.getElementById('ltfCustomer').value.trim() || null;
    const status = document.getElementById('ltfStatus').value;
    const issue = document.getElementById('ltfIssue').value || null;

    if (base === quote) { showOpsToast('From and To currencies must differ'); return; }
    if (!sendAmt || sendAmt <= 0) { showOpsToast('Enter a valid amount'); return; }

    const ok = await addTransaction({ base, quote, sendAmt, customer, status, issue });
    if (ok) e.target.reset();
  });
});
