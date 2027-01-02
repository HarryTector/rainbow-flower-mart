// Detailed PDF (with UPI QR) & Excel Exports + WhatsApp Direct Share

function formatINR(num) {
  return 'Rs. ' + Number(num || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function getItems(entry) {
  if (entry.items && entry.items.length) return entry.items;
  return [{
    flower_name: entry.flower_name || entry.notes || entry.type.toUpperCase(),
    weight_kg: Number(entry.weight_kg || 0),
    rate_per_kg: Number(entry.rate_per_kg || 0),
    total: Number(entry.amount || 0)
  }];
}

function makeUpiQrDataUrl(upiId, amount, billNo) {
  if (!upiId || !window.qrcode) return null;
  const upiUrl = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent('Rainbow Flower Mart')}&am=${Number(amount || 0).toFixed(2)}&cu=INR&tn=${encodeURIComponent('Bill ' + (billNo || ''))}`;
  const qr = window.qrcode(0, 'M');
  qr.addData(upiUrl);
  qr.make();
  return qr.createDataURL(4, 2);
}

async function shareFileOrDownload(blob, filename, phone = '', messageText = '') {
  const cleanPhone = (phone || '').replace(/\D/g, '');
  const waPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
  const file = new File([blob], filename, { type: blob.type });

  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename, text: messageText });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);

  if (waPhone || messageText) {
    window.open(`https://wa.me/${waPhone}?text=${encodeURIComponent(messageText)}`, '_blank');
  }
}

export async function exportBillPDF(entry, partyPhone = '', adminPhone = '', upiId = '') {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();

  doc.setFillColor(42, 19, 38);
  doc.rect(0, 0, 210, 28, 'F');
  doc.setFontSize(18);
  doc.setTextColor(217, 188, 133);
  doc.text('Rainbow Flower Mart', 14, 15);
  doc.setFontSize(10);
  doc.setTextColor(255, 255, 255);
  doc.text(adminPhone ? `Wholesale Flower Merchants | WhatsApp: +91 ${adminPhone}` : 'Wholesale Flower Merchants', 14, 22);

  doc.setTextColor(20);
  doc.setFontSize(11);
  doc.text(`Bill No: ${entry.bill_no || entry.id.slice(-6).toUpperCase()}`, 14, 38);
  doc.text(`Date: ${entry.date}`, 150, 38);
  doc.text(`Party: ${entry.party_name || 'Cash'}`, 14, 45);
  doc.text(`Type: ${entry.type.toUpperCase()} (${(entry.payment_mode || 'cash').toUpperCase()})`, 14, 52);

  const items = getItems(entry);
  doc.autoTable({
    startY: 58,
    head: [['#', 'Flower Variety', 'Weight (kg)', 'Rate / kg', 'Amount (INR)']],
    body: items.map((it, i) => [
      i + 1,
      it.flower_name,
      it.weight_kg ? `${it.weight_kg} kg` : '-',
      it.rate_per_kg ? formatINR(it.rate_per_kg) : '-',
      formatINR(it.total)
    ]),
    theme: 'grid',
    headStyles: { fillColor: [42, 19, 38], textColor: [217, 188, 133] }
  });

  const y = doc.lastAutoTable.finalY + 10;
  doc.setFontSize(12);
  doc.text(`Total Amount: ${formatINR(entry.amount)}`, 14, y);

  if (upiId && entry.type === 'sale') {
    const qrData = makeUpiQrDataUrl(upiId, entry.amount, entry.bill_no);
    if (qrData) {
      doc.setFontSize(9);
      doc.text(`Scan to Pay via UPI (${upiId})`, 14, y + 10);
      doc.addImage(qrData, 'GIF', 14, y + 13, 32, 32);
    }
  }

  const blob = doc.output('blob');
  const msg = `Rainbow Flower Mart\nBill ${entry.bill_no || ''} (${entry.date})\nParty: ${entry.party_name || 'Cash'}\nTotal: ${formatINR(entry.amount)}`;
  await shareFileOrDownload(blob, `Bill_${entry.date}_${entry.party_name || 'Cash'}.pdf`, partyPhone, msg);
}

