import { getAll, putItem, softDelete, getSetting, setSetting, generateId } from './db.js?v=24';
import { syncWithCloud, isTokenExpired } from './sync.js?v=24';
import { buildAnalysisReport } from './report.js?v=24';
import {
  exportBillPDF,
  exportBillExcel,
  exportLedgerPDF,
  exportLedgerExcel,
  exportAnalysisPDF,
  exportAnalysisExcel
} from './export.js?v=24';

let currentTab = 'dashboard';
let currentUser = null;
let isFirstSetup = false;
let isSaving = false;
let isExporting = false;
let inactivityTimer = null;
const AUTO_LOCK_MS = 5 * 60 * 1000; // 5 minutes
const SESSION_KEY = 'rfm_session';
let parties = [];
let entries = [];
let flowers = [];
let users = [];
let cart = [];
let editingEntry = null;
let editingParty = null;
let prefillPayment = null;
let partySearch = '';
let flowerSearch = '';
let ledgerSearch = '';
let selectedLedgerPartyId = '';
let salesChart = null;

const DEFAULT_FLOWERS = ['Rose', 'Marigold (Genda)', 'Jasmine (Mogra)', 'Lotus', 'Lily', 'Orchid', 'Chrysanthemum', 'Tuberose'];
const localDateStr = (d = new Date()) => d.toLocaleDateString('en-CA');
const todayStr = () => localDateStr();
const monthStartStr = () => localDateStr().slice(0, 8) + '01';
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function modeLabel(mode) {
  if (mode === 'upi') return 'UPI';
  if (mode === 'credit') return 'Udhar';
  return 'Cash';
}

function ico(name, size = 18) {
  const paths = {
    plus: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>',
    pdf: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
    excel: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/>',
    wallet: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
    receipt: '<path d="M4 3h16v18l-3-2-2 2-3-2-3 2-2-2-3 2z"/><path d="M8 8h8M8 12h8"/>',
    flower: '<path d="M12 22V10"/><path d="M12 10c-3 0-5-2.2-5-5 2.5 0 4.5 1.7 5 5z"/><path d="M12 10c3 0 5-2.2 5-5-2.5 0-4.5 1.7-5 5z"/>',
    chart: '<path d="M3 20h18"/><rect x="6" y="10" width="3" height="7"/><rect x="11" y="6" width="3" height="11"/><rect x="16" y="12" width="3" height="5"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-6 8-6s8 2 8 6"/>',
    book: '<path d="M4 4h14a2 2 0 0 1 2 2v14H6a2 2 0 0 1-2-2z"/><path d="M8 8h8M8 12h8"/>',
    sync: '<path d="M20 16.5A4.5 4.5 0 0 0 17.5 8h-1.2A6 6 0 1 0 5 14.5"/><path d="M12 12v9m0 0-3-3m3 3 3-3"/>'
  };
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${paths[name] || ''}</svg>`;
}

function showToast(msg) {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.classList.remove('hidden');
  setTimeout(() => toast.classList.add('hidden'), 3200);
}

function saveSession(user) {
  if (!user) return;
  localStorage.setItem(SESSION_KEY, JSON.stringify({
    id: user.id,
    name: user.name,
    lastActiveAt: Date.now()
  }));
}

function clearSession() {
  localStorage.removeItem(SESSION_KEY);
}

async function lockApp(reason = '') {
  clearTimeout(inactivityTimer);
  clearSession();
  toggleSidebar(false);
  document.getElementById('detail-modal').classList.add('hidden');
  currentUser = null;
  document.getElementById('login-name').value = '';
  document.getElementById('login-pin').value = '';
  document.getElementById('app').classList.add('hidden');
  document.getElementById('login-screen').classList.remove('hidden');
  await checkFirstRun();
  if (reason) showToast(reason);
}

function resetInactivityTimer() {
  if (!currentUser) return;
  saveSession(currentUser);
  clearTimeout(inactivityTimer);
  inactivityTimer = setTimeout(() => {
    lockApp('Auto-locked after 5 minutes of inactivity');
  }, AUTO_LOCK_MS);
}

['click', 'touchstart', 'keydown', 'input'].forEach((evt) => {
  document.addEventListener(evt, resetInactivityTimer, { passive: true });
});

window.addEventListener('beforeunload', (ev) => {
  const hasDraft = cart.length > 0 ||
    ((currentTab === 'sales' || currentTab === 'purchases') &&
      (Boolean(document.getElementById('c-kg')?.value) || Boolean(document.getElementById('c-rate')?.value)));
  if (currentUser && hasDraft) {
    ev.preventDefault();
    ev.returnValue = '';
  }
});

async function seedDefaultFlowers() {
  const existingFlowers = await getAll('flowers');
  if (existingFlowers.length === 0) {
    for (const f of DEFAULT_FLOWERS) {
      await putItem('flowers', { id: 'fl_' + f.toLowerCase().replace(/[^a-z0-9]/g, ''), name: f }, false);
    }
  }
}

async function checkFirstRun() {
  try {
    const allUsers = (await getAll('users')).filter((x) => !x.deleted);
    isFirstSetup = allUsers.length === 0;
  } catch {
    isFirstSetup = true;
  }
  document.getElementById('setup-fields').classList.toggle('hidden', !isFirstSetup);
  document.getElementById('login-subtitle').textContent = isFirstSetup
    ? 'First-Time Setup: Create Admin Account'
    : 'Wholesale Flower Accounting • INR (kg)';
  document.getElementById('btn-login-submit').textContent = isFirstSetup ? 'Create Admin & Start' : 'Unlock App';
}

async function nextBillNo() {
  const code = await getSetting('device_code', '');
  if (!code) {
    throw new Error('Set a unique Phone Code in More -> Sync & Shop Settings first.');
  }
  const prevSeq = Number(await getSetting('bill_seq', 100));
  const nextSeq = prevSeq + 1;
  await setSetting('bill_seq', nextSeq);
  return `${code}-${nextSeq}`;
}

async function silentAutoSync() {
  try {
    const res = await syncWithCloud({ silent: true });
    if (res) {
      await refreshData();
      render();
    }
  } catch (err) {
    console.warn('Silent auto-sync skipped:', err);
  }
}

async function refreshData() {
  await seedDefaultFlowers();
  parties = (await getAll('parties')).filter((x) => !x.deleted).sort((a, b) => a.name.localeCompare(b.name));
  entries = (await getAll('entries')).filter((x) => !x.deleted).sort((a, b) => (b.date + (b.updated_at || '')).localeCompare(a.date + (a.updated_at || '')));
  flowers = (await getAll('flowers')).filter((x) => !x.deleted).sort((a, b) => a.name.localeCompare(b.name));
  users = (await getAll('users')).filter((x) => !x.deleted);

  const queue = await getAll('sync_queue');
  const badge = document.getElementById('pending-badge');
  if (queue.length > 0) {
    badge.textContent = queue.length;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }

  const lastSyncIso = await getSetting('last_synced_at', '');
  let syncLabel = lastSyncIso
    ? `Last synced: ${new Date(lastSyncIso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : 'Last synced: Never';
  if (isTokenExpired()) {
    syncLabel = 'Tap Sync to reconnect';
  }
  document.getElementById('sync-status-text').textContent = syncLabel;
}

async function getActiveAdminPhone() {
  if (currentUser?.role === 'admin' && currentUser?.phone) return currentUser.phone;
  const saved = await getSetting('admin_phone', '');
  if (saved) return saved;
  const admin = users.find((u) => u.role === 'admin' && u.phone);
  return admin?.phone || '';
}

function calcPartyBalance(party, upToDate = null) {
  let bal = Number(party.opening_balance || 0);
  const pEntries = entries.filter((e) => e.party_id === party.id && (!upToDate || e.date <= upToDate));
  for (const e of pEntries) {
    if (party.type === 'buyer') {
      if (e.type === 'sale' && e.payment_mode === 'credit') bal += Number(e.amount);
      if (e.type === 'payment_in') bal -= Number(e.amount);
    } else {
      if (e.type === 'purchase' && e.payment_mode === 'credit') bal += Number(e.amount);
      if (e.type === 'payment_out') bal -= Number(e.amount);
    }
    if (e.type === 'adjustment') {
      bal += e.direction === 'decrease' ? -Number(e.amount) : Number(e.amount);
    }
  }
  return bal;
}

function getEntryItems(e) {
  if (e.items && e.items.length) return e.items;
  return [{
    flower_name: e.flower_name || e.reason || e.notes || e.type.toUpperCase(),
    weight_kg: Number(e.weight_kg || 0),
    rate_per_kg: Number(e.rate_per_kg || 0),
    total: Number(e.amount || 0)
  }];
}

function openEntryModal(entryId) {
  const e = entries.find((x) => x.id === entryId);
  if (!e) return;
  const items = getEntryItems(e);
  const hist = Array.isArray(e.history) ? e.history : [];
  document.getElementById('modal-title').textContent = `${e.party_name || e.type.toUpperCase()} (${e.type.toUpperCase()})`;
  document.getElementById('modal-sub').textContent = `Date: ${e.date} • ${modeLabel(e.payment_mode)}`;
  document.getElementById('modal-body').innerHTML = items.map((it, idx) => `
    <div class="list-item">
      <div>
        <strong>${idx + 1}. ${esc(it.flower_name)}</strong>
        <div class="list-sub">${it.weight_kg ? `${it.weight_kg} kg × ${inr(it.rate_per_kg)}/kg` : 'Entry'}</div>
      </div>
      <strong class="list-amt">${inr(it.total)}</strong>
    </div>
  `).join('') + (hist.length ? `
    <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border);font-size:12px;color:var(--muted);">
      <strong style="display:block;margin-bottom:4px;color:var(--text);">Edit History</strong>
      ${hist.map((h) => `<div>• ${esc(h.action.toUpperCase())} by <strong>${esc(h.by)}</strong> on ${esc(new Date(h.at).toLocaleString())}</div>`).join('')}
    </div>
  ` : '');
  document.getElementById('modal-foot').innerHTML = `
    <div style="display:flex;justify-content:space-between;margin-bottom:12px;">
      <span>Total Amount</span><span class="text-green">${inr(e.amount)}</span>
    </div>
    <div class="row-2">
      <button id="modal-edit-btn" class="btn btn-primary">${ico('edit', 16)} Edit</button>
      <button id="modal-del-btn" class="btn btn-danger">${ico('trash', 16)} Delete</button>
    </div>
  `;
  document.getElementById('detail-modal').classList.remove('hidden');

  document.getElementById('modal-del-btn').onclick = async () => {
    if (!confirm('Delete this entry?')) return;
    await softDelete('entries', e, currentUser?.name || 'User');
    document.getElementById('detail-modal').classList.add('hidden');
    showToast('Deleted');
    await refreshData();
    render();
  };

  document.getElementById('modal-edit-btn').onclick = () => {
    document.getElementById('detail-modal').classList.add('hidden');
    editingEntry = e;
    if (e.type === 'sale' || e.type === 'purchase') {
      cart = getEntryItems(e).map((it) => ({ ...it }));
      currentTab = e.type === 'sale' ? 'sales' : 'purchases';
    } else {
      currentTab = 'payments';
    }
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === currentTab));
    render();
  };
}
document.getElementById('modal-close').addEventListener('click', () => document.getElementById('detail-modal').classList.add('hidden'));
document.getElementById('detail-modal').addEventListener('click', (ev) => {
  if (ev.target.id === 'detail-modal') document.getElementById('detail-modal').classList.add('hidden');
});

