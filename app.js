/* ============================================================
   TRANSCOLINK ENTERPRISE — public site app.js (LIVE DATA)
   Reads rates + feed from Supabase. Public visitors only READ —
   all writes happen from the ops desk (ops.js), enforced by
   Row Level Security in Supabase.
   ============================================================ */

const CURRENCIES = {
  XAF: { name: 'CFA Franc (BEAC)' },
  GHS: { name: 'Ghanaian Cedi' },
  NGN: { name: 'Nigerian Naira' },
};

// display order for the ledger
const PAIR_ORDER = ['XAF-NGN', 'GHS-NGN', 'XAF-GHS', 'NGN-XAF', 'NGN-GHS', 'GHS-XAF'];

let RATES = {}; // populated from Supabase, keyed by "BASE-QUOTE"
let feedItems = [];

function pairKey(b, q) { return `${b}-${q}`; }

function getRate(base, quote) {
  if (base === quote) return 1;
  const direct = RATES[pairKey(base, quote)];
  if (direct) return direct.rate;
  const inverse = RATES[pairKey(quote, base)];
  if (inverse) return 1 / inverse.rate;
  return null;
}
function fmtRate(v) {
  return v.toLocaleString('en-US', { maximumFractionDigits: v < 1 ? 6 : 4 });
}

/* ============================================================
   FETCH FROM SUPABASE
   ============================================================ */
async function fetchRates() {
  const { data, error } = await supabaseClient.from('rates').select('*');
  if (error) {
    console.error('Failed to load rates:', error.message);
    showToast('Could not load live rates — check connection.');
    return;
  }
  RATES = {};
  data.forEach(row => {
    RATES[row.id] = {
      rate: Number(row.rate),
      prevRate: Number(row.prev_rate),
      manual: row.manual,
      base: row.base,
      quote: row.quote,
    };
  });
}

async function fetchFeed() {
  const { data, error } = await supabaseClient
    .from('feed_items')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(15);
  if (error) {
    console.error('Failed to load feed:', error.message);
    return;
  }
  feedItems = data.map(row => ({
    time: new Date(row.created_at).getTime(),
    tag: row.tag,
    text: row.text,
  }));
}

/* ============================================================
   LEDGER (main rates section)
   ============================================================ */
function renderLedger() {
  const ledger = document.getElementById('ledger');
  const availablePairs = PAIR_ORDER.filter(key => {
    const [b, q] = key.split('-');
    return getRate(b, q) !== null;
  });

  if (availablePairs.length === 0) {
    ledger.innerHTML = `<div class="ledger-row"><span class="ledger-names">Rates are loading…</span></div>`;
    return;
  }

  ledger.innerHTML = availablePairs.map(key => {
    const [base, quote] = key.split('-');
    const rate = getRate(base, quote);
    const direct = RATES[pairKey(base, quote)];
    const inverse = RATES[pairKey(quote, base)];
    const manual = direct ? direct.manual : (inverse ? inverse.manual : false);
    const prev = direct ? direct.prevRate : (inverse ? 1 / inverse.prevRate : rate);
    const change = prev ? ((rate - prev) / prev) * 100 : 0;
    const dir = change >= 0 ? 'up' : 'down';
    const arrow = change >= 0 ? '↑' : '↓';
    return `
      <div class="ledger-row">
        <div class="ledger-pair">
          <div>
            <span class="ledger-codes">${base}<span class="arrow">→</span>${quote}</span>
            <div class="ledger-names">${CURRENCIES[base]?.name || base} to ${CURRENCIES[quote]?.name || quote}</div>
          </div>
        </div>
        <span class="ledger-badge ${manual ? 'manual' : 'auto'}">${manual ? 'Manual' : 'Auto'}</span>
        <span class="ledger-rate mono">${fmtRate(rate)}</span>
        <span class="ledger-change ${dir} mono">${arrow} ${Math.abs(change).toFixed(2)}%</span>
      </div>`;
  }).join('');
}

