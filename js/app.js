import { getAll, putItem, getSetting, setSetting, generateId } from './db.js';
import { syncWithCloud } from './sync.js';
import { exportBillPDF, exportBillExcel, exportLedgerPDF, exportLedgerExcel } from './export.js';

let currentTab = 'dashboard';
let parties = [];
let entries = [];
let cart = [];
let salesChart = null;

const FLOWERS = ['Rose', 'Marigold (Genda)', 'Jasmine (Mogra)', 'Lotus', 'Lily', 'Orchid', 'Chrysanthemum', 'Tuberose (Rajnigandha)', 'Other'];
const todayStr = () => new Date().toISOString().split('T')[0];
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function showToast(msg) {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.classList.remove('hidden');
  setTimeout(() => toast.classList.add('hidden'), 3000);
}

// Theme & Sidebar
function initTheme() {
  const isDark = localStorage.getItem('rfm_dark') === '1';
  document.body.classList.toggle('dark', isDark);
  document.querySelector('#btn-theme .toggle-thumb').textContent = isDark ? '☀️' : '🌙';
}
document.getElementById('btn-theme').addEventListener('click', () => {
  const isDark = document.body.classList.toggle('dark');
  localStorage.setItem('rfm_dark', isDark ? '1' : '0');
  document.querySelector('#btn-theme .toggle-thumb').textContent = isDark ? '☀️' : '🌙';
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

// Login
document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = document.getElementById('login-name').value.trim();
  const pin = document.getElementById('login-pin').value.trim();
  const savedPin = await getSetting('app_pin', '1234');
  if (pin !== savedPin) {
    showToast('Wrong PIN! Default is 1234');
    return;
  }
  await setSetting('user_name', name);
  document.getElementById('sidebar-user').textContent = `User: ${name}`;
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');
  await refreshData();
  render();
});

document.getElementById('btn-logout').addEventListener('click', () => {
  toggleSidebar(false);
  document.getElementById('app').classList.add('hidden');
  document.getElementById('login-screen').classList.remove('hidden');
  document.getElementById('login-pin').value = '';
});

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
    const unpaid = Math.max(0, Number(e.amount) - Number(e.paid_amount || (e.payment_mode === 'credit' ? 0 : e.amount)));
    if (party.type === 'buyer') {
      if (e.type === 'sale') balance += unpaid;
      if (e.type === 'payment_in') balance -= Number(e.amount);
    } else {
      if (e.type === 'purchase') balance += unpaid;
      if (e.type === 'payment_out') balance -= Number(e.amount);
    }
  }
  return balance;
}