const sidebar = document.getElementById('sidebar');
const backdrop = document.getElementById('sidebar-backdrop');
function toggleSidebar(open) {
  sidebar.classList.toggle('open', open);
  backdrop.classList.toggle('hidden', !open);
}
document.getElementById('btn-menu').addEventListener('click', () => toggleSidebar(true));
backdrop.addEventListener('click', () => toggleSidebar(false));
document.querySelectorAll('.side-link[data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    currentTab = btn.dataset.tab;
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === currentTab));
    toggleSidebar(false);
    render();
  });
});

async function handleLogin(ev) {
  if (ev) ev.preventDefault();
  const uname = document.getElementById('login-name').value.trim();
  const upin = document.getElementById('login-pin').value.trim();
  if (!uname || upin.length < 4) {
    document.getElementById('login-error').textContent = 'Enter Username and 4-digit PIN';
    document.getElementById('login-error').classList.remove('hidden');
    return;
  }

  let match = null;
  if (isFirstSetup) {
    const code = document.getElementById('setup-code').value.trim().toUpperCase();
    if (!code) {
      document.getElementById('login-error').textContent = 'Enter a unique Phone Code (e.g., P1)';
      document.getElementById('login-error').classList.remove('hidden');
      return;
    }
    const phone = document.getElementById('setup-phone').value.trim();
    const upi = document.getElementById('setup-upi').value.trim();
    match = await putItem('users', {
      id: generateId('usr'),
      name: uname,
      pin: upin,
      role: 'admin',
      phone
    });
    await setSetting('device_code', code);
    if (phone) await setSetting('admin_phone', phone);
    if (upi) await setSetting('upi_id', upi);
    isFirstSetup = false;
  } else {
    const allUsers = (await getAll('users')).filter((x) => !x.deleted);
    match = allUsers.find((u) => u.name.toLowerCase() === uname.toLowerCase() && u.pin === upin);
  }

  if (!match) {
    document.getElementById('login-error').textContent = 'Invalid Username or PIN';
    document.getElementById('login-error').classList.remove('hidden');
    const card = document.getElementById('login-card');
    card.classList.remove('shake');
    void card.offsetWidth;
    card.classList.add('shake');
    return;
  }

  document.getElementById('login-error').classList.add('hidden');
  currentUser = match;
  document.getElementById('sidebar-user').textContent = `${match.name} (${match.role === 'admin' ? 'Admin' : 'Staff'})`;
  document.getElementById('side-add-user').classList.toggle('hidden', match.role !== 'admin');
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');
  saveSession(match);
  resetInactivityTimer();
  await setSetting('user_name', match.name);
  await refreshData();
  render();
}
window.__rfmLogin = handleLogin;
document.getElementById('login-form').addEventListener('submit', handleLogin);

document.getElementById('btn-logout').addEventListener('click', () => lockApp(''));

