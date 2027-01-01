// PDF & Excel Export + WhatsApp Share for Rainbow Flower Mart

function formatINR(num) {
  return 'Rs. ' + Number(num || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

async function shareFileOrDownload(blob, filename, phone = '', messageText = '') {
  const file = new File([blob], filename, { type: blob.type });

  // Mobile phones support sharing files directly to WhatsApp
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({
        files: [file],
        title: filename,
        text: messageText
      });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }

  // Fallback: Download file & open WhatsApp chat
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);

  if (messageText) {
    const cleanPhone = (phone || '').replace(/\D/g, '');
    const waPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
    const waUrl = `https://wa.me/${waPhone}?text=${encodeURIComponent(messageText)}`;
    window.open(waUrl, '_blank');
  }
}

export async function exportBillPDF(entry, partyPhone = '') {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();

  doc.setFontSize(18);
  doc.setTextColor(219, 39, 119);
  doc.text('Rainbow Flower Mart', 14, 18);

  doc.setFontSize(11);
  doc.setTextColor(60);
  doc.text(`Bill / Receipt (${entry.type.toUpperCase()})`, 14, 26);
  doc.text(`Date: ${entry.date}`, 14, 33);
  doc.text(`Party: ${entry.party_name || 'Cash Customer'}`, 14, 40);

  doc.autoTable({
    startY: 48,
    head: [['Flower / Item', 'Weight (kg)', 'Rate / kg', 'Mode', 'Amount (INR)']],
    body: [[
      entry.flower_name || '-',
      entry.weight_kg ? `${entry.weight_kg} kg` : '-',
      entry.rate_per_kg ? formatINR(entry.rate_per_kg) : '-',
      (entry.payment_mode || 'cash').toUpperCase(),
      formatINR(entry.amount)
    ]],
    theme: 'grid',
    headStyles: { fillColor: [219, 39, 119] }
  });

  const finalY = doc.lastAutoTable.finalY + 10;
  doc.setFontSize(12);
  doc.setTextColor(0);
  doc.text(`Total Amount: ${formatINR(entry.amount)}`, 14, finalY);
  if (entry.notes) {
    doc.setFontSize(10);
    doc.text(`Notes: ${entry.notes}`, 14, finalY + 8);
  }

  const blob = doc.output('blob');
  const msg = `Rainbow Flower Mart\nBill for ${entry.party_name || 'Customer'}\nDate: ${entry.date}\nItem: ${entry.flower_name || '-'} (${entry.weight_kg || 0} kg)\nTotal: ${formatINR(entry.amount)}`;
  await shareFileOrDownload(blob, `Bill_${entry.date}_${entry.party_name || 'Cash'}.pdf`, partyPhone, msg);
}

export async function exportBillExcel(entry, partyPhone = '') {
  const rows = [{
    Shop: 'Rainbow Flower Mart',
    Date: entry.date,
    Type: entry.type,
    Party: entry.party_name || 'Cash',
    Flower: entry.flower_name || '-',
    'Weight (kg)': Number(entry.weight_kg || 0),
    'Rate per kg (INR)': Number(entry.rate_per_kg || 0),
    'Payment Mode': entry.payment_mode || 'cash',
    'Total Amount (INR)': Number(entry.amount || 0),
    Notes: entry.notes || ''
  }];

  const ws = window.XLSX.utils.json_to_sheet(rows);
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, 'Bill');
  const wbout = window.XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

  const msg = `Rainbow Flower Mart - Bill (${entry.date}): ${formatINR(entry.amount)}`;
  await shareFileOrDownload(blob, `Bill_${entry.date}_${entry.party_name || 'Cash'}.xlsx`, partyPhone, msg);
}

export async function exportLedgerPDF(party, partyEntries, balance) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();

  doc.setFontSize(18);
  doc.setTextColor(219, 39, 119);
  doc.text('Rainbow Flower Mart', 14, 18);

  doc.setFontSize(12);
  doc.setTextColor(0);
  doc.text(`Ledger Statement: ${party.name} (${party.type.toUpperCase()})`, 14, 27);
  doc.setFontSize(10);
  doc.text(`Phone: ${party.phone || '-'} | Generated: ${new Date().toLocaleDateString('en-IN')}`, 14, 34);

  const rows = partyEntries.map((e) => [
    e.date,
    e.type.replace('_', ' ').toUpperCase(),
    e.flower_name || e.notes || '-',
    e.weight_kg ? `${e.weight_kg} kg` : '-',
    (e.payment_mode || '').toUpperCase(),
    formatINR(e.amount)
  ]);

  doc.autoTable({
    startY: 40,
    head: [['Date', 'Type', 'Details', 'Weight', 'Mode', 'Amount (INR)']],
    body: rows,
    theme: 'grid',
    headStyles: { fillColor: [219, 39, 119] }
  });

  const finalY = doc.lastAutoTable.finalY + 10;
  doc.setFontSize(12);
  doc.text(`Net Pending Balance: ${formatINR(balance)}`, 14, finalY);

  const blob = doc.output('blob');
  const msg = `Rainbow Flower Mart\nLedger Statement for ${party.name}\nPending Balance: ${formatINR(balance)}`;
  await shareFileOrDownload(blob, `Ledger_${party.name}.pdf`, party.phone, msg);
}

export async function exportLedgerExcel(party, partyEntries, balance) {
  const rows = partyEntries.map((e) => ({
    Date: e.date,
    Type: e.type,
    Flower_or_Details: e.flower_name || e.notes || '-',
    'Weight (kg)': Number(e.weight_kg || 0),
    'Rate (INR)': Number(e.rate_per_kg || 0),
    Mode: e.payment_mode || '',
    'Amount (INR)': Number(e.amount || 0)
  }));
  rows.push({ Date: 'TOTAL PENDING', 'Amount (INR)': Number(balance || 0) });

  const ws = window.XLSX.utils.json_to_sheet(rows);
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, 'Ledger');
  const wbout = window.XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

  const msg = `Rainbow Flower Mart - Ledger for ${party.name}. Pending: ${formatINR(balance)}`;
  await shareFileOrDownload(blob, `Ledger_${party.name}.xlsx`, party.phone, msg);
}
