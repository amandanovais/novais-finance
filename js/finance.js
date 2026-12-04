/* Motor financeiro puro. Os registros legados continuam em reais. */
(function (root, factory) {
  const finance = factory();
  if (typeof module !== 'undefined') module.exports = finance;
  else root.NovaisFinance = finance;
})(globalThis, () => {
  const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const dayMs = 86400000;
  function cents(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return 0;
    const [mantissa, exponent = 0] = Math.abs(number).toString().split('e');
    const result = Math.round(Number(mantissa + 'e' + (+exponent + 2)));
    if (!Number.isSafeInteger(result)) throw new RangeError('Valor fora do intervalo monetário');
    return (number < 0 ? -result : result) || 0;
  }
  const brl = value => currency.format(value / 100);
  const iso = date => date.toISOString().slice(0, 10);
  const day = value => Date.parse(value + 'T00:00:00Z');
  const plusDays = (value, count) => iso(new Date(day(value) + count * dayMs));
  const daysBetween = (first, last) => (day(last) - day(first)) / dayMs;
  const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(day(value)) && iso(new Date(day(value))) === value;
  function plusMonths(date, months, nominal) {
    const [y, m, d] = date.split('-').map(Number);
    const last = new Date(Date.UTC(y, m + months, 0));
    last.setUTCDate(Math.min(nominal || d, last.getUTCDate()));
    return iso(last);
  }
  const monthEnd = date => plusMonths(date, 0, 31);
  function split(amount, owner, share) {
    if (owner === 'partner') return { me: 0, partner: amount };
    if (owner === 'joint') return { me: 0, partner: 0 };
    if (owner !== 'shared') return { me: amount, partner: 0 };
    const ratio = Number.isFinite(Number(share ?? 50)) ? Number(share ?? 50) : 50;
    const me = Math.sign(amount) * Math.round(Math.abs(amount) * Math.min(100, Math.max(0, ratio)) / 100);
    return { me, partner: amount - me };
  }
  function installment(amount, count, index) {
    const absolute = Math.abs(amount);
    return Math.sign(amount) * (Math.floor(absolute / count) + Number(index <= absolute % count));
  }
  function invoiceCycle(date, index, closingDay, dueDay) {
    const month = plusMonths(date, index - 1 + Number(Number(date.slice(-2)) > closingDay), 1);
    return {
      invoiceKey: month.slice(0, 7),
      dueDate: plusMonths(month, Number(dueDay <= closingDay), dueDay),
      installmentNumber: index
    };
  }
  function cardInstallments(state, card, openOnly = false) {
    const key = String(card.id);
    const paid = new Set((state.cardInvoicesPaid || []).filter(row => String(row.cardId) === key).map(row => row.invoiceKey));
    return (state.cardPurchases || []).filter(p => String(p.cardId) === key && validDate(p.date)).flatMap(p => {
      const count = Math.min(600, Math.max(1, Math.trunc(Number(p.installments) || 1)));
      return Array.from({ length: count }, (_, i) => {
        const cycle = invoiceCycle(p.date, i + 1, Number(card.closingDay) || 1, Number(card.dueDay) || 1);
        return { ...cycle, purchaseId: p.id, desc: p.desc, category: p.category, owner: p.owner || 'me',
          splitMe: p.splitMe, splitPartner: p.splitPartner, purchaseDate: p.date, totalInstallments: count,
          amountCents: installment(cents(p.amount), count, i + 1), paid: paid.has(cycle.invoiceKey) };
      }).filter(row => !openOnly || !row.paid);
    });
  }
  function invoiceEntries(state, cards = state.cards || []) {
    const linkedOutflows = new Map();
    const keyFor = (cardId, invoiceKey, owner) => JSON.stringify([String(cardId), invoiceKey, owner]);
    for (const row of state.transactions || []) {
      if (!row.invoiceRef || !validDate(row.date) || row.amount >= 0) continue;
      const parts = split(-cents(row.amount), row.owner, row.splitMe);
      if (row.owner === 'joint') parts.joint = -cents(row.amount);
      for (const [owner, amount] of Object.entries(parts)) {
        const key = keyFor(row.invoiceRef.cardId, row.invoiceRef.invoiceKey, owner);
        linkedOutflows.set(key, (linkedOutflows.get(key) || 0) + amount);
      }
    }
    return cards.flatMap(card => {
      const invoices = new Map();
      for (const entry of cardInstallments(state, card, true)) {
        const key = entry.invoiceKey;
        if (!invoices.has(key)) invoices.set(key, { date: entry.dueDate, me: 0, partner: 0, joint: 0 });
        const parts = split(entry.amountCents, entry.owner, entry.splitMe);
        invoices.get(key).me += parts.me;
        invoices.get(key).partner += parts.partner;
        if (entry.owner === 'joint') invoices.get(key).joint += entry.amountCents;
      }
      return [...invoices.entries()].flatMap(([key, value]) => ['me', 'partner', 'joint'].flatMap(owner => {
        const outstanding = value[owner] - (linkedOutflows.get(keyFor(card.id, key, owner)) || 0);
        if (outstanding <= 0) return [];
        return [{
          id: ['vf', card.id, key, owner].join('_'), desc: 'Fatura ' + card.name + ' (' + key + ')',
          date: value.date, amount: -outstanding / 100, category: 'fatura', kind: 'invoice',
          owner, confirmed: false, isVirtual: true, cardId: card.id, invoiceKey: key
        }];
      }));
    });
  }
  function agreements(state, includePayroll = false) {
    return (state.acordos || []).filter(a => validDate(a.startDate) && (includePayroll || !a.withheldInNetSalary))
      .flatMap(a => {
        const total = Math.min(600, Math.trunc(Number(a.totalInstallments) || 0));
        const paid = Math.max(0, Math.trunc(Number(a.paidInstallments) || 0));
        return Array.from({ length: Math.max(0, total - paid) }, (_, i) => {
          const n = paid + i + 1;
          return { id: 'vacordo_' + a.id + '_' + n, desc: a.name + ' (' + n + '/' + total + ')',
            date: plusMonths(a.startDate, n - 1), amount: -Math.abs(cents(a.installmentAmount)) / 100,
            category: 'outros', confirmed: false, owner: a.owner || 'me', isVirtualAcordo: true,
            acordoId: a.id, kind: 'agreement' };
        });
      });
  }
  function kind(row) {
    if (row.kind) return row.kind;
    if (row.invoiceRef || row.category === 'fatura') return 'invoice';
    if (row.investmentMoveId || (row.category === 'investimento' && /^(Aporte|Resgate): /.test(row.desc || '')))
      return row.amount < 0 ? 'contribution' : 'withdrawal';
    return row.amount < 0 ? 'expense' : 'income';
  }
  const internal = row => ['transfer', 'contribution', 'withdrawal'].includes(kind(row));
  const realized = (row, today) => row.date <= today && (row.status === 'realized' ||
    (!row.status && (row.confirmed === true || (row.confirmed == null && row.amount < 0))));
  function compare(a, b) {
    return a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0) || String(a.id).localeCompare(String(b.id));
  }
  const creditPrefix = /^cart[aã]o de cr[eé]dito\s+/i;
  const creditSuffix = /\s+(?:cc|cart[aã]o de cr[eé]dito)\.?$/i;
  const billingMonth = /\s+\(?(?:\d{4}-\d{2}|\d{2}\/\d{4})\)?$/;
  const cardNameKey = name => name.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
  function statementCardName(description) {
    return String(description || '').trim().replace(/\s+/g,' ').replace(billingMonth,'')
      .replace(/^(?:pagamento\s+(?:da\s+)?)?fatura(?:\s+(?:do|da|de))?(?:\s+|$)/i,'')
      .replace(/^cart[aã]o(?:\s+de\s+cr[eé]dito)?(?:\s+|$)/i,'')
      .replace(creditSuffix,'').replace(/\s+fatura$/i,'').trim();
  }
  function statementCardBills(state,today) {
    const groups = new Map();
    for (const row of state.transactions || []) {
      if (!(row.amount<0) || !validDate(row.date) || row.invoiceRef || internal(row)) continue;
      const description = String(row.desc || '').trim().replace(billingMonth,'');
      if (row.category!=='fatura' && kind(row)!=='invoice' &&
        !creditPrefix.test(description) && !creditSuffix.test(description)) continue;
      const name = statementCardName(description);
      const key = cardNameKey(name);
      if (!/\p{L}/u.test(key) || /^(?:fatura|pagamento|cartao(?: de credito)?|credito|cc)$/.test(key)) continue;
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(row);
    }
    const cards = new Map();
    for (const card of state.cards || []) {
      for (const name of [card.name,card.statementName]) {
        const key = cardNameKey(statementCardName(name));
        if (key && (!cards.has(key) || cards.get(key).archived)) cards.set(key,card);
      }
    }
    return [...groups].map(([key,rows])=>{
      rows.sort(compare);
      const pending = rows.find(row=>!realized(row,today));
      const entry = pending || rows.at(-1);
      return { key, name:statementCardName(entry.desc), entry, rows, pending:!!pending, card:cards.get(key) };
    }).sort((a,b)=>Number(!!a.card)-Number(!!b.card) || a.name.localeCompare(b.name,'pt-BR'));
  }
  function unit(row, scope) {
    const amount = cents(row.amount);
    if (scope === 'combined') return amount;
    if (scope === 'joint') return row.owner === 'joint' ? amount : 0;
    return split(amount, row.owner, row.splitMe)[scope];
  }
  function startBalance(state, scope) {
    const me = cents(state.initialBalance);
    const partner = cents(state.partner?.initialBalance);
    const joint = Number.isSafeInteger(state.v2?.joint?.initialBalanceCents) ? state.v2.joint.initialBalanceCents : 0;
    return scope === 'combined' ? me + partner + joint : scope === 'joint' ? joint : scope === 'partner' ? partner : me;
  }
  function monthlyDate(reference, offset, nominalDay, advanceWeekends = false) {
    const date = plusMonths(reference,offset,nominalDay);
    const weekday = new Date(day(date)).getUTCDay();
    return advanceWeekends && (weekday === 0 || weekday === 6) ?
      plusDays(date,weekday === 0 ? -2 : -1) : date;
  }

  function monthlyOccurrences(anchor, from, through, limit = 59) {
    const nominal = Number(anchor.nominalDay) || Number(anchor.date.slice(-2));
    const advance = anchor.amount > 0 && anchor.advanceWeekends === true;
    const result = [];
    for (let offset = 1; offset <= limit; offset++) {
      const month = plusMonths(anchor.date,offset,1).slice(0,7);
      const date = monthlyDate(anchor.date,offset,nominal,advance);
      if (date > through || (anchor.endDate && date > anchor.endDate)) break;
      if (date >= from) result.push({ date, recurrenceMonth:month });
    }
    return result;
  }

  const normalizedName = row => String(row.desc || '').trim().toLocaleLowerCase('pt-BR').replace(/\s+/g,' ');
  const monthOf = row => row.recurrenceMonth || row.budgetMonth || row.date.slice(0,7);
  function sameMonthlyReceipt(anchor, occurrence, row) {
    return row.id !== anchor.id && row.amount > 0 && !internal(row) && kind(row) !== 'refund' &&
      (row.owner || 'me') === (anchor.owner || 'me') && normalizedName(row) === normalizedName(anchor) &&
      monthOf(row) === occurrence.recurrenceMonth &&
      (!row.nominalDay || !anchor.nominalDay || row.nominalDay === anchor.nominalDay) &&
      Math.abs(daysBetween(occurrence.date,row.date)) <= 5;
  }

  function legacyMonthlyReceipts(state, today, until, transactions) {
    const anchors = new Map();
    for (const row of transactions) {
      // Versões anteriores só alteravam o rótulo Mensal na edição de um lançamento avulso.
      if (row.recurrence !== 'monthly' || row.groupId || row.amount <= 0 || internal(row) || kind(row)==='refund') continue;
      const key = JSON.stringify([row.owner || 'me',normalizedName(row),Number(row.nominalDay) || Number(row.date.slice(-2))]);
      anchors.set(key,row);
    }
    const existing = [...transactions,...(state.trash || []).filter(row => validDate(row.date))];
    return [...anchors.values()].flatMap(anchor => monthlyOccurrences(anchor,today,until,1200)
      .filter(occurrence => !existing.some(row => sameMonthlyReceipt(anchor,occurrence,row)))
      .map(occurrence => ({
        id:'monthly_' + anchor.id + '_' + occurrence.recurrenceMonth,
        desc:anchor.desc, amount:anchor.amount, category:anchor.category, owner:anchor.owner || 'me',
        splitMe:anchor.splitMe, splitPartner:anchor.splitPartner, cycleId:anchor.cycleId,
        nominalDay:Number(anchor.nominalDay) || Number(anchor.date.slice(-2)),
        ...occurrence, recurrence:'monthly', status:'planned', confirmed:false,
        estimated:true, recurrenceSourceId:anchor.id
      })));
  }

  function plannedOccurrence(anchor, id, occurrence) {
    return {
      id, groupId:anchor.groupId, desc:anchor.desc, amount:anchor.amount, type:anchor.type,
      category:anchor.category, owner:anchor.owner, splitMe:anchor.splitMe, splitPartner:anchor.splitPartner,
      notes:anchor.notes, impulsive:anchor.impulsive, createdAt:anchor.createdAt,
      cycleId:anchor.cycleId, nominalDay:anchor.nominalDay, ...occurrence, status:'planned', confirmed:false
    };
  }

  function monthlyPlannedRows(state, anchor, today, createId) {
    const through = monthEnd(plusMonths(anchor.date,59));
    const all = [...(state.transactions || []),...(state.trash || [])].filter(row => validDate(row.date));
    return monthlyOccurrences(anchor,today,through)
      .filter(occurrence => !all.some(row => (row.groupId && row.groupId === anchor.groupId &&
        monthOf(row) === occurrence.recurrenceMonth) || (anchor.amount > 0 && sameMonthlyReceipt(anchor,occurrence,row))))
      .map(occurrence => plannedOccurrence(anchor,createId(),{
        ...occurrence, recurrence:'monthly', advanceWeekends:anchor.advanceWeekends, endDate:anchor.endDate
      }));
  }

  function installmentPlannedRows(anchor,today,createId) {
    const rows = [];
    const nominal = anchor.nominalDay || Number(anchor.date.slice(-2));
    for (let i=anchor.instCurrent+1; i<=anchor.instTotal; i++) {
      const date = monthlyDate(anchor.date,i-anchor.instCurrent,nominal,anchor.amount>0 && [15,30,31].includes(nominal));
      if (date >= today) rows.push(plannedOccurrence(anchor,createId(),{
        date, recurrence:'installment', instCurrent:i, instTotal:anchor.instTotal
      }));
    }
    return rows;
  }
  function salaryEstimates(state, today, until, transactions) {
    const cycles = state.v2?.cycles || [];
    const schedules = cycles.filter(c => c.estimate).map(c => ({ ...c, nominal: c.day }));
    if (state.partner?.enabled && cents(state.partner.salaryAmount) > 0 &&
      !cycles.some(c => c.owner === 'partner')) {
      schedules.push({ id: 'legacy_partner', name: 'Salário da parceira', owner: 'partner',
        amountCents: cents(state.partner.salaryAmount), businessDay: 5 });
    }
    const rows = [];
    for (let month = today.slice(0, 7) + '-01'; month <= until; month = plusMonths(month, 1)) {
      for (const schedule of schedules) {
        let date = monthlyDate(month, 0, schedule.nominal || 1);
        if (schedule.businessDay) {
          let count = 0;
          while (true) {
            const weekday = new Date(day(date)).getUTCDay();
            if (weekday > 0 && weekday < 6 && ++count === schedule.businessDay) break;
            date = plusDays(date, 1);
          }
        }
        if (date < today || date > until) continue;
        const budgetMonth = month.slice(0, 7);
        const duplicate = transactions.some(row => {
          if ((row.budgetMonth || monthOf(row)) !== budgetMonth || row.amount <= 0 || internal(row) ||
            kind(row) === 'refund' || (row.owner || 'me') !== schedule.owner) return false;
          if (row.cycleId) return row.cycleId === schedule.id;
          const distance = Math.abs(daysBetween(date,row.date));
          if (row.nominalDay && schedule.nominal && row.nominalDay !== schedule.nominal) return false;
          const identifiedSalary = row.category === 'salario' || normalizedName(row) === normalizedName({desc:schedule.name});
          return distance <= 5 && (cents(row.amount) === schedule.amountCents ||
            (identifiedSalary && (row.date === date || row.nominalDay === schedule.nominal)));
        });
        if (!duplicate) rows.push({ id: 'salary_' + schedule.id + '_' + month, desc: schedule.name,
          date, amount: schedule.amountCents / 100, kind: 'income', category: 'salario', owner: schedule.owner,
          cycleId: schedule.id, budgetMonth, recurrence:'monthly', estimated: true, status: 'planned' });
      }
    }
    return rows;
  }
  function estimatedReceipts(state,today,until,recorded) {
    const recurring = legacyMonthlyReceipts(state,today,until,recorded);
    return [...recurring,...salaryEstimates(state,today,until,[...recorded,...recurring])];
  }
  function cashWindow({ current, today, entries }, through) {
    let end = current, lowest = current, lowestDate = today, outflow = 0, inflow = 0;
    for (const row of entries) {
      if (row.date > through) break;
      end = row.balance;
      if (end < lowest) { lowest = end; lowestDate = row.date; }
      if (row.amountCents < 0) outflow -= row.amountCents;
      else inflow += row.amountCents;
    }
    return { through, end, lowest, lowestDate, outflow, inflow, needed: Math.max(0, -lowest) };
  }
  const livingCategories = new Set(['alimentacao','restaurantes','delivery','transporte','lazer','compras']);
  const weekStart = date => plusDays(date,-((new Date(day(date)).getUTCDay()+6)%7));
  const weeklyLivingLimit = state => Number.isSafeInteger(state.v2?.weeklyLivingCents) ?
    Math.max(0,state.v2.weeklyLivingCents) : 0;
  function livingAmount(row, card) {
    if (!validDate(row.date) || !livingCategories.has(row.category)) return 0;
    if (card) return row.subscription ? 0 : unit(row,'me');
    if (!['expense','refund'].includes(kind(row)) || ['monthly','installment'].includes(row.recurrence)) return 0;
    return -unit(row,'me');
  }
  function livingSpending(state,today,recorded,excludePurchase) {
    const tripItems = (state.v2?.trips || []).flatMap(trip=>trip.items || []);
    const tripTransactions = new Set(tripItems.filter(row=>row.transactionId).map(row=>String(row.transactionId)));
    const tripPurchases = new Set(tripItems.filter(row=>row.purchaseId).map(row=>String(row.purchaseId)));
    const spent = new Map();
    const addSpend = (date,amount,posted) => {
      if (!amount) return;
      const week = weekStart(date);
      const bucket = spent.get(week) || { spent:0, planned:0 };
      bucket[posted?'spent':'planned'] += amount;
      spent.set(week,bucket);
    };
    for (const row of recorded) {
      if (!tripTransactions.has(String(row.id))) addSpend(row.date,livingAmount(row,false),realized(row,today));
    }
    const cardIds = new Set((state.cards || []).map(row=>String(row.id)));
    for (const row of state.cardPurchases || []) {
      if ((excludePurchase==null || String(row.id)!==String(excludePurchase)) &&
        cardIds.has(String(row.cardId)) && !tripPurchases.has(String(row.id))) {
        addSpend(row.date,livingAmount(row,true),row.date<=today);
      }
    }
    return spent;
  }
  function weeklyLiving(state,date,today,{draft,card=false,excludePurchase}={}) {
    const start = weekStart(date), end = plusDays(start,6);
    const limit = weeklyLivingLimit(state);
    const living = limit ? livingSpending(state,today,state.transactions || [],excludePurchase).get(start) : null;
    const rawSpent = living?.spent || 0;
    const total = rawSpent+(living?.planned || 0);
    const spent = Math.max(0,rawSpent);
    const used = Math.max(0,total);
    const linked = excludePurchase!=null && (state.v2?.trips || []).some(trip=>(trip.items || [])
      .some(row=>row.purchaseId && String(row.purchaseId)===String(excludePurchase)));
    const added = draft && !linked ? Math.max(0,livingAmount(draft,card)) : 0;
    const after = added ? Math.max(0,total+added) : used;
    return {start,end,limit,spent,planned:used-spent,left:Math.max(0,limit-used),over:Math.max(0,used-limit),
      added,afterLeft:Math.max(0,limit-after),afterOver:Math.max(0,after-limit)};
  }
  function livingProvisions(state,today,until,recorded) {
    const limit = weeklyLivingLimit(state);
    if (!limit || until<today) return [];
    const spending = livingSpending(state,today,recorded);

    const result = [];
    for (let week=weekStart(today); week<=until; week=plusDays(week,7)) {
      const bucket = spending.get(week);
      const amount = limit-Math.max(0,bucket ? bucket.spent+bucket.planned : 0);
      if (amount>0) result.push({id:'living_'+week,desc:'Verba semanal para o dia a dia',
        date:week<today?today:week, amount:-amount/100, owner:'me',kind:'living',category:'outros',
        status:'planned', isVirtualLiving:true});
    }
    return result;
  }

  function tripBudgetProvisions(state,trip,today) {
    if (trip.projectBudget!==true || !Number.isSafeInteger(trip.amountCents) || trip.amountCents<=0) return [];
    const date = validDate(trip.date) ? trip.date : null;
    const month = date ? date.slice(0,7) : trip.month;
    if (!month || !validDate(month+'-01')) return [];
    const purchases = new Map((state.cardPurchases || []).map(row=>[String(row.id),row]));
    const assigned = (trip.items||[]).reduce((total,item)=>{
      const purchase=purchases.get(String(item.purchaseId));
      return total+Math.max(0,purchase ? cents(purchase.amount) : Number(item.amountCents)||0);
    },0);
    const remainder = trip.amountCents-assigned;
    if (remainder<=0) return [];
    const length = Number.isInteger(trip.days) ? Math.min(90,Math.max(1,trip.days)) : 1;
    const first = date || month+'-01';
    const last = date ? plusDays(first,length-1) : monthEnd(first);
    if (last<today) return [];
    const start=first<today?today:first;
    const remainingDays = date ? daysBetween(start,last)+1 : 1;
    return Array.from({length:remainingDays},(_,i)=>({
      id:'travel_budget_'+trip.id+'_'+(date ? daysBetween(first,start)+i : month),
      desc:trip.name+' · dinheiro previsto para a viagem',
      date:plusDays(start,i),amount:-installment(remainder,remainingDays,i+1)/100,
      owner:trip.owner||'me',kind:'travel',category:'viagens',status:'planned',isVirtualTravel:true
    })).filter(row=>row.amount<0);
  }
  function ledger(state, today, until, { scope = 'me', moves = {}, extra = [], estimates = true } = {}) {
    const recorded = [...(state.transactions || []), ...extra].filter(row => validDate(row.date)).sort(compare);
    const actual = recorded.filter(row => realized(row, today));
    const opening = startBalance(state, scope);
    let balance = opening;
    const running = Object.create(null);
    for (const row of actual) {
      balance += unit(row, scope);
      running[row.id] = balance;
    }
    const current = balance;
    const travel = (state.v2?.trips || []).flatMap(trip => (trip.items || []).filter(item =>
      !item.paid && !item.purchaseId && !item.transactionId).map(item => ({
      id: 'trip_' + item.id, desc: trip.name + ' · ' + item.name, amount: -item.amountCents / 100,
      date: item.date, owner: trip.owner || 'me', kind: 'travel', status: 'planned', isVirtualTravel:true
    })));
    const travelBudget = (state.v2?.trips || []).flatMap(trip=>tripBudgetProvisions(state,trip,today));
    const living = livingProvisions(state,today,until,recorded);
    const optional = estimates ? estimatedReceipts(state,today,until,recorded) : [];
    const projectedRows = [...recorded.filter(row => !realized(row, today)), ...invoiceEntries(state),
      ...agreements(state), ...optional, ...travel, ...travelBudget, ...living]
      .filter(row => validDate(row.date))
      .map(row => {
        const scheduledDate = moves[row.id] || state.v2?.dueOverrides?.[row.id] || row.date;
        const date = row.amount < 0 && scheduledDate < today ? today : scheduledDate;
        return { ...row, originalDate:row.date, scheduledDate, date };
      })
      .filter(row => row.date >= today && row.date <= until);
    const future = projectedRows.map(row=>({ ...row, amountCents:unit(row,scope) })).filter(row=>row.amountCents)
      .sort((a, b) => a.date.localeCompare(b.date) ||
        Number(b.amountCents > 0) - Number(a.amountCents > 0) || compare(a, b));
    const entries = future.map(row => ({ ...row, balance: balance += row.amountCents }));
    const window = cashWindow({ current, today, entries }, until);
    const firstDeficit = current < 0 ? { date: today, balance: current } : entries.find(row => row.balance < 0);
    const lastDeficit = entries.findLastIndex(row => row.balance < 0);
    const recovery = firstDeficit && entries[lastDeficit + 1]?.balance >= 0 ? entries[lastDeficit + 1] : null;
    const nextIncome = entries.find(row => row.amountCents > 0 && !internal(row) && kind(row) !== 'refund');
    const margin = Math.max(0, Number(state.v2?.marginCents) || 0);
    const pendingBalance = (state.v2?.reconciliations || []).some(row => !row.superseded && row.remainingCents &&
      (row.owner === scope || scope === 'combined'));
    return { ...window, opening, current, today, running, actual, entries, projectedRows, estimatedReceipts:optional, firstDeficit, recovery, nextIncome,
      safe: pendingBalance ? 0 : Math.max(0, window.lowest - margin), margin, scope };
  }
  function closingBalances({ opening, today, actual, running, entries }, dates) {
    let balance = opening, postedIndex = 0, forecastIndex = 0, livingOutflow = 0;
    const closing = new Map();
    for (const date of [...new Set(dates)].sort()) {
      while (postedIndex < actual.length && actual[postedIndex].date <= date) {
        balance = running[actual[postedIndex++].id];
      }
      while (forecastIndex < entries.length && entries[forecastIndex].date <= date) {
        const row = entries[forecastIndex++];
        balance = row.balance;
        if (row.isVirtualLiving) livingOutflow -= row.amountCents;
      }
      closing.set(date, { balance, withoutLiving:balance+livingOutflow, projected: date > today || forecastIndex > 0 });
    }
    return closing;
  }
  function statementMonth(forecast,month) {
    const start = month + '-01', end = monthEnd(start), previous = plusDays(start,-1);
    const balances = closingBalances(forecast,[previous,end]);
    const actual = forecast.actual.filter(row=>row.date>=start && row.date<=end)
      .map(row=>({ ...row, amountCents:unit(row,forecast.scope), balance:forecast.running[row.id] }))
      .filter(row=>row.amountCents);
    const planned = forecast.entries.filter(row=>row.date>=start && row.date<=end);
    const totals = rows => rows.reduce((sum,row)=>({
      incoming:sum.incoming + Math.max(0,row.amountCents),
      outgoing:sum.outgoing + Math.max(0,-row.amountCents),
      count:sum.count+1
    }),{incoming:0,outgoing:0,count:0});
    const closing = balances.get(end);
    return { opening:balances.get(previous).balance, closing:closing.balance, closingWithoutLiving:closing.withoutLiving,
      projected:closing.projected, actual:totals(actual), planned:totals(planned.filter(row=>!row.isVirtualLiving)),
      rows:[...actual,...planned] };
  }
  function monthly(state, month, today, scope = 'me') {
    const totals = { income: 0, expense: 0, expected: 0, plannedExpense: 0 };
    for (const row of state.transactions || []) {
      if (!validDate(row.date) || (row.budgetMonth || row.date.slice(0, 7)) !== month || internal(row)) continue;
      const amount = unit(row, scope);
      if (amount > 0 && kind(row) !== 'refund') totals[realized(row, today) ? 'income' : 'expected'] += amount;
      else totals[realized(row, today) ? 'expense' : 'plannedExpense'] += amount;
    }
    const through = monthEnd(month + '-01');
    if (through >= today) {
      const recorded = (state.transactions || []).filter(row=>validDate(row.date)).sort(compare);
      totals.expected += estimatedReceipts(state,today,through,recorded)
        .filter(row=>(row.budgetMonth || monthOf(row))===month).reduce((sum,row)=>sum+unit(row,scope),0);
    }
    return totals;
  }
  function categorySpend(state, category, from, until, today, scope = 'me', { realizedOnly = false } = {}) {
    const direct = (state.transactions || []).filter(row => (row.amount < 0 || kind(row) === 'refund') && row.date >= from && row.date <= until &&
      row.category === category && kind(row) !== 'invoice' && !internal(row) && (!realizedOnly || realized(row,today)))
      .reduce((sum, row) => sum - unit(row, scope), 0);
    const credit = (state.cardPurchases || []).filter(row => row.category === category && row.date >= from &&
      row.date <= until && row.date <= today).reduce((sum, row) => sum + unit(row, scope), 0);
    return direct + credit;
  }
  function noSpendDays(state, today, scope = 'me') {
    const actual = (state.transactions || []).filter(row => validDate(row.date) && realized(row, today) && unit(row, scope));
    const credit = (state.cardPurchases || []).filter(row => validDate(row.date) && row.date <= today && unit(row, scope) > 0);
    const observed = [...actual, ...credit].map(row => row.date).sort();
    if (!observed.length) return 0;
    const spending = [...actual.filter(row => row.amount < 0 && !internal(row) && kind(row) !== 'invoice'), ...credit]
      .map(row => row.date).sort().at(-1);
    return spending ? daysBetween(spending, today) : daysBetween(observed[0], today) + 1;
  }
  function investmentAmount(state, asset, date) {
    if (validDate(asset.startDate) && asset.startDate > date) return 0;
    return Math.max(0, (state.investMovements || []).filter(row => row.investmentId === asset.id &&
      validDate(row.date) && row.date <= date).reduce((sum,row) =>
      sum + (row.type === 'withdraw' ? -1 : 1) * cents(row.amount), cents(asset.amount)));
  }
  const isReserveInvestment = asset => asset && (asset.isReserve === true || ['reserva','emergencia'].includes(asset.type));
  function reservePlan(state, today, through, cash = ledger(state,today,through), { single=false } = {}) {
    const assets = state.investments || [];
    const active = assets.filter(asset => isReserveInvestment(asset) && (asset.owner || 'me') === 'me');
    const activeIds = new Set(active.map(asset=>String(asset.id)));
    const assetById = new Map(assets.map(asset => [String(asset.id),asset]));
    const linked = new Map((state.transactions || []).filter(row => row.investmentMoveId)
      .map(row => [String(row.investmentMoveId),row]));
    const moves = (state.investMovements || []).filter(row => validDate(row.date) && cents(row.amount) > 0 &&
      (row.owner || linked.get(String(row.id))?.owner || 'me') === 'me' &&
      (row.reserveWithdrawal === true || row.reserveRepayment === true || isReserveInvestment(assetById.get(String(row.investmentId)))))
      .sort(compare);
    let debt = 0;
    function applyMovement(row) {
      const amount = cents(row.amount);
      const withdrawn = row.type === 'withdraw' ? amount : 0;
      const repaid = row.type === 'aport' && row.reserveRepayment === true ? Math.min(debt, amount) : 0;
      debt += withdrawn - repaid;
      return { ...row, withdrawn, repaid, debt };
    }
    const history = moves.filter(row => row.date <= today).map(applyMovement);
    const pending = debt;
    const reserve = active.reduce((sum,asset) => sum + investmentAmount(state,asset,today),0);
    const floor = Math.max(0, Number(state.v2?.reserveCents) || 0);
    const scheduled = new Map();
    const upcoming = moves.filter(row => row.date > today && row.date <= through);
    const reserveChange = row => activeIds.has(String(row.investmentId)) ? cents(row.amount)*(row.type==='withdraw' ? -1 : 1) : 0;
    let scheduledRepayments = 0;
    for (const row of upcoming) {
      if (!scheduled.has(row.date)) scheduled.set(row.date,[]);
      scheduled.get(row.date).push(row);
      if (row.type==='aport' && row.reserveRepayment) scheduledRepayments += cents(row.amount);
    }

    const dates = Array.from({ length:daysBetween(today,through)+1 }, (_,i) => plusDays(today,i));
    const balances = closingBalances(cash,dates);
    const drawDate = single && cash.needed ? cash.firstDeficit.date : null;
    const latestWithdrawal = single ? [...history,...upcoming].findLast(row=>row.type==='withdraw')?.date : null;
    const lastDraw = [drawDate,latestWithdrawal].filter(Boolean).sort().at(-1);
    const repayFrom = lastDraw ? plusDays(monthEnd(lastDraw),1) : today;
    let singleAvailable = 0;
    if (drawDate) {
      let projectedReserve = reserve, minimumReserve = Infinity;
      for (const date of dates) {
        for (const row of scheduled.get(date) || []) projectedReserve += reserveChange(row);
        if (date>=drawDate) minimumReserve = Math.min(minimumReserve,projectedReserve);
      }
      singleAvailable = Math.max(0,minimumReserve-floor);
    }
    const minimumAhead = new Map();
    let minimum = Infinity;
    for (const date of dates.toReversed()) {
      minimum = Math.min(minimum,balances.get(date).balance);
      minimumAhead.set(date,minimum);
    }
    const reconciliationPending = (state.v2?.reconciliations || []).some(row =>
      row.owner === 'me' && !row.superseded && row.remainingCents);
    let remainingReserve = reserve, adjustment = 0, withdrawn = 0, repaid = 0, uncovered = 0, previousGap = 0;
    const steps = [];
    for (const date of dates) {
      for (const row of scheduled.get(date) || []) {
        applyMovement(row);
        if (row.type==='aport' && row.reserveRepayment) scheduledRepayments -= cents(row.amount);
        remainingReserve += reserveChange(row);
      }
      const balance = balances.get(date).balance;
      const low = date === today ? Math.min(cash.current,balance) : balance;
      const need = Math.max(0,-(low+adjustment));
      const available = Math.max(0, remainingReserve-floor);
      const draw = single ? (date===drawDate ? Math.min(cash.needed,singleAvailable) : 0) : Math.min(need,available);
      const gap = Math.max(0,need-draw);
      if (need || draw) {
        adjustment += draw;
        remainingReserve -= draw;
        debt += draw;
        withdrawn += draw;
        uncovered = Math.max(uncovered,gap);
        if (draw || gap > previousGap) steps.push({ date, type:'withdraw', amount:draw, uncovered:gap, debt });
      } else if (debt && !reconciliationPending && date>=repayFrom) {
        const spare = Math.max(0,minimumAhead.get(date)+adjustment-cash.margin);
        const back = Math.min(Math.max(0,debt-scheduledRepayments),spare);
        if (back) {
          adjustment -= back;
          remainingReserve += back;
          debt -= back;
          repaid += back;
          steps.push({date,type:'repay',amount:back,debt});
        }
      }
      previousGap = gap;
    }
    return { reserve, floor, available:Math.max(0,reserve-floor), pending, withdrawn, repaid,
      uncovered, remaining:debt, history, steps, reconciliationPending,
      drawDate, needed:cash.needed, lowestDate:cash.lowestDate, repayFrom,
      scheduledWithdrawals:upcoming.filter(row=>row.type==='withdraw').length,
      tripBudget:-cash.entries.filter(row=>row.isVirtualTravel).reduce((sum,row)=>sum+row.amountCents,0) };
  }
  function cashAfterReserve(cash, steps) {
    const dates = Array.from({ length:daysBetween(cash.today,cash.through)+1 }, (_,i) => plusDays(cash.today,i));
    const closings = closingBalances(cash,dates);
    let adjustment = 0, next = 0;
    return new Map(dates.map(date => {
      while (next<steps.length && steps[next].date<=date) {
        const { type, amount } = steps[next++];
        adjustment += type==='repay' ? -amount : amount;
      }
      return [date,closings.get(date).balance+adjustment];
    }));
  }
  function cardLimitAvailable(card, openInstallments) {
    const used = Math.max(0,openInstallments.reduce((sum,row)=>sum+row.amountCents,0));
    const bank = Math.max(0,cents(card.limit)-used);
    const personal = card.personalLimit == null ? null : Math.max(0,cents(card.personalLimit)-used);
    return { bank, personal };
  }
  function cardPaymentDate(state,today,card,cycle) {
    const id = ['vf',card.id,cycle.invoiceKey,'me'].join('_');
    const override = state.v2?.dueOverrides?.[id];
    return validDate(override) ? (override<today ? today : override) : cycle.dueDate;
  }
  function cardBuyingPower(state, today, through, cash = ledger(state,today,through)) {
    const active = (state.cards || []).filter(card=>!card.archived);
    if (!active.length) return { max:null, cards:[], reason:null };

    const plan = reservePlan(state,today,through,cash);
    const reason = plan.reconciliationPending ? 'reconciliation' : plan.uncovered ? 'deficit' : null;
    const minimumAhead = cashAfterReserve(cash,plan.steps);
    let lowest = Infinity;
    for (const date of [...minimumAhead.keys()].reverse()) {
      lowest = Math.min(lowest,minimumAhead.get(date));
      minimumAhead.set(date,lowest);
    }
    const cards = active.map(card=>{
      const installments = cardInstallments(state,card,true);
      const { bank, personal } = cardLimitAvailable(card,installments);
      const cycle = invoiceCycle(today,1,Number(card.closingDay)||1,Number(card.dueDay)||1);
      const paid = (state.cardInvoicesPaid || []).some(row=>String(row.cardId)===String(card.id) && row.invoiceKey===cycle.invoiceKey);
      const dueDate = cardPaymentDate(state,today,card,cycle);
      const available = reason || paid ? 0 : Math.max(0,(minimumAhead.get(dueDate) ?? 0)-cash.margin);
      const max = card.owner==='partner' ? null : Math.min(bank,personal ?? bank,available);
      return { card, installments, dueDate, paid, bank, max };
    });
    const amounts = cards.map(row=>row.max).filter(amount=>amount!=null);
    return { max:amounts.length ? Math.max(...amounts) : null, cards, reason };
  }
  function wealthHistory(state, today, scope = 'me', count = 6) {
    return Array.from({length:count},(_,i) => {
      const end = i === count - 1 ? today : monthEnd(plusMonths(today,i-count+1));
      const actual = (state.transactions || []).filter(row => validDate(row.date) && realized(row,end));
      const bank = actual.reduce((sum,row) => sum + unit(row,scope),startBalance(state,scope));
      const invested = (state.investments || []).filter(row => scope === 'combined' || (row.owner || 'me') === scope)
        .reduce((sum,row) => sum + investmentAmount(state,row,end),0);
      return { month:end.slice(0,7), bank, invested, gross:bank+invested };
    });
  }
  function months(state, today, options = {}) {
    const start = today.slice(0, 7) + '-01';
    const forecast = ledger(state, today, monthEnd(plusMonths(start, 11)), options);
    let balance = forecast.current;
    return Array.from({ length: 12 }, (_, index) => {
      const month = plusMonths(start, index).slice(0, 7);
      const entries = forecast.entries.filter(row => row.date.startsWith(month));
      const opening = balance;
      for (const row of entries) balance = row.balance;
      return { month, opening, end: balance, lowest: Math.min(opening, ...entries.map(row => row.balance)),
        income: entries.filter(row => row.amountCents > 0 && !internal(row) && kind(row) !== 'refund').reduce((sum, row) => sum + row.amountCents, 0),
        outflow: -entries.filter(row => row.amountCents < 0).reduce((sum, row) => sum + row.amountCents, 0),
        debt: -entries.filter(row => ['invoice', 'agreement'].includes(kind(row))).reduce((sum, row) => sum + row.amountCents, 0),
        estimated: entries.filter(row => row.estimated).reduce((sum, row) => sum + row.amountCents, 0) };
    });
  }
  return { cents, brl, validDate, monthlyDate, monthlyPlannedRows, installmentPlannedRows, plusDays, plusMonths, monthEnd, daysBetween, split, installment, invoiceCycle,
    cardInstallments, invoiceEntries, statementCardBills, agreements, kind, internal, realized, compare, unit, startBalance, ledger,
    cashWindow, closingBalances, statementMonth, weeklyLiving, weeklyLivingLimit, tripBudgetProvisions, monthly, categorySpend, noSpendDays, investmentAmount, isReserveInvestment, reservePlan,
    cashAfterReserve, cardLimitAvailable, cardPaymentDate, cardBuyingPower, wealthHistory, months };
});