function renderDashboard(el) {
  const today = todayStr();
  const todaySales = entries.filter((e) => e.type === 'sale' && e.date === today).reduce((s, e) => s + Number(e.amount), 0);
  const buyerPending = parties.filter((p) => p.type === 'buyer').reduce((s, p) => s + Math.max(0, calcPartyBalance(p)), 0);
  const supplierPending = parties.filter((p) => p.type === 'supplier').reduce((s, p) => s + Math.max(0, calcPartyBalance(p)), 0);

  el.innerHTML = `
    <!-- 1. Large Today's Sales Hero Card -->
    <div class="hero-sales-card">
      <small>Today's Sales</small>
      <strong>${inr(todaySales)}</strong>
    </div>

    <!-- 2. To Receive & To Pay -->
    <div class="kpi-grid-2">
      <div class="kpi-card"><small>To Receive</small><strong>${inr(buyerPending)}</strong></div>
      <div class="kpi-card"><small>To Pay</small><strong>${inr(supplierPending)}</strong></div>
    </div>

    <!-- 3. New Sale & New Purchase -->
    <div class="row-2" style="margin-bottom:16px;">
      <button id="home-new-sale" class="btn btn-primary">${ico('receipt', 18)} New Sale</button>
      <button id="home-new-purchase" class="btn btn-secondary">${ico('flower', 18)} New Purchase</button>
    </div>

    <!-- 4. Recent Entries -->
    <div class="card">
      <h2>${ico('book', 18)} Recent Entries</h2>
      ${entries.slice(0, 12).map((e) => `
        <button class="list-item clickable-row" data-open="${esc(e.id)}">
          <div>
            <strong>${esc(e.party_name || e.type.toUpperCase())}</strong>
            <div class="list-sub">${esc(e.date)} <span class="mode-badge">${modeLabel(e.payment_mode)}</span></div>
          </div>
          <span class="list-amt">${inr(e.amount)}</span>
        </button>
      `).join('') || '<p style="color:var(--muted);font-size:14px;">No entries yet.</p>'}
    </div>

    <!-- 5. Admin Quick Analysis Report & 7-day Chart -->
    ${currentUser?.role === 'admin' ? `
      <div class="card">
        <h2>${ico('pdf', 18)} Analysis Report (1st of Month to Today)</h2>
        <div class="row-2">
          <button id="btn-ov-pdf" class="btn btn-primary">${ico('pdf', 18)} Report PDF</button>
          <button id="btn-ov-xlsx" class="btn btn-secondary">${ico('excel', 18)} Report Excel</button>
        </div>
      </div>
    ` : ''}

    <div class="card">
      <h2>${ico('chart', 18)} Last 7 Days: Sales vs Purchases</h2>
      <canvas id="dash-chart" height="165"></canvas>
    </div>
  `;

  document.getElementById('home-new-sale').addEventListener('click', () => {
    currentTab = 'sales';
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === 'sales'));
    render();
  });
  document.getElementById('home-new-purchase').addEventListener('click', () => {
    currentTab = 'purchases';
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === 'purchases'));
    render();
  });

  el.querySelectorAll('[data-open]').forEach((b) => {
    b.addEventListener('click', () => openEntryModal(b.dataset.open));
  });

  if (currentUser?.role === 'admin') {
    const runQuickAnalysis = async (kind) => {
      if (isExporting) return;
      isExporting = true;
      showToast('Preparing report...');
      try {
        const rep = buildAnalysisReport({
          parties,
          entries,
          fromDate: monthStartStr(),
          toDate: todayStr(),
          partyTypeFilter: 'both',
          partyIdFilter: 'all'
        });
        if (kind === 'pdf') exportAnalysisPDF(rep, await getActiveAdminPhone());
        else exportAnalysisExcel(rep);
        showToast('Report downloaded!');
      } catch (err) {
        showToast(err.message || 'Report failed');
      } finally {
        isExporting = false;
      }
    };
    document.getElementById('btn-ov-pdf')?.addEventListener('click', () => runQuickAnalysis('pdf'));
    document.getElementById('btn-ov-xlsx')?.addEventListener('click', () => runQuickAnalysis('xlsx'));
  }

  if (window.Chart) {
    const labels = [];
    const sData = [];
    const pData = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const ds = localDateStr(d);
      labels.push(ds.slice(5));
      sData.push(entries.filter((e) => e.type === 'sale' && e.date === ds).reduce((s, e) => s + Number(e.amount), 0));
      pData.push(entries.filter((e) => e.type === 'purchase' && e.date === ds).reduce((s, e) => s + Number(e.amount), 0));
    }
    if (salesChart) salesChart.destroy();
    salesChart = new window.Chart(document.getElementById('dash-chart'), {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: 'Sales', data: sData, backgroundColor: '#2A1326', borderRadius: 6 },
          { label: 'Purchases', data: pData, backgroundColor: '#D9BC85', borderRadius: 6 }
        ]
      },
      options: { responsive: true, plugins: { legend: { position: 'bottom' } } }
    });
  }
}

