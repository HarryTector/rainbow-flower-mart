// Pure calculation engine for Analysis Reports (Outstanding, Party Detail, Flower Summary, FIFO Ageing)

function getItems(entry) {
  if (entry.items && entry.items.length) return entry.items;
  return [{
    flower_name: entry.flower_name || entry.notes || entry.type.toUpperCase(),
    weight_kg: Number(entry.weight_kg || 0),
    rate_per_kg: Number(entry.rate_per_kg || 0),
    total: Number(entry.amount || 0)
  }];
}

function daysBetween(fromDateStr, toDateStr) {
  const [y1, m1, d1] = fromDateStr.split('-').map(Number);
  const [y2, m2, d2] = toDateStr.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.max(0, Math.floor((t2 - t1) / 86400000));
}

function entryDueDelta(partyType, e) {
  const amt = Number(e.amount || 0);
  if (partyType === 'buyer') {
    if (e.type === 'sale' && e.payment_mode === 'credit') return amt;
    if (e.type === 'payment_in') return -amt;
  } else {
    if (e.type === 'purchase' && e.payment_mode === 'credit') return amt;
    if (e.type === 'payment_out') return -amt;
  }
  if (e.type === 'adjustment') {
    return e.direction === 'decrease' ? -amt : amt;
  }
  return 0;
}