export async function exportBillExcel(entry, partyPhone = '') {
  const rows = getItems(entry).map((it) => ({
    Shop: 'Rainbow Flower Mart',
    Bill_No: entry.bill_no || '',
    Date: entry.date,
    Party: entry.party_name || 'Cash',
    Flower: it.flower_name,
    'Weight (kg)': Number(it.weight_kg || 0),
    'Rate/kg (INR)': Number(it.rate_per_kg || 0),
    'Amount (INR)': Number(it.total || 0)
  }));
  rows.push({ Flower: 'GRAND TOTAL', 'Amount (INR)': Number(entry.amount || 0) });

  const ws = window.XLSX.utils.json_to_sheet(rows);
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, 'Bill');
  const wbout = window.XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

  await shareFileOrDownload(blob, `Bill_${entry.date}_${entry.party_name || 'Cash'}.xlsx`, partyPhone, `Rainbow Flower Mart Bill (${entry.date}): ${formatINR(entry.amount)}`);
}

export async function exportLedgerPDF(party, partyEntries, openingBal, closingBal, fromDate, toDate, adminPhone = '') {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();

  doc.setFillColor(42, 19, 38);
  doc.rect(0, 0, 210, 26, 'F');
  doc.setFontSize(16);
  doc.setTextColor(217, 188, 133);
  doc.text('Rainbow Flower Mart — Party Ledger', 14, 14);
  doc.setFontSize(9);
  doc.setTextColor(255, 255, 255);
  doc.text(adminPhone ? `Shop WhatsApp: +91 ${adminPhone}` : 'Wholesale Flower Merchants', 14, 21);

  doc.setTextColor(20);
  doc.setFontSize(11);
  doc.text(`Party: ${party.name} (${party.type.toUpperCase()})`, 14, 35);
  doc.setFontSize(9);
  doc.text(`Party WhatsApp: ${party.phone || '-'} | Period: ${fromDate || 'Start'} to ${toDate || 'Today'}`, 14, 41);
  doc.text(`Opening Balance: ${formatINR(openingBal)}`, 14, 47);

  const rows = [];
  partyEntries.forEach((e) => {
    getItems(e).forEach((it) => {
      rows.push([
        e.date,
        e.type.replace('_', ' ').toUpperCase(),
        it.flower_name,
        it.weight_kg ? `${it.weight_kg} kg` : '-',
        it.rate_per_kg ? formatINR(it.rate_per_kg) : '-',
        (e.payment_mode || '').toUpperCase(),
        formatINR(it.total)
      ]);
    });
  });

  doc.autoTable({
    startY: 53,
    head: [['Date', 'Type', 'Flower / Details', 'Weight', 'Rate/kg', 'Mode', 'Amount (INR)']],
    body: rows.length ? rows : [['-', '-', 'No entries in selected date range', '-', '-', '-', '-']],
    theme: 'grid',
    headStyles: { fillColor: [42, 19, 38], textColor: [217, 188, 133] },
    styles: { fontSize: 8 }
  });

  const y = doc.lastAutoTable.finalY + 10;
  doc.setFontSize(12);
  doc.text(`Closing Pending Balance: ${formatINR(closingBal)}`, 14, y);

  const blob = doc.output('blob');
  const msg = `Rainbow Flower Mart\nLedger Statement for ${party.name}\nPeriod: ${fromDate} to ${toDate}\nOpening: ${formatINR(openingBal)}\nClosing Balance: ${formatINR(closingBal)}`;
  await shareFileOrDownload(blob, `Ledger_${party.name}_${fromDate}_${toDate}.pdf`, party.phone, msg);
}

export async function exportLedgerExcel(party, partyEntries, openingBal, closingBal, fromDate, toDate) {
  const rows = [{ Date: 'OPENING BALANCE', 'Amount (INR)': Number(openingBal || 0) }];
  partyEntries.forEach((e) => {
    getItems(e).forEach((it) => {
      rows.push({
        Date: e.date,
        Type: e.type.toUpperCase(),
        Flower_or_Details: it.flower_name,
        'Weight (kg)': Number(it.weight_kg || 0),
        'Rate/kg (INR)': Number(it.rate_per_kg || 0),
        Mode: e.payment_mode || '',
        'Amount (INR)': Number(it.total || 0)
      });
    });
  });
  rows.push({ Date: 'CLOSING BALANCE', 'Amount (INR)': Number(closingBal || 0) });

  const ws = window.XLSX.utils.json_to_sheet(rows);
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, 'Party Ledger');
  const wbout = window.XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

  const msg = `Rainbow Flower Mart - Ledger for ${party.name} (${fromDate} to ${toDate}). Closing: ${formatINR(closingBal)}`;
  await shareFileOrDownload(blob, `Ledger_${party.name}_${fromDate}_${toDate}.xlsx`, party.phone, msg);
}