function renderTradeForm(el, type) {
  const isSale = type === 'sale';
  const targetType = isSale ? 'buyer' : 'supplier';
  const recent = entries.filter((e) => e.type === type).slice(0, 10);
  const cartSum = cart.reduce((s, i) => s + i.total, 0);

  const buildPartyOptions = (q) => {
    const list = parties.filter((p) => p.type === targetType && p.name.toLowerCase().includes(q.toLowerCase()));
    return list.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('') + '<option value="">Cash / Walk-in</option>';
  };
  const buildFlowerOptions = (q) => {
    const list = flowers.filter((f) => f.name.toLowerCase().includes(q.toLowerCase()));
    return list.map((f) => `<option value="${esc(f.name)}">${esc(f.name)}</option>`).join('');
  };

  el.innerHTML = `
    <div class="card">
      <h2>${editingEntry ? ico('edit', 17) : ico(isSale ? 'receipt' : 'flower', 17)} ${editingEntry ? 'Edit' : (isSale ? 'New Sale' : 'New Purchase')}</h2>
      <div class="row-2">
        <div class="form-group">
          <label>Date</label>
          <input type="date" id="t-date" value="${editingEntry ? esc(editingEntry.date) : todayStr()}" />
        </div>
        <div class="form-group">
          <label>Payment Mode</label>
          <select id="t-mode">
            <option value="cash">Cash</option>
            <option value="upi">UPI</option>
            <option value="credit">Udhar (Credit)</option>
          </select>
        </div>
      </div>
      <div class="row-2">
        <div class="form-group">
          <label>Search ${isSale ? 'Buyer' : 'Supplier'}</label>
          <input type="text" id="t-party-search" placeholder="Search..." value="${esc(partySearch)}" />
        </div>
        <div class="form-group">
          <label>Select ${isSale ? 'Buyer' : 'Supplier'}</label>
          <select id="t-party">${buildPartyOptions(partySearch)}</select>
        </div>
      </div>

      <div class="cart-box">
        <div class="row-2">
          <div class="form-group">
            <label>Search Flower</label>
            <input type="text" id="c-flower-search" placeholder="Search..." value="${esc(flowerSearch)}" />
          </div>
          <div class="form-group">
            <label>Select Flower</label>
            <select id="c-flower">${buildFlowerOptions(flowerSearch)}</select>
          </div>
        </div>
        <div class="row-2">
          <div class="form-group"><label>Weight (kg)</label><input type="number" inputmode="decimal" min="0.01" step="0.01" id="c-kg" placeholder="0.00" /></div>
          <div class="form-group"><label>Rate / kg (₹)</label><input type="number" inputmode="decimal" min="0.01" step="0.01" id="c-rate" placeholder="0.00" /></div>
        </div>
        <button type="button" id="btn-add-flower-cart" class="btn btn-primary">${ico('plus', 16)} Add Flower</button>
      </div>

      <div id="cart-items-wrap">
        ${cart.map((it, idx) => `
          <div class="cart-item">
            <span><strong>${esc(it.flower_name)}</strong> (${it.weight_kg} kg × ${inr(it.rate_per_kg)})</span>
            <span><strong>${inr(it.total)}</strong> <button type="button" data-rm="${idx}" class="btn btn-danger btn-sm" style="margin-left:6px;">✕</button></span>
          </div>
        `).join('')}
      </div>

      ${editingEntry ? '<button type="button" id="btn-cancel-edit" class="btn btn-secondary">Cancel Edit</button>' : ''}
    </div>

    <div class="card">
      <h2>Recent ${isSale ? 'Sales' : 'Purchases'}</h2>
      ${recent.map((e) => `
        <div class="list-item" style="flex-direction:column;align-items:stretch;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div>
              <strong>${esc(e.party_name || 'Cash')}</strong>
              <div class="list-sub">${esc(e.date)} • ${esc(e.bill_no || '')} <span class="mode-badge">${modeLabel(e.payment_mode)}</span></div>
            </div>
            <strong class="list-amt">${inr(e.amount)}</strong>
          </div>
          <div class="row-2" style="margin-top:10px;gap:8px;">
            <button class="btn btn-whatsapp btn-sm" style="width:100%;" data-pdf="${esc(e.id)}">${ico('pdf', 15)} WhatsApp PDF</button>
            <button class="btn btn-secondary btn-sm" style="width:100%;" data-xlsx="${esc(e.id)}">${ico('excel', 15)} Excel</button>
            <button class="btn btn-primary btn-sm" style="width:100%;" data-edit-ent="${esc(e.id)}">${ico('edit', 15)} Edit</button>
            <button class="btn btn-danger btn-sm" style="width:100%;" data-del-ent="${esc(e.id)}">${ico('trash', 15)} Delete</button>
          </div>
        </div>
      `).join('') || '<p style="color:var(--muted);font-size:14px;">No entries yet.</p>'}
    </div>

    <!-- Fixed Plum Bar with Total & Gold Save Button -->
    <div class="sticky-save-bar">
      <div class="sticky-save-inner">
        <div>
          <small style="font-size:12px;color:#D9BC85;display:block;">Total</small>
          <span class="sticky-total">${inr(cartSum)}</span>
        </div>
        <button type="button" id="btn-save-trade" class="btn btn-gold" style="width:auto;min-width:165px;">
          ${editingEntry ? 'Update' : 'Save'} ${isSale ? 'Sale' : 'Purchase'}
        </button>
      </div>
    </div>
  `;

  if (editingEntry) {
    document.getElementById('t-party').value = editingEntry.party_id || '';
    document.getElementById('t-mode').value = editingEntry.payment_mode || 'cash';
    document.getElementById('btn-cancel-edit')?.addEventListener('click', () => {
      editingEntry = null;
      cart = [];
      render();
    });
  }

  document.getElementById('t-party-search').addEventListener('input', (ev) => {
    partySearch = ev.target.value;
    document.getElementById('t-party').innerHTML = buildPartyOptions(partySearch);
  });
  document.getElementById('c-flower-search').addEventListener('input', (ev) => {
    flowerSearch = ev.target.value;
    document.getElementById('c-flower').innerHTML = buildFlowerOptions(flowerSearch);
  });

  document.getElementById('btn-add-flower-cart').addEventListener('click', () => {
    const flowerName = document.getElementById('c-flower').value;
    const kg = parseFloat(document.getElementById('c-kg').value);
    const rate = parseFloat(document.getElementById('c-rate').value);
    if (!flowerName || !Number.isFinite(kg) || !Number.isFinite(rate) || kg <= 0 || rate <= 0) {
      showToast('Weight and rate must be greater than zero');
      return;
    }
    cart.push({ flower_name: flowerName, weight_kg: kg, rate_per_kg: rate, total: kg * rate });
    render();
  });

  el.querySelectorAll('[data-rm]').forEach((b) => {
    b.addEventListener('click', () => { cart.splice(Number(b.dataset.rm), 1); render(); });
  });

  document.getElementById('btn-save-trade').addEventListener('click', async () => {
    if (isSaving) return;
    if (cart.length === 0) { showToast('Add at least one flower first'); return; }
    const saveBtn = document.getElementById('btn-save-trade');
    isSaving = true;
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';
    try {
      const partyId = document.getElementById('t-party').value;
      const party = parties.find((p) => p.id === partyId);
      const total = cart.reduce((s, i) => s + i.total, 0);
      const now = new Date().toISOString();
      const actor = currentUser?.name || 'Staff';
      const history = editingEntry && Array.isArray(editingEntry.history) ? [...editingEntry.history] : [];
      history.push({ action: editingEntry ? 'edited' : 'created', by: actor, at: now });

      await putItem('entries', {
        id: editingEntry ? editingEntry.id : generateId('ent'),
        bill_no: editingEntry ? editingEntry.bill_no : await nextBillNo(),
        type,
        date: document.getElementById('t-date').value,
        party_id: partyId || null,
        party_name: party ? party.name : 'Cash',
        items: [...cart],
        amount: total,
        payment_mode: document.getElementById('t-mode').value,
        created_by: editingEntry ? editingEntry.created_by : actor,
        updated_by: actor,
        history
      });
      editingEntry = null;
      cart = [];
      partySearch = '';
      flowerSearch = '';
      showToast('Saved locally!');
      await refreshData();
      render();
      silentAutoSync();
    } catch (err) {
      showToast(err.message || 'Could not save');
    } finally {
      isSaving = false;
      if (saveBtn) saveBtn.disabled = false;
    }
  });

  el.querySelectorAll('[data-pdf]').forEach((b) => {
    b.addEventListener('click', async () => {
      const entry = entries.find((x) => x.id === b.dataset.pdf);
      const party = parties.find((p) => p.id === entry.party_id);
      const upiId = await getSetting('upi_id', '');
      exportBillPDF(entry, party?.phone || '', await getActiveAdminPhone(), upiId);
    });
  });
  el.querySelectorAll('[data-xlsx]').forEach((b) => {
    b.addEventListener('click', () => {
      const entry = entries.find((x) => x.id === b.dataset.xlsx);
      const party = parties.find((p) => p.id === entry.party_id);
      exportBillExcel(entry, party?.phone || '');
    });
  });
  el.querySelectorAll('[data-edit-ent]').forEach((b) => {
    b.addEventListener('click', () => {
      const entry = entries.find((x) => x.id === b.dataset.editEnt);
      if (!entry) return;
      editingEntry = entry;
      cart = getEntryItems(entry).map((it) => ({ ...it }));
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
  el.querySelectorAll('[data-del-ent]').forEach((b) => {
    b.addEventListener('click', async () => {
      const entry = entries.find((x) => x.id === b.dataset.delEnt);
      if (!entry || !confirm('Delete this entry?')) return;
      await softDelete('entries', entry, currentUser?.name || 'User');
      showToast('Deleted');
      await refreshData();
      render();
    });
  });
}

function renderPayments(el) {
  const e = editingEntry && ['expense', 'payment_in', 'payment_out', 'adjustment'].includes(editingEntry.type) ? editingEntry : null;
  const pre = prefillPayment;
  prefillPayment = null;
  const recentPay = entries.filter((x) => ['expense', 'payment_in', 'payment_out', 'adjustment'].includes(x.type)).slice(0, 12);

  el.innerHTML = `
    <div class="card">
      <h2>${ico('wallet', 18)} ${e ? 'Edit Entry' : 'Record Payment, Adjustment or Expense'}</h2>
      <form id="pay-form">
        <div class="row-2">
          <div class="form-group">
            <label>Entry Type</label>
            <select id="p-type">
              <option value="payment_in">Payment Received (Customer)</option>
              <option value="payment_out">Payment Paid (Farmer)</option>
              <option value="adjustment">Adjustment (Due +/-)</option>
              <option value="expense">Shop Expense</option>
            </select>
          </div>
          <div class="form-group"><label>Date</label><input type="date" id="p-date" value="${e ? esc(e.date) : todayStr()}" required /></div>
        </div>
        <div class="form-group">
          <label>Select Party</label>
          <select id="p-party">
            <option value="">-- Cash / Shop Expense --</option>
            ${parties.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (${esc(p.type)} • Bal: ${inr(calcPartyBalance(p))})</option>`).join('')}
          </select>
        </div>
        <div id="p-bal-hint" style="font-size:14px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;" class="hidden">
          <span id="p-bal-text"></span>
          <button type="button" id="p-fill-bal" class="btn btn-primary btn-sm">Settle Full Balance</button>
        </div>
        <div class="row-2">
          <div class="form-group"><label>Amount (₹)</label><input type="number" inputmode="decimal" min="0.01" step="0.01" id="p-amount" value="${e ? e.amount : (pre ? pre.amount : '')}" required /></div>
          <div class="form-group" id="p-mode-wrap">
            <label>Mode</label>
            <select id="p-mode"><option value="cash">Cash</option><option value="upi">UPI</option></select>
          </div>
          <div class="form-group hidden" id="p-dir-wrap">
            <label>Adjustment Type</label>
            <select id="p-dir"><option value="increase">Increase due (+)</option><option value="decrease">Reduce due (-)</option></select>
          </div>
        </div>
        <div class="form-group"><label id="p-notes-label">Notes (Settlement, Transport, Ice, etc.)</label><input type="text" id="p-notes" value="${e ? esc(e.reason || e.notes || '') : (pre ? 'Balance Settlement' : '')}" placeholder="Details" /></div>
        <div class="row-2">
          <button type="submit" class="btn btn-primary">${e ? 'Update' : 'Save'}</button>
          ${e ? '<button type="button" id="p-cancel" class="btn btn-secondary">Cancel</button>' : ''}
        </div>
      </form>
    </div>

    <div class="card">
      <h2>Recent Payments, Adjustments &amp; Expenses</h2>
      ${recentPay.map((x) => `
        <div class="list-item">
          <div>
            <strong>${esc(x.party_name || 'Expense')}</strong>
            <div class="list-sub">${esc(x.date)} • ${esc(x.type === 'adjustment' ? (x.direction === 'decrease' ? 'Reduce due' : 'Increase due') : x.type.replace('_', ' ').toUpperCase())} • ${esc(x.reason || x.notes || '')}</div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <strong class="list-amt">${inr(x.amount)}</strong>
            <button class="btn btn-primary btn-sm" data-edit-pay="${esc(x.id)}">${ico('edit', 14)}</button>
            <button class="btn btn-danger btn-sm" data-del-pay="${esc(x.id)}">${ico('trash', 14)}</button>
          </div>
        </div>
      `).join('') || '<p style="color:var(--muted);font-size:14px;">No payments or expenses yet.</p>'}
    </div>
  `;

  const pTypeEl = document.getElementById('p-type');
  const pPartyEl = document.getElementById('p-party');
  const pAmtEl = document.getElementById('p-amount');
  const balHint = document.getElementById('p-bal-hint');
  const balText = document.getElementById('p-bal-text');

  const updateFormMode = () => {
    const isAdj = pTypeEl.value === 'adjustment';
    document.getElementById('p-mode-wrap').classList.toggle('hidden', isAdj);
    document.getElementById('p-dir-wrap').classList.toggle('hidden', !isAdj);
    document.getElementById('p-notes-label').textContent = isAdj ? 'Reason (Required)' : 'Notes (Settlement, Transport, Ice, etc.)';
    document.getElementById('p-notes').required = isAdj;

    const party = parties.find((p) => p.id === pPartyEl.value);
    if (!party || pTypeEl.value === 'expense' || isAdj) {
      balHint.classList.add('hidden');
      return;
    }
    const bal = calcPartyBalance(party);
    balText.innerHTML = `Pending: <strong class="${bal > 0 ? 'text-red' : 'text-green'}">${inr(bal)}</strong>`;
    balHint.classList.remove('hidden');
    document.getElementById('p-fill-bal').onclick = () => {
      if (bal > 0) pAmtEl.value = bal.toFixed(2);
    };
  };

  if (e) {
    pTypeEl.value = e.type;
    pPartyEl.value = e.party_id || '';
    document.getElementById('p-mode').value = e.payment_mode || 'cash';
    if (e.direction) document.getElementById('p-dir').value = e.direction;
    document.getElementById('p-cancel').onclick = () => { editingEntry = null; render(); };
  } else if (pre) {
    pTypeEl.value = pre.type;
    pPartyEl.value = pre.party_id;
  }
  updateFormMode();
  pPartyEl.addEventListener('change', updateFormMode);
  pTypeEl.addEventListener('change', updateFormMode);

  document.getElementById('pay-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (isSaving) return;
    const type = pTypeEl.value;
    const amt = parseFloat(pAmtEl.value);
    const partyId = pPartyEl.value;
    const notesVal = document.getElementById('p-notes').value.trim();

    if (!Number.isFinite(amt) || amt <= 0) { showToast('Amount must be greater than zero'); return; }
    if (type === 'adjustment' && !partyId) { showToast('Select a party for adjustment'); return; }
    if (type === 'adjustment' && !notesVal) { showToast('Reason is required for adjustment'); return; }

    const subBtn = ev.target.querySelector('button[type="submit"]');
    isSaving = true;
    if (subBtn) { subBtn.disabled = true; subBtn.textContent = 'Saving...'; }
    try {
      const party = parties.find((p) => p.id === partyId);
      const now = new Date().toISOString();
      const actor = currentUser?.name || 'Staff';
      const history = e && Array.isArray(e.history) ? [...e.history] : [];
      history.push({ action: e ? 'edited' : 'created', by: actor, at: now });

      await putItem('entries', {
        id: e ? e.id : generateId('ent'),
        type,
        date: document.getElementById('p-date').value,
        party_id: type === 'expense' ? null : (partyId || null),
        party_name: type === 'expense' ? 'Shop Expense' : (party ? party.name : 'Cash'),
        amount: amt,
        payment_mode: type === 'adjustment' ? 'adjustment' : document.getElementById('p-mode').value,
        direction: type === 'adjustment' ? document.getElementById('p-dir').value : undefined,
        reason: type === 'adjustment' ? notesVal : undefined,
        notes: notesVal,
        created_by: e ? e.created_by : actor,
        updated_by: actor,
        history
      });
      editingEntry = null;
      showToast('Saved!');
      await refreshData();
      render();
      silentAutoSync();
    } finally {
      isSaving = false;
    }
  });

  el.querySelectorAll('[data-edit-pay]').forEach((b) => {
    b.addEventListener('click', () => {
      editingEntry = entries.find((x) => x.id === b.dataset.editPay) || null;
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
  el.querySelectorAll('[data-del-pay]').forEach((b) => {
    b.addEventListener('click', async () => {
      const item = entries.find((x) => x.id === b.dataset.delPay);
      if (!item || !confirm('Delete this payment/expense?')) return;
      await softDelete('entries', item, currentUser?.name || 'User');
      showToast('Deleted');
      await refreshData();
      render();
    });
  });
}

function renderLedgers(el) {
  if (parties.length === 0) {
    el.innerHTML = `<div class="card"><h2>${ico('book', 18)} Partywise Ledgers</h2><p style="color:var(--muted);font-size:14px;">Add a Buyer or Supplier in the <strong>Add New</strong> tab first.</p></div>`;
    return;
  }

  const buildLedgerOptions = (q) => {
    const filtered = parties.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()));
    return filtered.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (${esc(p.type)})</option>`).join('');
  };

  if (!selectedLedgerPartyId || !parties.some((p) => p.id === selectedLedgerPartyId)) {
    selectedLedgerPartyId = parties[0].id;
  }

  el.innerHTML = `
    <div class="card">
      <h2>${ico('book', 18)} Partywise Detailed Ledger</h2>
      <div class="form-group">
        <label>Search Party</label>
        <input type="text" id="l-search" placeholder="Type party name..." value="${esc(ledgerSearch)}" />
      </div>
      <div class="form-group">
        <label>Select Party</label>
        <select id="l-party">${buildLedgerOptions(ledgerSearch)}</select>
      </div>
      <div class="row-2">
        <div class="form-group"><label>From Date</label><input type="date" id="l-from" value="${monthStartStr()}" /></div>
        <div class="form-group"><label>To Date</label><input type="date" id="l-to" value="${todayStr()}" /></div>
      </div>

      <div id="ledger-details-box"></div>

      <button id="btn-l-settle" class="btn btn-primary" style="margin-top:12px;">${ico('wallet', 18)} Settle / Record Payment</button>
      <div class="row-2" style="margin-top:8px;">
        <button id="btn-l-pdf" class="btn btn-whatsapp">${ico('pdf', 18)} WhatsApp PDF</button>
        <button id="btn-l-xlsx" class="btn btn-secondary">${ico('excel', 18)} WhatsApp Excel</button>
      </div>
    </div>
  `;

  const partySelect = document.getElementById('l-party');
  partySelect.value = selectedLedgerPartyId;

  const getLedgerData = () => {
    const party = parties.find((p) => p.id === partySelect.value) || parties[0];
    selectedLedgerPartyId = party.id;
    const from = document.getElementById('l-from').value || '2000-01-01';
    const to = document.getElementById('l-to').value || todayStr();

    const [yy, mm, dd] = from.split('-').map(Number);
    const prev = new Date(yy, mm - 1, dd - 1);
    const dayBeforeFrom = localDateStr(prev);

    const openingBal = from > '2000-01-01' ? calcPartyBalance(party, dayBeforeFrom) : Number(party.opening_balance || 0);
    const closingBal = calcPartyBalance(party, to);
    const pEntries = entries.filter((e) => e.party_id === party.id && e.date >= from && e.date <= to);
    return { party, from, to, openingBal, closingBal, pEntries };
  };

  const renderBody = () => {
    const { party, openingBal, closingBal, pEntries } = getLedgerData();
    const box = document.getElementById('ledger-details-box');
    box.innerHTML = `
      <div class="cart-box" style="margin-top:8px;">
        <div style="display:flex;justify-content:space-between;font-size:14px;margin-bottom:6px;">
          <span>WhatsApp:</span>
          <strong class="text-green">${party.phone ? '+91 ' + esc(party.phone) : 'Not Added'}</strong>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:14px;margin-bottom:6px;">
          <span>Opening Balance:</span><strong>${inr(openingBal)}</strong>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:17px;font-weight:800;border-top:1px solid var(--border);padding-top:8px;">
          <span>Closing Balance:</span><strong class="${closingBal > 0 ? 'text-red' : 'text-green'}">${inr(closingBal)}</strong>
        </div>
      </div>
      <div>
        <strong style="font-size:14px;">Day-Wise Breakdown (Tap row for details)</strong>
        ${pEntries.map((e) => `
          <button class="list-item clickable-row" data-open="${esc(e.id)}">
            <div>
              <strong>${esc(e.date)} • ${esc(e.type.replace('_', ' ').toUpperCase())}</strong>
              <div class="list-sub">${getEntryItems(e).map((i) => `${esc(i.flower_name)}: ${i.weight_kg}kg @ ${inr(i.rate_per_kg)}`).join(' | ')} <span class="mode-badge">${modeLabel(e.payment_mode)}</span></div>
            </div>
            <strong class="list-amt">${inr(e.amount)}</strong>
          </button>
        `).join('') || '<p style="color:var(--muted);font-size:14px;padding:8px 0;">No entries in this date range.</p>'}
      </div>
    `;
    box.querySelectorAll('[data-open]').forEach((b) => {
      b.addEventListener('click', () => openEntryModal(b.dataset.open));
    });
  };

  renderBody();

  document.getElementById('l-search').addEventListener('input', (ev) => {
    ledgerSearch = ev.target.value;
    partySelect.innerHTML = buildLedgerOptions(ledgerSearch);
    if (partySelect.options.length > 0) selectedLedgerPartyId = partySelect.value;
    renderBody();
  });
  partySelect.addEventListener('change', renderBody);
  document.getElementById('l-from').addEventListener('change', renderBody);
  document.getElementById('l-to').addEventListener('change', renderBody);

  document.getElementById('btn-l-settle').addEventListener('click', () => {
    const { party, closingBal } = getLedgerData();
    prefillPayment = {
      type: party.type === 'buyer' ? 'payment_in' : 'payment_out',
      party_id: party.id,
      amount: closingBal > 0 ? closingBal.toFixed(2) : ''
    };
    currentTab = 'payments';
    render();
  });

  document.getElementById('btn-l-pdf').addEventListener('click', async () => {
    const { party, from, to, openingBal, closingBal, pEntries } = getLedgerData();
    exportLedgerPDF(party, pEntries, openingBal, closingBal, from, to, await getActiveAdminPhone());
  });
  document.getElementById('btn-l-xlsx').addEventListener('click', () => {
    const { party, from, to, openingBal, closingBal, pEntries } = getLedgerData();
    exportLedgerExcel(party, pEntries, openingBal, closingBal, from, to);
  });
}