export function buildAnalysisReport({ parties, entries, fromDate, toDate, partyTypeFilter = 'both', partyIdFilter = 'all' }) {
  const activeParties = (parties || []).filter((p) => !p.deleted);
  const activeEntries = (entries || []).filter((e) => !e.deleted && e.date <= toDate);

  const selectedParties = activeParties.filter((p) => {
    if (partyTypeFilter === 'buyer' && p.type !== 'buyer') return false;
    if (partyTypeFilter === 'supplier' && p.type !== 'supplier') return false;
    if (partyIdFilter !== 'all' && p.id !== partyIdFilter) return false;
    return true;
  });

  const outstanding = [];
  const advances = [];
  const partyDetails = [];
  const ageing = [];
  const buyFlowers = new Map();
  const sellFlowers = new Map();

  let totalDebtors = 0;
  let totalCreditors = 0;

  for (const party of selectedParties) {
    const pEntriesAll = activeEntries
      .filter((e) => e.party_id === party.id)
      .sort((a, b) => a.date.localeCompare(b.date) || (a.updated_at || '').localeCompare(b.updated_at || ''));

    // 1. Opening Balance (everything before fromDate)
    let opening = Number(party.opening_balance || 0);
    for (const e of pEntriesAll) {
      if (e.date < fromDate) opening += entryDueDelta(party.type, e);
    }

    // 2. Period entries (fromDate .. toDate)
    const pPeriod = pEntriesAll.filter((e) => e.date >= fromDate && e.date <= toDate);
    let salesOrPurchases = 0;
    let receivedOrPaid = 0;
    let adjustments = 0;
    let lastPaymentDate = '';

    for (const e of pEntriesAll) {
      const isCashTrade = (e.type === 'sale' || e.type === 'purchase') && e.payment_mode !== 'credit';
      const isPay = (party.type === 'buyer' && e.type === 'payment_in') || (party.type === 'supplier' && e.type === 'payment_out');
      if (isPay || isCashTrade) {
        if (!lastPaymentDate || e.date > lastPaymentDate) lastPaymentDate = e.date;
      }
    }

    let running = opening;
    const detailRows = [];

    for (const e of pPeriod) {
      const amt = Number(e.amount || 0);
      const isTrade = (party.type === 'buyer' && e.type === 'sale') || (party.type === 'supplier' && e.type === 'purchase');
      const isPay = (party.type === 'buyer' && e.type === 'payment_in') || (party.type === 'supplier' && e.type === 'payment_out');

      let rowReceivedOrPaid = 0;
      if (isTrade) {
        salesOrPurchases += amt;
        if (e.payment_mode !== 'credit') {
          receivedOrPaid += amt;
          rowReceivedOrPaid = amt;
        }
      } else if (isPay) {
        receivedOrPaid += amt;
        rowReceivedOrPaid = amt;
      } else if (e.type === 'adjustment') {
        adjustments += e.direction === 'decrease' ? -amt : amt;
      }

      running += entryDueDelta(party.type, e);

      const items = getItems(e);
      items.forEach((it, idx) => {
        detailRows.push({
          partyId: party.id,
          partyName: party.name,
          partyType: party.type,
          date: e.date,
          billNo: e.bill_no || '-',
          flower: it.flower_name,
          kg: Number(it.weight_kg || 0),
          rate: Number(it.rate_per_kg || 0),
          amount: isTrade ? Number(it.total || 0) : (e.type === 'adjustment' ? (e.direction === 'decrease' ? -amt : amt) : 0),
          receivedOrPaid: idx === 0 ? rowReceivedOrPaid : 0, // Count payment once per bill
          mode: e.type === 'adjustment' ? (e.direction === 'decrease' ? 'Adj (-)' : 'Adj (+)') : (e.payment_mode === 'upi' ? 'UPI' : (e.payment_mode === 'credit' ? 'Udhar' : 'Cash')),
          reason: e.type === 'adjustment' ? (e.reason || '') : (e.notes || ''),
          runningBalance: idx === items.length - 1 ? running : null
        });

        // Flower Summary (Buy & Sell separate)
        if (isTrade && Number(it.weight_kg || 0) > 0) {
          const map = e.type === 'sale' ? sellFlowers : buyFlowers;
          const prev = map.get(it.flower_name) || { flower: it.flower_name, kg: 0, amount: 0, minRate: Infinity, maxRate: 0 };
          const r = Number(it.rate_per_kg || 0);
          prev.kg += Number(it.weight_kg || 0);
          prev.amount += Number(it.total || 0);
          if (r > 0) {
            prev.minRate = Math.min(prev.minRate, r);
            prev.maxRate = Math.max(prev.maxRate, r);
          }
          map.set(it.flower_name, prev);
        }
      });
    }

    const closing = opening + salesOrPurchases - receivedOrPaid + adjustments;

    if (closing > 0) {
      if (party.type === 'buyer') totalDebtors += closing;
      else totalCreditors += closing;
    }

    const outRow = {
      partyId: party.id,
      partyName: party.name,
      partyType: party.type === 'buyer' ? 'Customer' : 'Vendor',
      opening,
      salesOrPurchases,
      receivedOrPaid,
      adjustments,
      closing,
      lastPaymentDate: lastPaymentDate || '-'
    };

    if (closing < 0) {
      advances.push({ ...outRow, advanceAmount: Math.abs(closing) });
    }
    outstanding.push(outRow);

    if (detailRows.length > 0 || opening !== 0) {
      partyDetails.push({
        party: outRow,
        rows: detailRows
      });
    }

    // 4. FIFO Ageing as on toDate
    const charges = [];
    const initOpen = Number(party.opening_balance || 0);
    let reductions = 0;
    if (initOpen > 0) {
      charges.push({ date: party.opening_date || null, amount: initOpen });
    } else if (initOpen < 0) {
      reductions += Math.abs(initOpen);
    }

    for (const e of pEntriesAll) {
      const amt = Number(e.amount || 0);
      const isCreditTrade = (party.type === 'buyer' && e.type === 'sale' && e.payment_mode === 'credit') ||
                            (party.type === 'supplier' && e.type === 'purchase' && e.payment_mode === 'credit');
      const isPay = (party.type === 'buyer' && e.type === 'payment_in') || (party.type === 'supplier' && e.type === 'payment_out');
      if (isCreditTrade) charges.push({ date: e.date, amount: amt });
      else if (isPay) reductions += amt;
      else if (e.type === 'adjustment') {
        if (e.direction === 'decrease') reductions += amt;
        else charges.push({ date: e.date, amount: amt });
      }
    }

    // Oldest first: null (Date unknown) first, then ascending date
    charges.sort((a, b) => {
      if (!a.date && !b.date) return 0;
      if (!a.date) return -1;
      if (!b.date) return 1;
      return a.date.localeCompare(b.date);
    });

    let d0_7 = 0;
    let d8_30 = 0;
    let d30_plus = 0;
    let unknown = 0;

    for (const ch of charges) {
      let rem = ch.amount;
      if (reductions > 0) {
        const applied = Math.min(rem, reductions);
        rem -= applied;
        reductions -= applied;
      }
      if (rem > 0) {
        if (!ch.date) {
          unknown += rem;
        } else {
          const age = daysBetween(ch.date, toDate);
          if (age <= 7) d0_7 += rem;
          else if (age <= 30) d8_30 += rem;
          else d30_plus += rem;
        }
      }
    }

    ageing.push({
      partyName: party.name,
      partyType: party.type === 'buyer' ? 'Customer' : 'Vendor',
      d0_7,
      d8_30,
      d30_plus,
      unknown,
      totalDue: d0_7 + d8_30 + d30_plus + unknown
    });
  }

  outstanding.sort((a, b) => b.closing - a.closing);
  ageing.sort((a, b) => b.totalDue - a.totalDue);

  const mapToSummary = (m) => Array.from(m.values()).map((f) => ({
    flower: f.flower,
    kg: f.kg,
    avgRate: f.kg > 0 ? f.amount / f.kg : 0,
    minRate: f.minRate === Infinity ? 0 : f.minRate,
    maxRate: f.maxRate,
    amount: f.amount
  })).sort((a, b) => b.amount - a.amount);

  return {
    fromDate,
    toDate,
    isSingleParty: partyIdFilter !== 'all',
    outstanding,
    advances,
    totalDebtors,
    totalCreditors,
    partyDetails,
    flowerSummary: {
      sell: mapToSummary(sellFlowers),
      buy: mapToSummary(buyFlowers)
    },
    ageing
  };
}
