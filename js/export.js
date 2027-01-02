// PDF & Excel Exports (WhatsApp Share for Bills/Ledgers + Direct Download for Owner Analysis Reports)

function formatINR(num) {
  return 'Rs. ' + Number(num || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function getItems(entry) {
  if (entry.items && entry.items.length) return entry.items;
  return [{
    flower_name: entry.flower_name || entry.reason || entry.notes || entry.type.toUpperCase(),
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

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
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

  downloadBlob(blob, filename);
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
      const typeStr = e.type === 'adjustment'
        ? (e.direction === 'decrease' ? 'ADJ (-)' : 'ADJ (+)')
        : e.type.replace('_', ' ').toUpperCase();
      rows.push([
        e.date,
        typeStr,
        e.type === 'adjustment' ? (e.reason || 'Adjustment') : it.flower_name,
        it.weight_kg ? `${it.weight_kg} kg` : '-',
        it.rate_per_kg ? formatINR(it.rate_per_kg) : '-',
        (e.payment_mode || '-').toUpperCase(),
        formatINR(it.total)
      ]);
    });
  });

  doc.autoTable({
    startY: 53,
    head: [['Date', 'Type', 'Flower / Details', 'Weight', 'Rate/kg', 'Mode', 'Amount (INR)']],
    body: rows.length ? rows : [['-', '-', 'No entries in selected date range', '-', '-', '-', '-']],
    theme: 'grid',
    showHead: 'everyPage',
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
        Type: e.type === 'adjustment' ? (e.direction === 'decrease' ? 'ADJ (-)' : 'ADJ (+)') : e.type.toUpperCase(),
        Flower_or_Details: e.type === 'adjustment' ? (e.reason || 'Adjustment') : it.flower_name,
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

// Direct-download Owner Analysis Reports (NO WhatsApp share)
export function exportAnalysisPDF(report, adminPhone = '') {
  if (!window.jspdf) throw new Error('PDF library not loaded yet.');
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const filename = `RFM_Analysis_${report.fromDate}_to_${report.toDate}.pdf`;

  const drawHeader = () => {
    doc.setFillColor(42, 19, 38);
    doc.rect(0, 0, 210, 24, 'F');
    doc.setFontSize(15);
    doc.setTextColor(217, 188, 133);
    doc.text('Rainbow Flower Mart — Business Analysis', 14, 12);
    doc.setFontSize(9);
    doc.setTextColor(255, 255, 255);
    doc.text(`Period: ${report.fromDate} to ${report.toDate}${adminPhone ? ` | Admin: +91 ${adminPhone}` : ''}`, 14, 19);
  };

  drawHeader();
  let y = 32;

  // 1. Outstanding
  doc.setTextColor(42, 19, 38);
  doc.setFontSize(12);
  doc.text('1. Outstanding Summary', 14, y);
  doc.autoTable({
    startY: y + 3,
    head: [['Party', 'Type', 'Opening', 'Sales/Purch', 'Recd/Paid', 'Adj', 'Closing', 'Last Pay']],
    body: report.outstanding.map((r) => [
      r.partyName,
      r.partyType,
      r.opening.toFixed(2),
      r.salesOrPurchases.toFixed(2),
      r.receivedOrPaid.toFixed(2),
      r.adjustments.toFixed(2),
      r.closing.toFixed(2),
      r.lastPaymentDate
    ]),
    foot: [[
      'TOTALS',
      `Debtors: ${formatINR(report.totalDebtors)}`,
      '', '', '', '',
      `Creditors: ${formatINR(report.totalCreditors)}`,
      ''
    ]],
    theme: 'grid',
    showHead: 'everyPage',
    headStyles: { fillColor: [42, 19, 38], textColor: [217, 188, 133] },
    footStyles: { fillColor: [248, 245, 242], textColor: [42, 19, 38], fontStyle: 'bold' },
    styles: { fontSize: 7.5 },
    margin: { top: 28 }
  });

  if (report.advances.length > 0) {
    y = doc.lastAutoTable.finalY + 8;
    doc.setFontSize(11);
    doc.text('Advances (Overpaid)', 14, y);
    doc.autoTable({
      startY: y + 3,
      head: [['Party', 'Type', 'Advance Amount (INR)']],
      body: report.advances.map((a) => [a.partyName, a.partyType, formatINR(a.advanceAmount)]),
      theme: 'grid',
      showHead: 'everyPage',
      headStyles: { fillColor: [42, 19, 38], textColor: [217, 188, 133] },
      styles: { fontSize: 8 }
    });
  }

  // 2. Flower Summary
  y = doc.lastAutoTable.finalY + 10;
  doc.setFontSize(12);
  doc.text('2. Flower Summary (Sell & Buy Separate)', 14, y);
  const flowerRows = [
    ...report.flowerSummary.sell.map((f) => ['SELL', f.flower, f.kg.toFixed(2), f.avgRate.toFixed(2), f.minRate.toFixed(2), f.maxRate.toFixed(2), f.amount.toFixed(2)]),
    ...report.flowerSummary.buy.map((f) => ['BUY', f.flower, f.kg.toFixed(2), f.avgRate.toFixed(2), f.minRate.toFixed(2), f.maxRate.toFixed(2), f.amount.toFixed(2)])
  ];
  doc.autoTable({
    startY: y + 3,
    head: [['Side', 'Flower', 'Total kg', 'Avg Rate', 'Lowest', 'Highest', 'Total (INR)']],
    body: flowerRows.length ? flowerRows : [['-', 'No flower trades in period', '-', '-', '-', '-', '-']],
    theme: 'grid',
    showHead: 'everyPage',
    headStyles: { fillColor: [42, 19, 38], textColor: [217, 188, 133] },
    styles: { fontSize: 8 }
  });

  // 3. Ageing
  y = doc.lastAutoTable.finalY + 10;
  doc.setFontSize(12);
  doc.text(`3. Ageing as on ${report.toDate}`, 14, y);
  const ageTotals = report.ageing.reduce((acc, a) => ({
    d0_7: acc.d0_7 + a.d0_7,
    d8_30: acc.d8_30 + a.d8_30,
    d30_plus: acc.d30_plus + a.d30_plus,
    unknown: acc.unknown + a.unknown,
    totalDue: acc.totalDue + a.totalDue
  }), { d0_7: 0, d8_30: 0, d30_plus: 0, unknown: 0, totalDue: 0 });

  doc.autoTable({
    startY: y + 3,
    head: [['Party', 'Type', '0-7 Days', '8-30 Days', '>30 Days', 'Date Unknown', 'Total Due']],
    body: report.ageing.map((a) => [
      a.partyName, a.partyType, a.d0_7.toFixed(2), a.d8_30.toFixed(2), a.d30_plus.toFixed(2), a.unknown.toFixed(2), a.totalDue.toFixed(2)
    ]),
    foot: [[
      'TOTAL', '', ageTotals.d0_7.toFixed(2), ageTotals.d8_30.toFixed(2), ageTotals.d30_plus.toFixed(2), ageTotals.unknown.toFixed(2), ageTotals.totalDue.toFixed(2)
    ]],
    theme: 'grid',
    showHead: 'everyPage',
    headStyles: { fillColor: [42, 19, 38], textColor: [217, 188, 133] },
    footStyles: { fillColor: [248, 245, 242], textColor: [42, 19, 38], fontStyle: 'bold' },
    styles: { fontSize: 7.5 }
  });

  // 4. Party Details
  for (const pd of report.partyDetails) {
    y = doc.lastAutoTable.finalY + 10;
    if (y > 250) { doc.addPage(); y = 20; }
    doc.setFontSize(11);
    doc.setTextColor(42, 19, 38);
    doc.text(`Party Detail: ${pd.party.partyName} (Open: ${formatINR(pd.party.opening)} | Close: ${formatINR(pd.party.closing)})`, 14, y);
    doc.autoTable({
      startY: y + 3,
      head: [['Date', 'Bill', 'Flower', 'kg', 'Rate', 'Amount', 'Recd/Paid', 'Mode', 'Reason', 'Balance']],
      body: pd.rows.length ? pd.rows.map((r) => [
        r.date,
        r.billNo,
        r.flower,
        r.kg ? r.kg.toFixed(2) : '-',
        r.rate ? r.rate.toFixed(2) : '-',
        r.amount ? r.amount.toFixed(2) : '-',
        r.receivedOrPaid ? r.receivedOrPaid.toFixed(2) : '-',
        r.mode,
        r.reason || '-',
        r.runningBalance !== null ? r.runningBalance.toFixed(2) : ''
      ]) : [['-', '-', 'No entries in period', '-', '-', '-', '-', '-', '-', pd.party.closing.toFixed(2)]],
      theme: 'grid',
      showHead: 'everyPage',
      headStyles: { fillColor: [42, 19, 38], textColor: [217, 188, 133] },
      styles: { fontSize: 7 }
    });
  }

  // Page numbers
  const pageCount = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(110, 98, 107);
    doc.text(`Rainbow Flower Mart | Page ${i} of ${pageCount}`, 14, 290);
  }

  downloadBlob(doc.output('blob'), filename);
}

export function exportAnalysisExcel(report) {
  if (!window.XLSX) throw new Error('Excel library not loaded yet.');
  const filename = `RFM_Analysis_${report.fromDate}_to_${report.toDate}.xlsx`;

  const outRows = report.outstanding.map((r) => ({
    Party: r.partyName,
    Type: r.partyType,
    'Opening (INR)': Number(r.opening),
    'Sales/Purchases (INR)': Number(r.salesOrPurchases),
    'Received/Paid (INR)': Number(r.receivedOrPaid),
    'Adjustments (INR)': Number(r.adjustments),
    'Closing (INR)': Number(r.closing),
    'Last Payment Date': r.lastPaymentDate
  }));
  outRows.push({ Party: 'TOTAL DEBTORS', 'Closing (INR)': Number(report.totalDebtors) });
  outRows.push({ Party: 'TOTAL CREDITORS', 'Closing (INR)': Number(report.totalCreditors) });

  const detailRows = [];
  report.partyDetails.forEach((pd) => {
    pd.rows.forEach((r) => {
      detailRows.push({
        Party: r.partyName,
        Type: r.partyType === 'buyer' ? 'Customer' : 'Vendor',
        Date: r.date,
        'Bill No': r.billNo,
        Flower: r.flower,
        'Weight (kg)': Number(r.kg),
        'Rate (INR)': Number(r.rate),
        'Amount (INR)': Number(r.amount),
        'Received/Paid (INR)': Number(r.receivedOrPaid),
        Mode: r.mode,
        Reason: r.reason,
        'Running Balance (INR)': r.runningBalance !== null ? Number(r.runningBalance) : ''
      });
    });
  });

  const flowerRows = [
    ...report.flowerSummary.sell.map((f) => ({
      Side: 'SELL', Flower: f.flower, 'Total kg': Number(f.kg), 'Average Rate (INR)': Number(f.avgRate.toFixed(2)),
      'Lowest Rate (INR)': Number(f.minRate), 'Highest Rate (INR)': Number(f.maxRate), 'Total Amount (INR)': Number(f.amount)
    })),
    ...report.flowerSummary.buy.map((f) => ({
      Side: 'BUY', Flower: f.flower, 'Total kg': Number(f.kg), 'Average Rate (INR)': Number(f.avgRate.toFixed(2)),
      'Lowest Rate (INR)': Number(f.minRate), 'Highest Rate (INR)': Number(f.maxRate), 'Total Amount (INR)': Number(f.amount)
    }))
  ];

  const ageRows = report.ageing.map((a) => ({
    Party: a.partyName,
    Type: a.partyType,
    '0-7 Days (INR)': Number(a.d0_7),
    '8-30 Days (INR)': Number(a.d8_30),
    'Over 30 Days (INR)': Number(a.d30_plus),
    'Date Unknown (INR)': Number(a.unknown),
    'Total Due (INR)': Number(a.totalDue)
  }));

  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(outRows.length ? outRows : [{ Info: 'No data' }]), 'Outstanding');
  window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(detailRows.length ? detailRows : [{ Info: 'No data' }]), 'Party Detail');
  window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(flowerRows.length ? flowerRows : [{ Info: 'No data' }]), 'Flower Summary');
  window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(ageRows.length ? ageRows : [{ Info: 'No data' }]), 'Ageing');

  const wbout = window.XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  downloadBlob(blob, filename);
}
