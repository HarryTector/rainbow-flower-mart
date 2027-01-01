import { getAll, putItem, getSetting, setSetting, generateId } from './db.js';
import { syncWithCloud } from './sync.js';
import { exportBillPDF, exportBillExcel, exportLedgerPDF, exportLedgerExcel } from './export.js';

let currentTab = 'dashboard';
let parties = [];
let entries = [];

const todayStr = () => new Date().toISOString().split('T')[0];
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function showToast(msg) {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.classList.remove('hidden');
  setTimeout(() => toast.classList.add('hidden'), 3000);
}

async function refreshData() {
  parties = await getAll('parties');
  entries = (await getAll('entries')).sort((a, b) => (b.date + b.updated_at).localeCompare(a.date + a.updated_at));
  const queue = await getAll('sync_queue');
  const badge = document.getElementById('pending-badge');
  if (queue.length > 0) {
    badge.textContent = queue.length;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
  document.getElementById('sync-status-text').textContent = navigator.onLine ? 'Online • Ready to Sync' : 'Offline Mode';
}

function calcPartyBalance(party) {
  const pEntries = entries.filter((e) => e.party_id === party.id);
  let balance = 0;
  for (const e of pEntries) {
    if (party.type === 'buyer') {
      if (e.type === 'sale' && e.payment_mode === 'credit') balance += Number(e.amount);
      if (e.type === 'payment_in') balance -= Number(e.amount);
    } else {
      if (e.type === 'purchase' && e.payment_mode === 'credit') balance += Number(e.amount);
      if (e.type === 'payment_out') balance -= Number(e.amount);
    }
  }
  return balance;
}

function renderDashboard(el) {
  const today = todayStr();
  const todaySales = entries.filter((e) => e.type === 'sale' && e.date === today).reduce((s, e) => s + Number(e.amount), 0);
  const todayPurchases = entries.filter((e) => e.type === 'purchase' && e.date === today).reduce((s, e) => s + Number(e.amount), 0);
  const todayExpenses = entries.filter((e) => e.type === 'expense' && e.date === today).reduce((s, e) => s + Number(e.amount), 0);

  const buyerPending = parties.filter((p) => p.type === 'buyer').reduce((s, p) => s + Math.max(0, calcPartyBalance(p)), 0);
  const supplierPending = parties.filter((p) => p.type === 'supplier').reduce((s, p) => s + Math.max(0, calcPartyBalance(p)), 0);

  el.innerHTML = `
    <div class="stats-grid">
      <div class="stat-box"><small>Today's Sales</small><strong class="text-green">${inr(todaySales)}</strong></div>
      <div class="stat-box"><small>Today's Purchases</small><strong class="text-amber">${inr(todayPurchases)}</strong></div>
      <div class="stat-box"><small>Buyer Udhar (To Receive)</small><strong class="text-green">${inr(buyerPending)}</strong></div>
      <div class="stat-box"><small>Supplier Udhar (To Pay)</small><strong class="text-red">${inr(supplierPending)}</strong></div>
    </div>
    <div class="card">
      <h2>Today's Expenses: <span class="text-red">${inr(todayExpenses)}</span></h2>
      <p style="font-size:13px;color:var(--muted);">Use the bottom tabs to record Sales, Purchases, Payments, or view Ledgers & WhatsApp exports.</p>
    </div>
    <div class="card">
      <h2>Recent Entries</h2>
      ${entries.slice(0, 8).map((e) => `
        <div class="list-item">
          <div>
            <strong>${e.party_name || e.type.toUpperCase()}</strong>
            <div style="font-size:12px;color:var(--muted);">${e.date} • ${e.flower_name || e.notes || e.type} ${e.weight_kg ? `(${e.weight_kg} kg)` : ''}</div>
          </div>
          <strong>${inr(e.amount)}</strong>
        </div>
      `).join('') || '<p style="color:var(--muted);font-size:13px;">No entries yet.</p>'}
    </div>
  `;
}

function renderTradeForm(el, type) {
  const isSale = type === 'sale';
  const partyType = isSale ? 'buyer' : 'supplier';
  const filteredParties = parties.filter((p) => p.type === partyType);
  const recent = entries.filter((e) => e.type === type).slice(0, 10);

  el.innerHTML = `
    <div class="card">
      <h2>${isSale ? '🧾 New Flower Sale' : '💐 New Flower Purchase'}</h2>
      <form id="trade-form">
        <div class="row-2">
          <div class="form-group">
            <label>Date</label>
            <input type="date" id="t-date" value="${todayStr()}" required />
          </div>
          <div class="form-group">
            <label>${isSale ? 'Buyer (Florist)' : 'Supplier (Farmer)'}</label>
            <select id="t-party">
              <option value="">Cash / Walk-in</option>
              ${filteredParties.map((p) => `<option value="${p.id}">${p.name}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-group">
          <label>Flower Name</label>
          <input type="text" id="t-flower" placeholder="e.g., Rose, Marigold, Jasmine" required />
        </div>
        <div class="row-2">
          <div class="form-group">
            <label>Weight (kg)</label>
            <input type="number" step="0.01" id="t-kg" placeholder="0.00" required />
          </div>
          <div class="form-group">
            <label>Rate per kg (₹)</label>
            <input type="number" step="0.01" id="t-rate" placeholder="0.00" required />
          </div>
        </div>
        <div class="row-2">
          <div class="form-group">
            <label>Total Amount (₹)</label>
            <input type="number" step="0.01" id="t-amount" required />
          </div>
          <div class="form-group">
            <label>Payment Mode</label>
            <select id="t-mode">
              <option value="cash">Cash</option>
              <option value="upi">UPI / Bank</option>
              <option value="credit">Credit (Udhar)</option>
            </select>
          </div>
        </div>
        <button type="submit" class="btn btn-primary">Save ${isSale ? 'Sale Bill' : 'Purchase'}</button>
      </form>
    </div>

    <div class="card">
      <h2>Recent ${isSale ? 'Sales' : 'Purchases'}</h2>
      ${recent.map((e) => `
        <div class="list-item" style="flex-direction:column;align-items:stretch;">
          <div style="display:flex;justify-content:space-between;">
            <div>
              <strong>${e.party_name || 'Cash'}</strong> — ${e.flower_name} (${e.weight_kg} kg)
              <div style="font-size:12px;color:var(--muted);">${e.date} • ${e.payment_mode.toUpperCase()}</div>
            </div>
            <strong>${inr(e.amount)}</strong>
          </div>
          <div class="list-item-actions">
            <button class="btn btn-whatsapp btn-sm" data-pdf="${e.id}">📄 WhatsApp PDF</button>
            <button class="btn btn-secondary btn-sm" data-xlsx="${e.id}">📊 Excel</button>
          </div>
        </div>
      `).join('') || '<p style="color:var(--muted);font-size:13px;">No records yet.</p>'}
    </div>
  `;

  const kgInput = document.getElementById('t-kg');
  const rateInput = document.getElementById('t-rate');
  const amtInput = document.getElementById('t-amount');
  const autoCalc = () => {
    const k = parseFloat(kgInput.value) || 0;
    const r = parseFloat(rateInput.value) || 0;
    if (k && r) amtInput.value = (k * r).toFixed(2);
  };
  kgInput.addEventListener('input', autoCalc);
  rateInput.addEventListener('input', autoCalc);

  document.getElementById('trade-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const partyId = document.getElementById('t-party').value;
    const party = parties.find((p) => p.id === partyId);
    const user = await getSetting('user_name', 'Staff');
    await putItem('entries', {
      id: generateId(),
      type,
      date: document.getElementById('t-date').value,
      party_id: partyId || null,
      party_name: party ? party.name : 'Cash',
      flower_name: document.getElementById('t-flower').value.trim(),
      weight_kg: parseFloat(kgInput.value) || 0,
      rate_per_kg: parseFloat(rateInput.value) || 0,
      amount: parseFloat(amtInput.value) || 0,
      payment_mode: document.getElementById('t-mode').value,
      created_by: user
    });
    showToast('Saved offline! Tap Sync when online.');
    await refreshData();
    render();
  });

  el.querySelectorAll('[data-pdf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entry = entries.find((x) => x.id === btn.dataset.pdf);
      const party = parties.find((p) => p.id === entry.party_id);
      exportBillPDF(entry, party?.phone || '');
    });
  });
  el.querySelectorAll('[data-xlsx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entry = entries.find((x) => x.id === btn.dataset.xlsx);
      const party = parties.find((p) => p.id === entry.party_id);
      exportBillExcel(entry, party?.phone || '');
    });
  });
}

function renderPayments(el) {
  el.innerHTML = `
    <div class="card">
      <h2>💰 Record Payment / Expense</h2>
      <form id="pay-form">
        <div class="row-2">
          <div class="form-group">
            <label>Entry Type</label>
            <select id="p-type">
              <option value="payment_in">Payment Received (Buyer)</option>
              <option value="payment_out">Payment Paid (Supplier)</option>
              <option value="expense">Shop Expense</option>
            </select>
          </div>
          <div class="form-group">
            <label>Date</label>
            <input type="date" id="p-date" value="${todayStr()}" required />
          </div>
        </div>
        <div class="form-group" id="p-party-wrap">
          <label>Select Party</label>
          <select id="p-party">
            <option value="">-- Select --</option>
            ${parties.map((p) => `<option value="${p.id}">${p.name} (${p.type})</option>`).join('')}
          </select>
        </div>
        <div class="row-2">
          <div class="form-group">
            <label>Amount (₹)</label>
            <input type="number" step="0.01" id="p-amount" required />
          </div>
          <div class="form-group">
            <label>Mode</label>
            <select id="p-mode">
              <option value="cash">Cash</option>
              <option value="upi">UPI / Bank</option>
            </select>
          </div>
        </div>
        <div class="form-group">
          <label>Notes (e.g., Transport, Ice, Packing)</label>
          <input type="text" id="p-notes" placeholder="Optional details" />
        </div>
        <button type="submit" class="btn btn-primary">Save Entry</button>
      </form>
    </div>
  `;

  document.getElementById('pay-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const type = document.getElementById('p-type').value;
    const partyId = document.getElementById('p-party').value;
    const party = parties.find((p) => p.id === partyId);
    await putItem('entries', {
      id: generateId(),
      type,
      date: document.getElementById('p-date').value,
      party_id: type === 'expense' ? null : (partyId || null),
      party_name: type === 'expense' ? 'Shop Expense' : (party ? party.name : 'Cash'),
      amount: parseFloat(document.getElementById('p-amount').value) || 0,
      payment_mode: document.getElementById('p-mode').value,
      notes: document.getElementById('p-notes').value.trim()
    });
    showToast('Payment/Expense saved!');
    await refreshData();
    render();
  });
}

async function renderMore(el) {
  const supaUrl = await getSetting('supabase_url', '');
  const supaKey = await getSetting('supabase_key', '');
  const userName = await getSetting('user_name', 'Phone 1');

  el.innerHTML = `
    <div class="card">
      <h2>👥 Add Buyer or Supplier</h2>
      <form id="party-form">
        <div class="row-2">
          <div class="form-group">
            <label>Name</label>
            <input type="text" id="pty-name" placeholder="e.g., Ganesh Florist" required />
          </div>
          <div class="form-group">
            <label>Type</label>
            <select id="pty-type">
              <option value="buyer">Buyer (Customer)</option>
              <option value="supplier">Supplier (Farmer)</option>
            </select>
          </div>
        </div>
        <div class="form-group">
          <label>WhatsApp Number (10 digits)</label>
          <input type="tel" id="pty-phone" placeholder="9876543210" />
        </div>
        <button type="submit" class="btn btn-primary">Add Party</button>
      </form>
    </div>

    <div class="card">
      <h2>📒 Party Ledgers & WhatsApp Share</h2>
      ${parties.map((p) => {
        const bal = calcPartyBalance(p);
        return `
          <div class="list-item" style="flex-direction:column;align-items:stretch;">
            <div style="display:flex;justify-content:space-between;">
              <div>
                <strong>${p.name}</strong> <small style="color:var(--muted);">(${p.type})</small>
                <div style="font-size:12px;color:var(--muted);">${p.phone || 'No phone'}</div>
              </div>
              <strong class="${bal > 0 ? 'text-red' : 'text-green'}">${inr(bal)}</strong>
            </div>
            <div class="list-item-actions">
              <button class="btn btn-whatsapp btn-sm" data-lpdf="${p.id}">📄 Ledger PDF</button>
              <button class="btn btn-secondary btn-sm" data-lxlsx="${p.id}">📊 Ledger Excel</button>
            </div>
          </div>
        `;
      }).join('') || '<p style="color:var(--muted);font-size:13px;">No buyers or suppliers added yet.</p>'}
    </div>

    <div class="card">
      <h2>☁️ Multi-Phone Cloud Sync Setup</h2>
      <form id="sync-config-form">
        <div class="form-group">
          <label>This Phone's Name</label>
          <input type="text" id="cfg-user" value="${userName}" />
        </div>
        <div class="form-group">
          <label>Supabase Project URL</label>
          <input type="url" id="cfg-url" value="${supaUrl}" placeholder="https://xyz.supabase.co" />
        </div>
        <div class="form-group">
          <label>Supabase Anon Key</label>
          <input type="text" id="cfg-key" value="${supaKey}" placeholder="eyJhbGci..." />
        </div>
        <button type="submit" class="btn btn-secondary">Save Sync Settings</button>
      </form>
    </div>
  `;

  document.getElementById('party-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    await putItem('parties', {
      id: generateId(),
      name: document.getElementById('pty-name').value.trim(),
      type: document.getElementById('pty-type').value,
      phone: document.getElementById('pty-phone').value.trim()
    });
    showToast('Party added!');
    await refreshData();
    render();
  });

  document.getElementById('sync-config-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    await setSetting('user_name', document.getElementById('cfg-user').value.trim());
    await setSetting('supabase_url', document.getElementById('cfg-url').value.trim());
    await setSetting('supabase_key', document.getElementById('cfg-key').value.trim());
    showToast('Sync settings saved!');
  });

  el.querySelectorAll('[data-lpdf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const party = parties.find((p) => p.id === btn.dataset.lpdf);
      const pEntries = entries.filter((e) => e.party_id === party.id);
      exportLedgerPDF(party, pEntries, calcPartyBalance(party));
    });
  });

  el.querySelectorAll('[data-lxlsx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const party = parties.find((p) => p.id === btn.dataset.lxlsx);
      const pEntries = entries.filter((e) => e.party_id === party.id);
      exportLedgerExcel(party, pEntries, calcPartyBalance(party));
    });
  });
}

function render() {
  const el = document.getElementById('main-content');
  if (currentTab === 'dashboard') renderDashboard(el);
  else if (currentTab === 'sales') renderTradeForm(el, 'sale');
  else if (currentTab === 'purchases') renderTradeForm(el, 'purchase');
  else if (currentTab === 'payments') renderPayments(el);
  else if (currentTab === 'more') renderMore(el);
}

// Navigation
document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    currentTab = btn.dataset.tab;
    render();
  });
});

// Sync button
document.getElementById('btn-sync').addEventListener('click', async () => {
  try {
    showToast('Syncing...');
    const res = await syncWithCloud();
    await refreshData();
    render();
    showToast(`Synced! Pushed ${res.pushed}, Pulled ${res.pulled}`);
  } catch (err) {
    showToast(err.message || 'Sync failed');
  }
});

// Register Service Worker for offline use
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// Init
refreshData().then(render);