function renderManage(el) {
  const ep = editingParty;
  el.innerHTML = `
    <div class="card">
      <h2>${ico('user', 18)} ${ep ? 'Edit Party' : 'Add New Party'}</h2>
      <form id="party-form">
        <div class="form-group"><label>Party / Farmer Name</label><input type="text" id="pty-name" value="${ep ? esc(ep.name) : ''}" placeholder="e.g., Ganesh Florist" required /></div>
        <div class="row-2">
          <div class="form-group">
            <label>Party Type</label>
            <select id="pty-type"><option value="buyer">Buyer (Customer)</option><option value="supplier">Supplier (Farmer)</option></select>
          </div>
          <div class="form-group"><label>Opening Balance (₹)</label><input type="number" inputmode="decimal" step="0.01" id="pty-open" value="${ep ? (ep.opening_balance || 0) : 0}" /></div>
        </div>
        <div class="row-2">
          <div class="form-group"><label>Opening Balance Date</label><input type="date" id="pty-open-date" value="${ep ? esc(ep.opening_date || '') : ''}" /></div>
          <div class="form-group"><label>WhatsApp Number (10 digits)</label><input type="tel" inputmode="tel" id="pty-phone" value="${ep ? esc(ep.phone || '') : ''}" placeholder="9876543210" required /></div>
        </div>
        <div class="row-2">
          <button type="submit" class="btn btn-primary">${ep ? 'Update Party' : 'Save Party'}</button>
          ${ep ? '<button type="button" id="pty-cancel" class="btn btn-secondary">Cancel</button>' : ''}
        </div>
      </form>
    </div>

    <div class="card">
      <h2>Saved Parties (${parties.length})</h2>
      ${parties.map((p) => `
        <div class="list-item">
          <div>
            <strong>${esc(p.name)}</strong>
            <div class="list-sub">${esc(p.type.toUpperCase())} • WA: ${esc(p.phone || '-')} • Opening: ${inr(p.opening_balance || 0)} (${esc(p.opening_date || 'Date unknown')})</div>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-primary btn-sm" data-edit-pty="${esc(p.id)}">${ico('edit', 14)}</button>
            <button class="btn btn-danger btn-sm" data-del-pty="${esc(p.id)}">${ico('trash', 14)}</button>
          </div>
        </div>
      `).join('') || '<p style="color:var(--muted);font-size:14px;">No parties added yet.</p>'}
    </div>

    <div class="card">
      <h2>${ico('flower', 18)} Add / Manage Flowers</h2>
      <form id="flower-form">
        <div class="form-group"><label>Flower Name</label><input type="text" id="fl-name" placeholder="e.g., Orchid, Carnation" required /></div>
        <button type="submit" class="btn btn-primary">Add Flower</button>
      </form>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;">
        ${flowers.map((f) => `
          <span style="display:inline-flex;align-items:center;gap:8px;background:#fafaf9;border:1px solid var(--border);border-radius:999px;padding:6px 12px;font-size:14px;">
            ${esc(f.name)}
            <button type="button" data-del-fl="${esc(f.id)}" style="border:none;background:none;color:var(--red);font-weight:700;cursor:pointer;">✕</button>
          </span>
        `).join('')}
      </div>
    </div>
  `;

  if (ep) {
    document.getElementById('pty-type').value = ep.type;
    document.getElementById('pty-cancel').onclick = () => { editingParty = null; render(); };
  }

  document.getElementById('party-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const openBal = parseFloat(document.getElementById('pty-open').value) || 0;
    const openDate = document.getElementById('pty-open-date').value;
    if (!ep && openBal !== 0 && !openDate) {
      showToast('Enter Opening Balance Date for non-zero opening balance');
      return;
    }
    await putItem('parties', {
      id: ep ? ep.id : generateId('pty'),
      name: document.getElementById('pty-name').value.trim(),
      type: document.getElementById('pty-type').value,
      opening_balance: openBal,
      opening_date: openDate || (ep ? ep.opening_date || '' : ''),
      phone: document.getElementById('pty-phone').value.trim()
    });
    editingParty = null;
    showToast('Saved!');
    await refreshData();
    render();
    silentAutoSync();
  });

  el.querySelectorAll('[data-edit-pty]').forEach((b) => {
    b.addEventListener('click', () => {
      editingParty = parties.find((p) => p.id === b.dataset.editPty) || null;
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  el.querySelectorAll('[data-del-pty]').forEach((b) => {
    b.addEventListener('click', async () => {
      const p = parties.find((x) => x.id === b.dataset.delPty);
      if (!p || !confirm(`Delete party "${p.name}"?`)) return;
      await softDelete('parties', p, currentUser?.name || 'User');
      showToast('Deleted');
      await refreshData();
      render();
    });
  });

  el.querySelectorAll('[data-del-fl]').forEach((b) => {
    b.addEventListener('click', async () => {
      const f = flowers.find((x) => x.id === b.dataset.delFl);
      if (!f || !confirm(`Remove flower "${f.name}"?`)) return;
      await softDelete('flowers', f, currentUser?.name || 'User');
      showToast('Removed');
      await refreshData();
      render();
    });
  });

  document.getElementById('flower-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fname = document.getElementById('fl-name').value.trim();
    if (fname) {
      await putItem('flowers', { id: generateId('fl'), name: fname });
      showToast('Saved!');
      await refreshData();
      render();
    }
  });
}

function renderUsers(el) {
  if (currentUser?.role !== 'admin') {
    el.innerHTML = `<div class="card"><p>Only Admin can manage users.</p></div>`;
    return;
  }

  el.innerHTML = `
    <div class="card">
      <h2>${ico('user', 18)} Add / Manage Users</h2>
      <form id="user-form">
        <div class="form-group"><label>Username</label><input type="text" id="u-name" placeholder="e.g., Staff 1" required /></div>
        <div class="row-2">
          <div class="form-group"><label>4-Digit PIN</label><input type="password" maxlength="4" inputmode="numeric" id="u-pin" placeholder="••••" required /></div>
          <div class="form-group">
            <label>Role</label>
            <select id="u-role"><option value="staff">Staff</option><option value="admin">Admin</option></select>
          </div>
        </div>
        <div class="form-group hidden" id="u-phone-wrap">
          <label>Admin WhatsApp Number (10 digits)</label>
          <input type="tel" inputmode="tel" id="u-phone" placeholder="9876543210" />
        </div>
        <button type="submit" class="btn btn-primary">Create User</button>
      </form>
    </div>

    <div class="card">
      <h2>Registered Users</h2>
      ${users.map((u) => `
        <div class="list-item">
          <div>
            <strong>${esc(u.name)}</strong>
            <div class="list-sub">${esc(u.role.toUpperCase())}${u.phone ? ` • WA: +91 ${esc(u.phone)}` : ''}</div>
          </div>
          <span class="mode-badge">Active</span>
        </div>
      `).join('')}
    </div>
  `;

  document.getElementById('u-role').addEventListener('change', (ev) => {
    document.getElementById('u-phone-wrap').classList.toggle('hidden', ev.target.value !== 'admin');
  });

  document.getElementById('user-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const role = document.getElementById('u-role').value;
    const phone = document.getElementById('u-phone').value.trim();
    if (role === 'admin' && !phone) {
      showToast('Please enter WhatsApp number for new Admin');
      return;
    }
    await putItem('users', {
      id: generateId('usr'),
      name: document.getElementById('u-name').value.trim(),
      pin: document.getElementById('u-pin').value.trim(),
      role,
      phone: role === 'admin' ? phone : ''
    });
    showToast('Saved! Tap Sync to share across phones.');
    await refreshData();
    render();
  });
}

async function renderSyncSettings(el) {
  const clientId = await getSetting('google_client_id', '570624770236-tt03sgs3n319b86an0jr0nm4fbgl9beb.apps.googleusercontent.com');
  const adminPhone = await getActiveAdminPhone();
  const upiId = await getSetting('upi_id', '');
  const deviceCode = await getSetting('device_code', '');
  const lastSyncIso = await getSetting('last_synced_at', '');

  el.innerHTML = `
    <div class="card">
      <h2>${ico('sync', 18)} Sync &amp; Shop Settings</h2>
      <p style="font-size:13px;color:var(--muted);margin-bottom:12px;">
        Last synced: <strong>${lastSyncIso ? new Date(lastSyncIso).toLocaleString() : 'Never'}</strong>
      </p>
      <form id="sync-cfg-form">
        <div class="form-group"><label>Unique Phone Code (e.g., P1, P2, B)</label><input type="text" id="cfg-code" maxlength="4" value="${esc(deviceCode)}" placeholder="P1" required /></div>
        <div class="form-group"><label>Admin WhatsApp Number (10 digits)</label><input type="tel" inputmode="tel" id="cfg-phone" value="${esc(adminPhone)}" placeholder="9876543210" /></div>
        <div class="form-group"><label>Shop UPI ID (for Bill QR Code)</label><input type="text" id="cfg-upi" value="${esc(upiId)}" placeholder="name@upi" /></div>
        <div class="form-group"><label>Google OAuth Client ID</label><input type="text" id="cfg-client-id" value="${esc(clientId)}" /></div>
        <button type="submit" class="btn btn-primary">Save Settings</button>
      </form>
    </div>

    <div class="card">
      <h2>${ico('book', 18)} Backup &amp; Restore Data</h2>
      <p style="font-size:13px;color:var(--muted);margin-bottom:12px;">Save all parties, bills, flowers &amp; users to a file, or restore from a backup file.</p>
      <button type="button" id="btn-backup-export" class="btn btn-primary" style="margin-bottom:10px;">Download Backup (.json)</button>
      <label class="btn btn-secondary" style="cursor:pointer;">
        Restore Backup (.json)
        <input type="file" id="btn-backup-import" accept=".json,application/json" style="display:none;" />
      </label>
    </div>
  `;
  document.getElementById('sync-cfg-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const code = document.getElementById('cfg-code').value.trim().toUpperCase();
    if (!code) { showToast('Phone Code is required'); return; }
    await setSetting('device_code', code);
    await setSetting('admin_phone', document.getElementById('cfg-phone').value.trim());
    await setSetting('upi_id', document.getElementById('cfg-upi').value.trim());
    await setSetting('google_client_id', document.getElementById('cfg-client-id').value.trim());
    showToast('Settings saved!');
  });

  document.getElementById('btn-backup-export').addEventListener('click', async () => {
    const payload = {
      app: 'Rainbow Flower Mart',
      exported_at: new Date().toISOString(),
      parties: await getAll('parties'),
      entries: await getAll('entries'),
      flowers: await getAll('flowers'),
      users: await getAll('users')
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `RainbowFlowerMart_Backup_${todayStr()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup file downloaded!');
  });

  document.getElementById('btn-backup-import').addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      for (const store of ['parties', 'entries', 'flowers', 'users']) {
        if (Array.isArray(data[store])) {
          for (const item of data[store]) {
            if (item && item.id) await putItem(store, item, true);
          }
        }
      }
      await refreshData();
      render();
      showToast('Backup restored! Tap Sync when online.');
    } catch {
      showToast('Invalid backup file');
    }
  });
}

function renderAnalysis(el) {
  if (currentUser?.role !== 'admin') {
    el.innerHTML = `<div class="card"><p>Only Admin can view Analysis Reports.</p></div>`;
    return;
  }

  let partyFilterSearch = '';
  const buildOpts = (typeFilter, q) => {
    const list = parties.filter((p) => {
      if (typeFilter === 'buyer' && p.type !== 'buyer') return false;
      if (typeFilter === 'supplier' && p.type !== 'supplier') return false;
      return p.name.toLowerCase().includes(q.toLowerCase());
    });
    return '<option value="all">All Parties</option>' + list.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (${esc(p.type)})</option>`).join('');
  };

  el.innerHTML = `
    <div class="card">
      <h2>${ico('chart', 18)} Analysis Reports</h2>
      <div class="row-2">
        <div class="form-group"><label>From Date</label><input type="date" id="ar-from" value="${monthStartStr()}" /></div>
        <div class="form-group"><label>To Date</label><input type="date" id="ar-to" value="${todayStr()}" /></div>
      </div>
      <div class="row-2">
        <div class="form-group">
          <label>Type</label>
          <select id="ar-type">
            <option value="both">Both (Customers &amp; Vendors)</option>
            <option value="buyer">Customers Only</option>
            <option value="supplier">Vendors Only</option>
          </select>
        </div>
        <div class="form-group">
          <label>Search Party</label>
          <input type="text" id="ar-search" placeholder="Search..." />
        </div>
      </div>
      <div class="form-group">
        <label>Select Party</label>
        <select id="ar-party">${buildOpts('both', '')}</select>
      </div>
      <div class="row-2" style="margin-bottom:8px;">
        <button type="button" id="ar-preview" class="btn btn-secondary">Preview</button>
        <button type="button" id="ar-pdf" class="btn btn-primary">${ico('pdf', 16)} Download PDF</button>
      </div>
      <button type="button" id="ar-xlsx" class="btn btn-gold">${ico('excel', 16)} Download Excel</button>
    </div>
    <div id="ar-preview-box"></div>
  `;

  const typeEl = document.getElementById('ar-type');
  const searchEl = document.getElementById('ar-search');
  const partyEl = document.getElementById('ar-party');
  const refreshPartyDropdown = () => {
    partyEl.innerHTML = buildOpts(typeEl.value, partyFilterSearch);
  };
  typeEl.addEventListener('change', refreshPartyDropdown);
  searchEl.addEventListener('input', (ev) => {
    partyFilterSearch = ev.target.value;
    refreshPartyDropdown();
  });

  const getReport = () => buildAnalysisReport({
    parties,
    entries,
    fromDate: document.getElementById('ar-from').value || '2000-01-01',
    toDate: document.getElementById('ar-to').value || todayStr(),
    partyTypeFilter: typeEl.value,
    partyIdFilter: partyEl.value
  });

  document.getElementById('ar-preview').addEventListener('click', () => {
    const rep = getReport();
    const box = document.getElementById('ar-preview-box');
    box.innerHTML = `
      <div class="card">
        <h2>Outstanding (${rep.outstanding.length})</h2>
        <div class="list-sub" style="margin-bottom:8px;">Debtors: <strong>${inr(rep.totalDebtors)}</strong> • Creditors: <strong>${inr(rep.totalCreditors)}</strong></div>
        ${rep.outstanding.map((r) => `
          <div class="list-item">
            <div>
              <strong>${esc(r.partyName)}</strong>
              <div class="list-sub">${esc(r.partyType)} • Open: ${inr(r.opening)} • Sales/Purch: ${inr(r.salesOrPurchases)} • Paid/Recd: ${inr(r.receivedOrPaid)} • Adj: ${inr(r.adjustments)}</div>
            </div>
            <strong class="list-amt ${r.closing > 0 ? 'text-red' : 'text-green'}">${inr(r.closing)}</strong>
          </div>
        `).join('') || '<p>No records.</p>'}
      </div>
      <div class="card">
        <h2>Flower Summary</h2>
        <div class="list-sub"><strong>SELL:</strong> ${rep.flowerSummary.sell.map((f) => `${esc(f.flower)} (${f.kg}kg, Avg ${inr(f.avgRate)})`).join(' | ') || 'None'}</div>
        <div class="list-sub" style="margin-top:6px;"><strong>BUY:</strong> ${rep.flowerSummary.buy.map((f) => `${esc(f.flower)} (${f.kg}kg, Avg ${inr(f.avgRate)})`).join(' | ') || 'None'}</div>
      </div>
      <div class="card">
        <h2>Ageing as on ${esc(rep.toDate)}</h2>
        ${rep.ageing.map((a) => `
          <div class="list-item">
            <div>
              <strong>${esc(a.partyName)}</strong>
              <div class="list-sub">0-7d: ${inr(a.d0_7)} | 8-30d: ${inr(a.d8_30)} | &gt;30d: ${inr(a.d30_plus)} | Unknown: ${inr(a.unknown)}</div>
            </div>
            <strong class="list-amt">${inr(a.totalDue)}</strong>
          </div>
        `).join('') || '<p>No dues.</p>'}
      </div>
    `;
  });

  const doDownload = async (kind) => {
    if (isExporting) return;
    isExporting = true;
    showToast('Preparing report...');
    try {
      const rep = getReport();
      if (kind === 'pdf') exportAnalysisPDF(rep, await getActiveAdminPhone());
      else exportAnalysisExcel(rep);
      showToast('Report downloaded!');
    } catch (err) {
      showToast(err.message || 'Report failed');
    } finally {
      isExporting = false;
    }
  };
  document.getElementById('ar-pdf').addEventListener('click', () => doDownload('pdf'));
  document.getElementById('ar-xlsx').addEventListener('click', () => doDownload('xlsx'));
}

function renderMore(el) {
  const isAdmin = currentUser?.role === 'admin';
  el.innerHTML = `
    <div class="card">
      <h2>More Options</h2>
      <p style="font-size:13px;color:var(--muted);margin-bottom:12px;">Signed in as <strong>${esc(currentUser?.name || 'User')}</strong></p>
      ${isAdmin ? `
        <button class="more-item" data-go="analysis">
          <span class="more-item-left">${ico('chart', 20)} <span>Analysis Reports (Admin)</span></span>
          <span>›</span>
        </button>
      ` : ''}
      <button class="more-item" data-go="manage">
        <span class="more-item-left">${ico('plus', 20)} <span>Add Flowers &amp; Parties</span></span>
        <span>›</span>
      </button>
      <button class="more-item" data-go="payments">
        <span class="more-item-left">${ico('wallet', 20)} <span>Payments, Adjustments &amp; Expenses</span></span>
        <span>›</span>
      </button>
      <button class="more-item" data-go="sync">
        <span class="more-item-left">${ico('sync', 20)} <span>Sync &amp; Shop Settings</span></span>
        <span>›</span>
      </button>
      <button class="more-item" data-go="sync">
        <span class="more-item-left">${ico('book', 20)} <span>Backup &amp; Restore</span></span>
        <span>›</span>
      </button>
      ${isAdmin ? `
        <button class="more-item" data-go="users">
          <span class="more-item-left">${ico('user', 20)} <span>Users (Admin Only)</span></span>
          <span>›</span>
        </button>
      ` : ''}
      <button class="more-item" id="more-lock-btn" style="color:var(--red);">
        <span class="more-item-left" style="color:var(--red);">${ico('user', 20)} <span>Lock / Switch User</span></span>
        <span>›</span>
      </button>
    </div>
  `;
  el.querySelectorAll('[data-go]').forEach((b) => {
    b.addEventListener('click', () => {
      currentTab = b.dataset.go;
      render();
    });
  });
  document.getElementById('more-lock-btn').addEventListener('click', () => lockApp(''));
}

function render() {
  const el = document.getElementById('main-content');
  if (currentTab === 'dashboard') renderDashboard(el);
  else if (currentTab === 'sales') renderTradeForm(el, 'sale');
  else if (currentTab === 'purchases') renderTradeForm(el, 'purchase');
  else if (currentTab === 'payments') renderPayments(el);
  else if (currentTab === 'ledgers') renderLedgers(el);
  else if (currentTab === 'analysis') renderAnalysis(el);
  else if (currentTab === 'more') renderMore(el);
  else if (currentTab === 'manage') renderManage(el);
  else if (currentTab === 'users') renderUsers(el);
  else if (currentTab === 'sync') renderSyncSettings(el);
}

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    currentTab = btn.dataset.tab;
    render();
  });
});