function renderDashboard(el) {
  const today = todayStr();
  const todaySales = entries.filter((e) => e.type === 'sale' && e.date === today).reduce((s, e) => s + Number(e.amount), 0);
  const todayPurchases = entries.filter((e) => e.type === 'purchase' && e.date === today).reduce((s, e) => s + Number(e.amount), 0);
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
      <h2>📈 Last 7 Days: Sales vs Purchases</h2>
      <canvas id="dash-chart" height="170"></canvas>
    </div>

    <div class="card">
      <h2>Recent Activity</h2>
      ${entries.slice(0, 6).map((e) => `
        <div class="list-item">
          <div>
            <strong>${e.party_name || e.type.toUpperCase()}</strong>
            <div style="font-size:12px;color:var(--muted);">${e.date} • ${e.items ? `${e.items.length} items` : (e.flower_name || e.notes || e.type)}</div>
          </div>
          <strong>${inr(e.amount)}</strong>
        </div>
      `).join('') || '<p style="color:var(--muted);font-size:13px;">No entries yet.</p>'}
    </div>
  `;

  if (window.Chart) {
    const labels = [];
    const salesData = [];
    const purchData = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const ds = d.toISOString().split('T')[0];
      labels.push(ds.slice(5));
      salesData.push(entries.filter((e) => e.type === 'sale' && e.date === ds).reduce((s, e) => s + Number(e.amount), 0));
      purchData.push(entries.filter((e) => e.type === 'purchase' && e.date === ds).reduce((s, e) => s + Number(e.amount), 0));
    }
    if (salesChart) salesChart.destroy();
    salesChart = new window.Chart(document.getElementById('dash-chart'), {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: 'Sales', data: salesData, backgroundColor: '#16a34a', borderRadius: 6 },
          { label: 'Purchases', data: purchData, backgroundColor: '#db2777', borderRadius: 6 }
        ]
      },
      options: { responsive: true, plugins: { legend: { position: 'bottom' } } }
    });
  }
}

function renderTradeForm(el, type) {
  const isSale = type === 'sale';
  const filteredParties = parties.filter((p) => p.type === (isSale ? 'buyer' : 'supplier'));
  const recent = entries.filter((e) => e.type === type).slice(0, 10);

  const cartTotal = cart.reduce((s, it) => s + it.total, 0);

  el.innerHTML = `
    <div class="card">
      <h2>${isSale ? '🧾 Multi-Item Sale Bill' : '💐 Multi-Item Purchase'}</h2>
      <div class="row-2">
        <div class="form-group">
          <label>Date</label>
          <input type="date" id="t-date" value="${todayStr()}" />
        </div>
        <div class="form-group">
          <label>${isSale ? 'Buyer (Florist)' : 'Supplier (Farmer)'}</label>
          <select id="t-party">
            <option value="">Cash / Walk-in</option>
            ${filteredParties.map((p) => `<option value="${p.id}">${p.name}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="row-3">
        <div class="form-group">
          <label>Flower</label>
          <select id="c-flower">
            ${FLOWERS.map((f) => `<option value="${f}">${f}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>Weight (kg)</label>
          <input type="number" step="0.01" id="c-kg" placeholder="0" />
        </div>
        <div class="form-group">
          <label>Rate/kg (₹)</label>
          <input type="number" step="0.01" id="c-rate" placeholder="0" />
        </div>
      </div>
      <div class="form-group hidden" id="c-custom-wrap">
        <input type="text" id="c-custom-flower" placeholder="Enter custom flower name" />
      </div>
      <button type="button" id="btn-add-cart" class="btn btn-secondary" style="margin-bottom:12px;">+ Add Flower to Bill</button>

      <div id="cart-list">
        ${cart.map((it, idx) => `
          <div class="cart-item">
            <span><strong>${it.flower_name}</strong> (${it.weight_kg} kg × ₹${it.rate_per_kg})</span>
            <span>
              <strong>${inr(it.total)}</strong>
              <button type="button" class="btn btn-danger btn-sm" data-rm="${idx}" style="margin-left:6px;">✕</button>
            </span>
          </div>
        `).join('')}
      </div>

      <div class="row-2" style="margin-top:8px;">
        <div class="form-group">
          <label>Packing/Transport (₹)</label>
          <input type="number" step="0.01" id="t-charges" value="0" />
        </div>
        <div class="form-group">
          <label>Discount (₹)</label>
          <input type="number" step="0.01" id="t-discount" value="0" />
        </div>
      </div>
      <div class="row-2">
        <div class="form-group">
          <label>Paid Now (₹)</label>
          <input type="number" step="0.01" id="t-paid" value="${cartTotal.toFixed(2)}" />
        </div>
        <div class="form-group">
          <label>Mode</label>
          <select id="t-mode">
            <option value="cash">Cash</option>
            <option value="upi">UPI / Bank</option>
            <option value="credit">Credit (Udhar)</option>
          </select>
        </div>
      </div>
      <button type="button" id="btn-save-bill" class="btn btn-primary">Save Bill (${inr(cartTotal)})</button>
    </div>

    <div class="card">
      <h2>Recent ${isSale ? 'Sales' : 'Purchases'}</h2>
      ${recent.map((e) => `
        <div class="list-item" style="flex-direction:column;align-items:stretch;">
          <div style="display:flex;justify-content:space-between;">
            <div>
              <strong>${e.party_name || 'Cash'}</strong> ${e.bill_no ? `• ${e.bill_no}` : ''}
              <div style="font-size:12px;color:var(--muted);">${e.date} • ${e.items ? e.items.map((i) => `${i.flower_name} (${i.weight_kg}kg)`).join(', ') : e.flower_name}</div>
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

  document.getElementById('c-flower').addEventListener('change', (ev) => {
    document.getElementById('c-custom-wrap').classList.toggle('hidden', ev.target.value !== 'Other');
  });

  document.getElementById('btn-add-cart').addEventListener('click', () => {
    let flower = document.getElementById('c-flower').value;
    if (flower === 'Other') flower = document.getElementById('c-custom-flower').value.trim() || 'Other';
    const kg = parseFloat(document.getElementById('c-kg').value) || 0;
    const rate = parseFloat(document.getElementById('c-rate').value) || 0;
    if (!kg || !rate) { showToast('Enter weight (kg) and rate'); return; }
    cart.push({ flower_name: flower, weight_kg: kg, rate_per_kg: rate, total: kg * rate });
    render();
  });

  el.querySelectorAll('[data-rm]').forEach((b) => {
    b.addEventListener('click', () => { cart.splice(Number(b.dataset.rm), 1); render(); });
  });

  document.getElementById('btn-save-bill').addEventListener('click', async () => {
    if (cart.length === 0) { showToast('Add at least one flower to the bill'); return; }
    const charges = parseFloat(document.getElementById('t-charges').value) || 0;
    const discount = parseFloat(document.getElementById('t-discount').value) || 0;
    const grandTotal = Math.max(0, cartTotal + charges - discount);
    const mode = document.getElementById('t-mode').value;
    const paid = mode === 'credit' ? 0 : (parseFloat(document.getElementById('t-paid').value) || grandTotal);
    const partyId = document.getElementById('t-party').value;
    const party = parties.find((p) => p.id === partyId);
    const user = await getSetting('user_name', 'Staff');

    await putItem('entries', {
      id: generateId(),
      bill_no: 'RFM-' + String(entries.length + 101),
      type,
      date: document.getElementById('t-date').value,
      party_id: partyId || null,
      party_name: party ? party.name : 'Cash',
      items: [...cart],
      charges,
      discount,
      amount: grandTotal,
      paid_amount: paid,
      payment_mode: mode,
      created_by: user
    });
    cart = [];
    showToast('Bill saved! Tap Sync when online.');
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
        <div class="form-group">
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
          <label>Notes</label>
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
    showToast('Saved!');
    await refreshData();
    render();
  });
}

function renderStock(el) {
  const stock = {};
  for (const e of entries) {
    const items = e.items || (e.flower_name ? [{ flower_name: e.flower_name, weight_kg: e.weight_kg || 0 }] : []);
    for (const it of items) {
      if (!stock[it.flower_name]) stock[it.flower_name] = 0;
      if (e.type === 'purchase') stock[it.flower_name] += Number(it.weight_kg || 0);
      if (e.type === 'sale' || e.type === 'wastage') stock[it.flower_name] -= Number(it.weight_kg || 0);
    }
  }

  el.innerHTML = `
    <div class="card">
      <h2>📦 Live Flower Stock (kg)</h2>
      ${Object.entries(stock).map(([name, kg]) => `
        <div class="list-item">
          <strong>${name}</strong>
          <strong class="${kg <= 2 ? 'text-red' : 'text-green'}">${kg.toFixed(2)} kg</strong>
        </div>
      `).join('') || '<p style="color:var(--muted);font-size:13px;">No stock data yet.</p>'}
    </div>
    <div class="card">
      <h2>🗑️ Record Wastage / Spoilage</h2>
      <form id="waste-form">
        <div class="row-2">
          <div class="form-group">
            <label>Flower</label>
            <select id="w-flower">${FLOWERS.map((f) => `<option value="${f}">${f}</option>`).join('')}</select>
          </div>
          <div class="form-group">
            <label>Wasted Weight (kg)</label>
            <input type="number" step="0.01" id="w-kg" required />
          </div>
        </div>
        <button type="submit" class="btn btn-danger">Record Wastage</button>
      </form>
    </div>
  `;

  document.getElementById('waste-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    await putItem('entries', {
      id: generateId(),
      type: 'wastage',
      date: todayStr(),
      flower_name: document.getElementById('w-flower').value,
      weight_kg: parseFloat(document.getElementById('w-kg').value) || 0,
      amount: 0,
      notes: 'Spoilage/Wastage'
    });
    showToast('Wastage recorded');
    await refreshData();
    render();
  });
}

function renderReports(el) {
  const totalSales = entries.filter((e) => e.type === 'sale').reduce((s, e) => s + Number(e.amount), 0);
  const totalPurch = entries.filter((e) => e.type === 'purchase').reduce((s, e) => s + Number(e.amount), 0);
  const totalExp = entries.filter((e) => e.type === 'expense').reduce((s, e) => s + Number(e.amount), 0);
  const netProfit = totalSales - totalPurch - totalExp;

  el.innerHTML = `
    <div class="card">
      <h2>📊 Profit & Loss Summary (All Time)</h2>
      <div class="list-item"><span>Total Sales</span><strong class="text-green">${inr(totalSales)}</strong></div>
      <div class="list-item"><span>Total Purchases</span><strong class="text-amber">${inr(totalPurch)}</strong></div>
      <div class="list-item"><span>Total Expenses</span><strong class="text-red">${inr(totalExp)}</strong></div>
      <div class="list-item"><strong>Net Profit</strong><strong class="${netProfit >= 0 ? 'text-green' : 'text-red'}">${inr(netProfit)}</strong></div>
    </div>
    <div class="card">
      <h2>🔍 Search Bills & Entries</h2>
      <div class="form-group">
        <input type="text" id="rep-search" placeholder="Search party, flower, or bill no..." />
      </div>
      <div id="rep-results"></div>
    </div>
  `;

  const showResults = (q = '') => {
    const filtered = entries.filter((e) =>
      JSON.stringify(e).toLowerCase().includes(q.toLowerCase())
    ).slice(0, 20);
    document.getElementById('rep-results').innerHTML = filtered.map((e) => `
      <div class="list-item">
        <div>
          <strong>${e.party_name || e.type.toUpperCase()}</strong>
          <div style="font-size:12px;color:var(--muted);">${e.date} • ${e.type}</div>
        </div>
        <strong>${inr(e.amount)}</strong>
      </div>
    `).join('') || '<p style="color:var(--muted);font-size:13px;">No matching records.</p>';
  };
  showResults();
  document.getElementById('rep-search').addEventListener('input', (ev) => showResults(ev.target.value));
}

async function renderMore(el) {
  const clientId = await getSetting('google_client_id', '570624770236-tt03sgs3n319b86an0jr0nm4fbgl9beb.apps.googleusercontent.com');
  const userName = await getSetting('user_name', 'Phone 1');

  el.innerHTML = `
    <div class="card">
      <h2>👥 Add Buyer or Supplier</h2>
      <form id="party-form">
        <div class="row-2">
          <div class="form-group"><label>Name</label><input type="text" id="pty-name" required /></div>
          <div class="form-group">
            <label>Type</label>
            <select id="pty-type"><option value="buyer">Buyer</option><option value="supplier">Supplier</option></select>
          </div>
        </div>
        <div class="form-group"><label>WhatsApp Number</label><input type="tel" id="pty-phone" placeholder="9876543210" /></div>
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
              <div><strong>${p.name}</strong> <small>(${p.type})</small></div>
              <strong class="${bal > 0 ? 'text-red' : 'text-green'}">${inr(bal)}</strong>
            </div>
            <div class="list-item-actions">
              <button class="btn btn-whatsapp btn-sm" data-lpdf="${p.id}">📄 Ledger PDF</button>
              <button class="btn btn-secondary btn-sm" data-lxlsx="${p.id}">📊 Ledger Excel</button>
            </div>
          </div>
        `;
      }).join('') || '<p style="color:var(--muted);font-size:13px;">No parties yet.</p>'}
    </div>

    <div class="card">
      <h2>☁️ Google Drive Sync (All 4 Phones)</h2>
      <form id="sync-config-form">
        <div class="form-group"><label>This Phone's Name</label><input type="text" id="cfg-user" value="${userName}" /></div>
        <div class="form-group"><label>Google OAuth Client ID</label><input type="text" id="cfg-client-id" value="${clientId}" /></div>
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
    await setSetting('google_client_id', document.getElementById('cfg-client-id').value.trim());
    showToast('Saved!');
  });

  el.querySelectorAll('[data-lpdf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const party = parties.find((p) => p.id === btn.dataset.lpdf);
      exportLedgerPDF(party, entries.filter((e) => e.party_id === party.id), calcPartyBalance(party));
    });
  });
  el.querySelectorAll('[data-lxlsx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const party = parties.find((p) => p.id === btn.dataset.lxlsx);
      exportLedgerExcel(party, entries.filter((e) => e.party_id === party.id), calcPartyBalance(party));
    });
  });
}

function render() {
  const el = document.getElementById('main-content');
  if (currentTab === 'dashboard') renderDashboard(el);
  else if (currentTab === 'sales') renderTradeForm(el, 'sale');
  else if (currentTab === 'purchases') renderTradeForm(el, 'purchase');
  else if (currentTab === 'payments') renderPayments(el);
  else if (currentTab === 'stock') renderStock(el);
  else if (currentTab === 'reports') renderReports(el);
  else if (currentTab === 'more') renderMore(el);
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

initTheme();