/* ---------- hero scrolling strip ---------- */
function renderHeroStrip() {
  const strip = document.getElementById('heroStrip');
  const mainPairs = ['XAF-NGN', 'GHS-NGN', 'XAF-GHS'].filter(k => RATES[k]);
  if (mainPairs.length === 0) { strip.innerHTML = ''; return; }

  const items = mainPairs.map(key => {
    const [base, quote] = key.split('-');
    const rate = getRate(base, quote);
    return `<span style="padding:16px 32px; border-right:1px solid rgba(245,241,232,0.1); color:#B5B0A2; white-space:nowrap; flex-shrink:0;">${base}/${quote} <span style="color:#D9A75C; font-weight:700;">${fmtRate(rate)}</span></span>`;
  });
  const doubled = items.concat(items).concat(items);
  strip.innerHTML = `<div class="hero-strip-inner" style="animation: stripScroll 24s linear infinite;">${doubled.join('')}</div>`;
  if (!document.getElementById('stripKeyframe')) {
    const style = document.createElement('style');
    style.id = 'stripKeyframe';
    style.textContent = `@keyframes stripScroll{ from{transform:translateX(0);} to{transform:translateX(-33.333%);} }`;
    document.head.appendChild(style);
  }
}

/* ============================================================
   LIVE FEED
   ============================================================ */
function timeAgo(ts) {
  const mins = (Date.now() - ts) / 60000;
  if (mins < 1) return 'just now';
  if (mins < 60) return `${Math.round(mins)}m ago`;
  const hrs = mins / 60;
  if (hrs < 24) return `${Math.round(hrs)}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

function renderFeed() {
  const list = document.getElementById('feedList');
  if (feedItems.length === 0) {
    list.innerHTML = `<p style="color:#8A8578; font-size:14px;">No updates yet.</p>`;
    return;
  }
  list.innerHTML = feedItems.map(item => `
    <div class="feed-item">
      <span class="feed-time mono">${timeAgo(item.time)}</span>
      <div class="feed-body">
        <span class="feed-tag ${item.tag}">${item.tag}</span>
        <p class="feed-text">${item.text}</p>
      </div>
    </div>`).join('');
}

/* ============================================================
   ABOUT STAT COUNT-UP (on scroll into view)
   ============================================================ */
function initCountUp() {
  const nums = document.querySelectorAll('.about-num');
  const obs = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      const el = entry.target;
      const target = +el.dataset.count;
      let curr = 0;
      const step = Math.max(1, Math.round(target / 30));
      const iv = setInterval(() => {
        curr += step;
        if (curr >= target) { curr = target; clearInterval(iv); }
        el.textContent = curr;
      }, 30);
      obs.unobserve(el);
    });
  }, { threshold: 0.5 });
  nums.forEach(n => obs.observe(n));
}

/* ============================================================
   TOAST
   ============================================================ */
let toastTimeout;
function showToast(msg) {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toast.classList.remove('show'), 3200);
}

/* ============================================================
   REALTIME SUBSCRIPTIONS
   Supabase pushes updates instantly when the ops desk changes
   a rate or posts a feed item — no polling delay needed.
   ============================================================ */
function subscribeToLiveUpdates() {
  supabaseClient
    .channel('public-rates')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'rates' }, async () => {
      await fetchRates();
      renderLedger();
      renderHeroStrip();
    })
    .subscribe();

  supabaseClient
    .channel('public-feed')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'feed_items' }, async () => {
      await fetchFeed();
      renderFeed();
    })
    .subscribe();
}

/* ============================================================
   INIT
   ============================================================ */
document.addEventListener('DOMContentLoaded', async () => {
  await Promise.all([fetchRates(), fetchFeed()]);
  renderLedger();
  renderHeroStrip();
  renderFeed();
  initCountUp();
  subscribeToLiveUpdates();

  // refresh "time ago" labels every 30s even with no new data
  setInterval(renderFeed, 30000);

  document.getElementById('navToggle').addEventListener('click', () => {
    document.querySelector('.nav-links').classList.toggle('mobile-open');
  });
});