document.getElementById('btn-sync').addEventListener('click', async () => {
  try {
    showToast('Syncing with Google Drive...');
    const res = await syncWithCloud();
    await refreshData();
    render();
    showToast(`Synced! ${res.pulled} records up to date`);
  } catch (err) {
    showToast(err.message || 'Sync failed');
  }
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

async function initApp() {
  setTimeout(() => {
    document.getElementById('splash-screen')?.remove();
  }, 1900);

  await seedDefaultFlowers();

  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw) {
      const sess = JSON.parse(raw);
      if (sess && Date.now() - Number(sess.lastActiveAt || 0) < AUTO_LOCK_MS) {
        const allUsers = (await getAll('users')).filter((x) => !x.deleted);
        const found = allUsers.find((u) => u.id === sess.id || u.name.toLowerCase() === String(sess.name || '').toLowerCase());
        if (found) {
          currentUser = found;
          document.getElementById('sidebar-user').textContent = `${found.name} (${found.role === 'admin' ? 'Admin' : 'Staff'})`;
          document.getElementById('side-add-user').classList.toggle('hidden', found.role !== 'admin');
          document.getElementById('login-screen').classList.add('hidden');
          document.getElementById('app').classList.remove('hidden');
          resetInactivityTimer();
          await refreshData();
          render();
          return;
        }
      }
    }
  } catch {
    // Fall back to login screen
  }

  clearSession();
  await checkFirstRun();
  document.getElementById('login-screen').classList.remove('hidden');
}

initApp();