export async function exportOwnerOverviewPDF(summary, filteredEntries, fromDate, toDate, adminPhone = '') {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();

  doc.setFillColor(42, 19, 38);
  doc.rect(0, 0, 210, 28, 'F');
  doc.setFontSize(17);
  doc.setTextColor(217, 188, 133);
  doc.text('Rainbow Flower Mart — Owner Business Overview', 14, 15);
  doc.setFontSize(10);
  doc.setTextColor(255, 255, 255);
  doc.text(adminPhone ? `Period: ${fromDate} to ${toDate} | Admin: +91 ${adminPhone}` : `Period: ${fromDate} to ${toDate}`, 14, 22);

  doc.setTextColor(20);
  doc.autoTable({
    startY: 34,
    head: [['Metric', 'Amount (INR)']],
    body: [
      ['Total Sales', formatINR(summary.sales)],
      ['Total Purchases', formatINR(summary.purchases)],
      ['Total Expenses', formatINR(summary.expenses)],
      ['Net Profit (Sales - Purchase - Expense)', formatINR(summary.profit)],
      ['Buyer Udhar (To Receive)', formatINR(summary.buyerPending)],
      ['Supplier Udhar (To Pay)', formatINR(summary.supplierPending)]
    ],
    theme: 'grid',
    headStyles: { fillColor: [42, 19, 38], textColor: [217, 188, 133] }
  });

  const rows = [];
  filteredEntries.forEach((e) => {
    getItems(e).forEach((it) => {
      rows.push([
        e.date,
        e.party_name || e.type.toUpperCase(),
        e.type.toUpperCase(),
        it.flower_name,
        it.weight_kg ? `${it.weight_kg} kg` : '-',
        it.rate_per_kg ? formatINR(it.rate_per_kg) : '-',
        formatINR(it.total)
      ]);
    });
  });

  doc.autoTable({
    startY: doc.lastAutoTable.finalY + 10,
    head: [['Date', 'Party', 'Type', 'Flower / Item', 'Weight', 'Rate', 'Amount (INR)']],
    body: rows.length ? rows : [['-', '-', '-', 'No entries in this period', '-', '-', '-']],
    theme: 'grid',
    headStyles: { fillColor: [42, 19, 38], textColor: [217, 188, 133] },
    styles: { fontSize: 8 }
  });

  const blob = doc.output('blob');
  const msg = `Rainbow Flower Mart — Owner Overview (${fromDate} to ${toDate})\nSales: ${formatINR(summary.sales)}\nPurchases: ${formatINR(summary.purchases)}\nExpenses: ${formatINR(summary.expenses)}\nNet Profit: ${formatINR(summary.profit)}`;
  await shareFileOrDownload(blob, `Owner_Overview_${fromDate}_to_${toDate}.pdf`, adminPhone, msg);
}

export async function exportOwnerOverviewExcel(summary, filteredEntries, fromDate, toDate, adminPhone = '') {
  const summarySheet = window.XLSX.utils.json_to_sheet([
    { Metric: 'Period', Value: `${fromDate} to ${toDate}` },
    { Metric: 'Total Sales (INR)', Value: summary.sales },
    { Metric: 'Total Purchases (INR)', Value: summary.purchases },
    { Metric: 'Total Expenses (INR)', Value: summary.expenses },
    { Metric: 'Net Profit (INR)', Value: summary.profit },
    { Metric: 'Buyer Udhar Pending (INR)', Value: summary.buyerPending },
    { Metric: 'Supplier Udhar Pending (INR)', Value: summary.supplierPending }
  ]);

  const detailRows = [];
  filteredEntries.forEach((e) => {
    getItems(e).forEach((it) => {
      detailRows.push({
        Date: e.date,
        Party: e.party_name || e.type.toUpperCase(),
        Type: e.type.toUpperCase(),
        Flower_or_Item: it.flower_name,
        'Weight (kg)': Number(it.weight_kg || 0),
        'Rate/kg (INR)': Number(it.rate_per_kg || 0),
        Mode: e.payment_mode || '',
        'Amount (INR)': Number(it.total || 0)
      });
    });
  });

  const detailSheet = window.XLSX.utils.json_to_sheet(detailRows.length ? detailRows : [{ Date: 'No entries' }]);
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, summarySheet, 'Business Summary');
  window.XLSX.utils.book_append_sheet(wb, detailSheet, 'All Details');
  const wbout = window.XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

  const msg = `Rainbow Flower Mart — Owner Overview (${fromDate} to ${toDate}) | Profit: ${formatINR(summary.profit)}`;
  await shareFileOrDownload(blob, `Owner_Overview_${fromDate}_to_${toDate}.xlsx`, adminPhone, msg);
}
