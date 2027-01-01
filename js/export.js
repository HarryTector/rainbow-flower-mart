// Pro PDF & Excel Export + WhatsApp Share for Rainbow Flower Mart

function formatINR(num) {
  return 'Rs. ' + Number(num || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

async function shareFileOrDownload(blob, filename, phone = '', messageText = '') {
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

  if (messageText) {
    const cleanPhone = (phone || '').replace(/\D/g, '');
    const waPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
    window.open(`https://wa.me/${waPhone}?text=${encodeURIComponent(messageText)}`, '_blank');
  }
}

export async function exportBillPDF(entry, partyPhone = '') {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();

  doc.setFillColor(219, 39, 119);
  doc.rect(0, 0, 210, 28, 'F');
  doc.setFontSize(18);
  doc.setTextColor(255, 255, 255);
  doc.text('Rainbow Flower Mart', 14, 15);
  doc.setFontSize(10);
  doc.text('Wholesale Flower Merchants | INR (kg)', 14, 22);

  doc.setTextColor(30);
  doc.setFontSize(11);
  doc.text(`Bill No: ${entry.bill_no || entry.id.slice(-6).toUpperCase()}`, 14, 38);
  doc.text(`Date: ${entry.date}`, 150, 38);
  doc.text(`Party: ${entry.party_name || 'Cash Customer'}`, 14, 45);
  doc.text(`Type: ${entry.type.toUpperCase()} (${(entry.payment_mode || 'cash').toUpperCase()})`, 14, 52);

  const items = entry.items && entry.items.length
    ? entry.items
    : [{ flower_name: entry.flower_name || '-', weight_kg: entry.weight_kg || 0, rate_per_kg: entry.rate_per_kg || 0, total: entry.amount }];

  doc.autoTable({
    startY: 58,
    head: [['#', 'Flower Variety', 'Weight (kg)', 'Rate / kg', 'Amount (INR)']],
    body: items.map((it, i) => [
      i + 1,
      it.flower_name,
      `${it.weight_kg} kg`,
      formatINR(it.rate_per_kg),
      formatINR(it.total || (it.weight_kg * it.rate_per_kg))
    ]),
    theme: 'grid',
    headStyles: { fillColor: [219, 39, 119] }
  });

  let y = doc.lastAutoTable.finalY + 8;
  doc.setFontSize(10);
  if (entry.charges) { doc.text(`Packing/Transport Charges: ${formatINR(entry.charges)}`, 14, y); y += 6; }
  if (entry.discount) { doc.text(`Discount: -${formatINR(entry.discount)}`, 14, y); y += 6; }

  doc.setFontSize(12);
  doc.text(`Grand Total: ${formatINR(entry.amount)}`, 14, y); y += 7;
  if (entry.paid_amount !== undefined) {
    const bal = Math.max(0, Number(entry.amount) - Number(entry.paid_amount));
    doc.setFontSize(10);
    doc.text(`Paid: ${formatINR(entry.paid_amount)}   |   Balance (Udhar): ${formatINR(bal)}`, 14, y);
  }

  const blob = doc.output('blob');
  const msg = `Rainbow Flower Mart\nBill ${entry.bill_no || ''} (${entry.date})\nParty: ${entry.party_name || 'Cash'}\nTotal: ${formatINR(entry.amount)}`;
  await shareFileOrDownload(blob, `Bill_${entry.date}_${entry.party_name || 'Cash'}.pdf`, partyPhone, msg);
}

export async function exportBillExcel(entry, partyPhone = '') {
  const items = entry.items && entry.items.length
    ? entry.items
    : [{ flower_name: entry.flower_name || '-', weight_kg: entry.weight_kg || 0, rate_per_kg: entry.rate_per_kg || 0, total: entry.amount }];

  const rows = items.map((it) => ({
    Shop: 'Rainbow Flower Mart',
    Bill_No: entry.bill_no || '',
    Date: entry.date,
    Party: entry.party_name || 'Cash',
    Flower: it.flower_name,
    'Weight (kg)': Number(it.weight_kg || 0),
    'Rate/kg (INR)': Number(it.rate_per_kg || 0),
    'Item Total (INR)': Number(it.total || 0)
  }));
  rows.push({ Flower: 'GRAND TOTAL', 'Item Total (INR)': Number(entry.amount || 0) });

  const ws = window.XLSX.utils.json_to_sheet(rows);
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, 'Bill');
  const wbout = window.XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

  await shareFileOrDownload(blob, `Bill_${entry.date}_${entry.party_name || 'Cash'}.xlsx`, partyPhone, `Rainbow Flower Mart Bill: ${formatINR(entry.amount)}`);
}

export async function exportLedgerPDF(party, partyEntries, balance) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();

  doc.setFillColor(219, 39, 119);
  doc.rect(0, 0, 210, 24, 'F');
  doc.setFontSize(16);
  doc.setTextColor(255, 255, 255);
  doc.text('Rainbow Flower Mart — Ledger Statement', 14, 15);

  doc.setTextColor(0);
  doc.setFontSize(11);
  doc.text(`Party: ${party.name} (${party.type.toUpperCase()})`, 14, 34);
  doc.setFontSize(10);
  doc.text(`Phone: ${party.phone || '-'} | Generated: ${new Date().toLocaleDateString('en-IN')}`, 14, 41);

  const rows = partyEntries.map((e) => [
    e.date,
    e.type.replace('_', ' ').toUpperCase(),
    e.items ? e.items.map((i) => `${i.flower_name} (${i.weight_kg}kg)`).join(', ') : (e.flower_name || e.notes || '-'),
    (e.payment_mode || '').toUpperCase(),
    formatINR(e.amount)
  ]);

  doc.autoTable({
    startY: 47,
    head: [['Date', 'Type', 'Details', 'Mode', 'Amount (INR)']],
    body: rows,
    theme: 'grid',
    headStyles: { fillColor: [219, 39, 119] }
  });

  const finalY = doc.lastAutoTable.finalY + 10;
  doc.setFontSize(12);
  doc.text(`Net Pending Balance: ${formatINR(balance)}`, 14, finalY);

  const blob = doc.output('blob');
  const msg = `Rainbow Flower Mart\nLedger for ${party.name}\nPending Balance: ${formatINR(balance)}`;
  await shareFileOrDownload(blob, `Ledger_${party.name}.pdf`, party.phone, msg);
}

export async function exportLedgerExcel(party, partyEntries, balance) {
  const rows = partyEntries.map((e) => ({
    Date: e.date,
    Type: e.type,
    Details: e.items ? e.items.map((i) => `${i.flower_name} (${i.weight_kg}kg)`).join(', ') : (e.flower_name || e.notes || '-'),
    Mode: e.payment_mode || '',
    'Amount (INR)': Number(e.amount || 0)
  }));
  rows.push({ Date: 'TOTAL PENDING', 'Amount (INR)': Number(balance || 0) });

  const ws = window.XLSX.utils.json_to_sheet(rows);
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, 'Ledger');
  const wbout = window.XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

  await shareFileOrDownload(blob, `Ledger_${party.name}.xlsx`, party.phone, `Rainbow Flower Mart Ledger for ${party.name}: ${formatINR(balance)}`);
}
