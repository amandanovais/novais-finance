(function (root, factory) {
  if (typeof module !== 'undefined') module.exports = factory(require('./finance.js'), require('./storage.js'));
  else root.NovaisOperations = factory(root.NovaisFinance, root.NovaisStorage);
})(globalThis, (F, Store) => {
  const schema = 'novais-operations/1';
  const maxAmount = 100000000000;
  const fields = {
    createTransaction: ['desc', 'amountCents', 'date', 'category', 'owner', 'splitMe', 'status', 'budgetMonth', 'cycleId', 'kind'],
    editTransaction: ['transactionId', 'desc', 'amountCents', 'date', 'category', 'budgetMonth', 'cycleId'],
    confirmPayment: ['transactionId', 'date', 'cardId', 'invoiceKey'],
    confirmReceipt: ['transactionId', 'date'],
    createInstallment: ['cardId', 'desc', 'amountCents', 'date', 'category', 'owner', 'splitMe', 'installments'],
    reconcile: ['owner', 'targetCents', 'date', 'items'],
    transfer: ['owner', 'toOwner', 'desc', 'amountCents', 'date'],
    investmentMove: ['owner', 'investmentId', 'movement', 'desc', 'amountCents', 'date', 'reserveRepayment'],
    editInvestmentMove: ['movementId', 'amountCents', 'date', 'notes', 'asYield'],
    removeInvestmentMove: ['movementId'],
    createBudget: ['category', 'amountCents', 'period', 'thresholds'],
    createGoal: ['desc', 'amountCents', 'date', 'owner'],
    updatePlan: ['marginCents', 'weeklyCapCents', 'weeklyLivingCents', 'reserveCents', 'cycle']
  };
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const key = value => Store.safeId(value);
  const cashOwners = ['me', 'partner', 'joint'];
  const ownerIs = value => cashOwners.includes(value) || value === 'shared';
  const enabledOwner = (state, value) => value === 'me' || (value === 'joint' ? state.v2.joint?.enabled === true : state.partner.enabled);
  const cleanText = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 180 &&
    !/[<>\x00-\x1f]/.test(value);
  const money = (value, min = -maxAmount) => Number.isSafeInteger(value) && value >= min && value <= maxAmount;
  const subset = (value, permitted) => Store.isObject(value) && Object.keys(value).every(name => permitted.includes(name));
  const present = (item, name) => Object.hasOwn(item, name);
  const same = (a, b) => Store.same(Store.clean(a), Store.clean(b));
  const month = input => typeof input === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(input);
  const idFor = (operation, suffix = '') => 'v2_' + operation.id + suffix;
  const required = (data, k) => { assert(key(data[k]), 'Identificador inválido: ' + k); return data[k]; };
  const lifecycle = ['planned', 'realized'];
  const domain = ['transactions', 'cardPurchases', 'cardInvoicesPaid', 'investMovements', 'budgets', 'objectives'];
  const idFields = ['transactions', 'cardPurchases', 'investMovements', 'objectives'];
  const planFields = ['marginCents', 'weeklyCapCents', 'weeklyLivingCents', 'reserveCents', 'cycles', 'envelopes', 'reconciliations', 'trips'];

  function canonical(value) {
    if (value == null || typeof value !== 'object') return JSON.stringify(value);
    return '{' + Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([k, item]) => JSON.stringify(k) + ':' + canonical(item)).join(',') + '}';
  }
  async function revision(input) {
    const state = Store.decode(input);
    delete state.v2.history;
    delete state.v2.restoredHistory;
    delete state.streakRecord;
    delete state.streakRecordDate;
    const bytes = new TextEncoder().encode(canonical(Store.clean(state)));
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  }

  function investmentPair(state, { movementId, transactionId } = {}) {
    const transactions = state.transactions || [];
    const moves = state.investMovements || [];
    const investments = new Map((state.investments || []).map(asset=>[String(asset.id),asset]));
    const unique = rows => rows.length===1 ? rows[0] : null;
    const linked = new Set(transactions.filter(row=>row.investmentMoveId).map(row=>String(row.investmentMoveId)));
    const legacyMatch = (move, tx) => {
      const asset = investments.get(String(move.investmentId));
      if (!asset || !['aport','withdraw'].includes(move.type) || tx.investmentMoveId || tx.invoiceRef ||
        tx.transferId || tx.category!=='investimento' || tx.date!==move.date)
        return false;
      const labels = move.type==='withdraw' ? ['Resgate: '] : ['Aporte: ','Devolução à reserva: '];
      return labels.some(prefix=>tx.desc===prefix+asset.name) && F.cents(tx.amount)===(move.type==='withdraw'?1:-1)*F.cents(move.amount)
        && (tx.notes || '')===(move.notes || '');
    };
    let transaction = transactionId!=null ? unique(transactions.filter(row=>String(row.id)===String(transactionId))) : null;
    if (transactionId!=null && !transaction) return null;
    const requestedMove = movementId ?? transaction?.investmentMoveId;
    const movement = requestedMove!=null ? unique(moves.filter(row=>String(row.id)===String(requestedMove))) :
      transaction && unique(moves.filter(row=>!linked.has(String(row.id)) && legacyMatch(row,transaction)));
    if (!movement || movement.id==null || !['withdraw','aport','yield'].includes(movement.type)) return null;
    const links = transactions.filter(row=>row.investmentMoveId && String(row.investmentMoveId)===String(movement.id));
    const investment = investments.get(String(movement.investmentId));
    if (movement.type==='yield') return transaction || links.length ? null : { movement, transaction:null, investment };
    if (links.length) {
      if (links.length!==1 || (transaction && transaction!==links[0])) return null;
      transaction = links[0];
    } else {
      const candidate = unique(transactions.filter(row=>legacyMatch(movement,row)));
      if (!candidate || (transaction && transaction!==candidate) ||
        moves.filter(row=>!linked.has(String(row.id)) && legacyMatch(row,candidate)).length!==1) return null;
      transaction = candidate;
    }
    return transaction.id!=null ? { movement, transaction, investment } : null;
  }

  function prepare(input, file, { today, categories, currentRevision, now = Date.now() }) {
    Store.verifyTree(file);
    assert(subset(file, ['schema', 'exportId', 'baseRevision', 'batchId', 'operations']) && file.schema === schema,
      'Formato incompatível. Use ' + schema + '.');
    assert(key(file.batchId) && key(file.exportId), 'Identificador de arquivo ou exportação inválido.');
    assert(/^[a-f0-9]{64}$/.test(file.baseRevision || ''), 'Revisão de origem inválida.');
    const state = Store.decode(input);
    state.v2.history ||= [];
    const history = state.v2.history;
    const applied = [...history,...(state.v2.restoredHistory || [])];
    assert(!applied.some(row => row.id === file.batchId), 'Este arquivo já foi aplicado.');
    assert(file.baseRevision === currentRevision, 'Os dados mudaram após a exportação. Exporte um contexto atualizado.');
    assert(Array.isArray(file.operations) && file.operations.length > 0 && file.operations.length <= 100, 'Informe de 1 a 100 operações.');
    const original = Store.clone(state);
    const seen = new Set(applied.flatMap(row => row.operationIds || []));
    const summary = [];
    for (const op of file.operations) {
      assert(Store.isObject(op) && Object.hasOwn(fields, op.type) &&
        subset(op, ['id', 'type', ...fields[op.type]]) && key(op.id) && op.id.length <= 80, 'Operação inválida ou campos desconhecidos.');
      assert(!seen.has(op.id), 'Operação duplicada: ' + op.id);
      seen.add(op.id);
      const previous = summary.length;
      apply(state, op, { today, categories, now, summary });
      assert(summary.length > previous, 'A operação não produz alterações: ' + op.id);
    }
    const changes = makeChanges(original, state);
    assert(changes.length, 'Nenhuma alteração para aplicar.');
    state.v2.history.push({ id: file.batchId, exportId: file.exportId, operationIds: file.operations.map(op => op.id),
      at: new Date(now).toISOString(), label: summary.join(' · ').slice(0, 1000), changes: Store.clone(changes) });
    return { state, summary };
  }

  function apply(state, op, env) {
    const { today, categories, now, summary } = env;
    const messages = {
      createTransaction: 'Lançamento', createInstallment: 'Compra parcelada', transfer: 'Transferência'
    };
    if (present(op, 'owner')) assert(ownerIs(op.owner) && enabledOwner(state,op.owner), 'Titular indisponível.');
    if (present(op, 'splitMe')) assert(op.owner === 'shared' && Number.isInteger(op.splitMe) && op.splitMe >= 0 && op.splitMe <= 100, 'Divisão inválida.');
    if (present(op, 'date')) assert(F.validDate(op.date), 'Data inválida.');
    if (present(op, 'category')) assert(categories.includes(op.category), 'Categoria desconhecida: ' + op.category);
    if (present(op, 'desc')) assert(cleanText(op.desc), 'Descrição inválida.');
    if (present(op, 'amountCents')) assert(money(op.amountCents) && op.amountCents !== 0, 'Valor inválido em centavos.');
    if (present(op, 'budgetMonth')) assert(month(op.budgetMonth), 'Mês de orçamento inválido.');
    if (present(op, 'cycleId')) {
      const cycle = (state.v2.cycles || []).find(row => row.id === op.cycleId);
      assert(cycle && (!op.owner || (op.owner || 'me') === cycle.owner), 'Ciclo salarial desconhecido ou de outro titular.');
    }
    const owner = op.owner || 'me';
    const direction = op.amountCents < 0 ? 'expense' : 'income';
    const describe = (label, desc, amount, date) => summary.push([label, desc, amount == null ? '' : F.brl(amount), date].filter(Boolean).join(' · '));
    function transaction(desc, amount, kind, status, extra = {}, suffix = '') {
      assert(cleanText(desc) && money(amount) && amount !== 0 && F.validDate(op.date), 'Informe descrição, valor e data.');
      assert(status !== 'realized' || op.date <= today, 'Uma data futura deve estar prevista.');
      const row = { id: idFor(op, suffix), desc, amount: amount / 100, date: op.date, category: op.category || 'outros',
        recurrence: 'none', confirmed: status === 'realized', status, type: amount < 0 ? 'expense' : 'income',
        createdAt: now, owner, splitMe: op.splitMe, budgetMonth: op.budgetMonth, cycleId: op.cycleId, kind, ...extra };
      const duplicate = state.transactions.some(t => t.id === row.id || (!['invoice','transfer'].includes(kind) &&
        t.date === row.date && F.cents(t.amount) === amount && String(t.desc || '').trim().toLowerCase() === desc.trim().toLowerCase() &&
        (t.owner || 'me') === row.owner && F.kind(t) === kind));
      assert(!duplicate, 'Possível lançamento duplicado: ' + desc);
      state.transactions.push(row);
    }
    if (op.type === 'createTransaction') {
      const status = op.status || (op.date <= today ? 'realized' : 'planned');
      assert(lifecycle.includes(status) && (!op.kind || [direction, 'refund'].includes(op.kind)) &&
        (op.kind !== 'refund' || op.amountCents > 0) && op.category && op.category !== 'fatura', 'Tipo, categoria ou situação inválida.');
      transaction(op.desc, op.amountCents, op.kind || direction, status);
      describe(messages[op.type] + (status === 'planned' ? ' previsto' : ' realizado'), op.desc, op.amountCents, op.date);
    } else if (['editTransaction','confirmReceipt','confirmPayment'].includes(op.type) && !op.cardId) {
      const tx = state.transactions.find(row => String(row.id) === required(op, 'transactionId'));
      assert(tx, 'Lançamento não encontrado.');
      assert(!F.internal(tx) && F.kind(tx) !== 'invoice', 'Use o registro vinculado para editar faturas, transferências e investimentos.');
      const before = Store.clone(tx);
      if (op.type === 'editTransaction') {
        if (op.cycleId) assert(state.v2.cycles.find(c => c.id === op.cycleId)?.owner === (tx.owner || 'me'), 'O ciclo pertence a outro titular.');
        assert(!op.amountCents || Math.sign(op.amountCents) === Math.sign(tx.amount), 'Edição não pode inverter o sentido do lançamento.');
        assert(op.category !== 'fatura', 'Use o pagamento de fatura.');
        for (const field of ['desc','date','category','budgetMonth','cycleId']) if (present(op, field)) tx[field] = op[field];
        if (present(op, 'amountCents')) tx.amount = op.amountCents / 100;
        if (tx.date > today) { tx.status = 'planned'; tx.confirmed = false; }
      } else {
        assert(!F.realized(tx, today), 'Lançamento já confirmado.');
        const date = op.date || tx.date;
        assert(F.validDate(date) && date <= today, 'Informe uma data até hoje.');
        assert(op.type === 'confirmReceipt' ? tx.amount > 0 : tx.amount < 0, 'O lançamento tem o sentido incorreto.');
        Object.assign(tx, { date, confirmed: true, confirmedAt: now, status: 'realized' });
      }
      assert(!same(tx, before), 'O lançamento já está atualizado.');
      describe(op.type === 'editTransaction' ? 'Editar ' + before.desc + ' (' + F.brl(F.cents(before.amount)) + ' em ' + before.date + ')' : 'Confirmar',
        tx.desc + ' · ' + tx.category, F.cents(tx.amount), tx.date);
    } else if (op.type === 'confirmPayment') {
      const card = state.cards.find(row => String(row.id) === required(op, 'cardId'));
      assert(card && month(op.invoiceKey) && F.validDate(op.date) && op.date <= today, 'Cartão, fatura ou data inválida.');
      const rows = F.invoiceEntries(state).filter(row => row.cardId === card.id && row.invoiceKey === op.invoiceKey);
      assert(rows.length, 'Fatura inexistente ou já paga.');
      const invoice = { cardId: card.id, invoiceKey: op.invoiceKey, paidDate: op.date, paidAt: now };
      for (const row of rows) {
        const payer = row.owner === 'joint' || (row.owner === 'partner' && state.partner.enabled) ? row.owner : 'me';
        const suffix = '_' + row.owner;
        transaction(row.desc, F.cents(row.amount), 'invoice', 'realized',
          { owner: payer, category: 'fatura', invoiceRef: { cardId: card.id, invoiceKey: op.invoiceKey } }, suffix);
        const name = { me:'Me',partner:'Partner',joint:'Joint' }[row.owner];
        invoice['txId' + name] = idFor(op, suffix);
        invoice['amount' + name] = -row.amount;
      }
      state.cardInvoicesPaid.push(invoice);
      describe('Pagar fatura', card.name + ' · ' + op.invoiceKey, rows.reduce((sum, row) => sum + F.cents(row.amount), 0), op.date);
    } else if (op.type === 'createInstallment') {
      const card = state.cards.find(row => String(row.id) === required(op, 'cardId'));
      assert(card && !card.archived && cleanText(op.desc) && money(op.amountCents, 1) && op.category && op.category !== 'fatura' && F.validDate(op.date), 'Compra ou cartão inválido.');
      assert(Number.isInteger(op.installments) && op.installments >= 1 && op.installments <= 120 &&
        op.amountCents >= op.installments, 'Número de parcelas inválido.');
      assert(!state.cardPurchases.some(row => row.id === idFor(op) ||
        (row.cardId === card.id && row.date === op.date && F.cents(row.amount) === op.amountCents &&
          String(row.desc || '').trim().toLowerCase() === op.desc.trim().toLowerCase())), 'Possível compra de cartão duplicada.');
      for (let i = 1; i <= op.installments; i++) {
        const cycle = F.invoiceCycle(op.date,i,card.closingDay,card.dueDay);
        assert(!state.cardInvoicesPaid.some(row => row.cardId === card.id && row.invoiceKey === cycle.invoiceKey),
          'A compra cairia em uma fatura já paga. Revise a data.');
      }
      state.cardPurchases.push({ id: idFor(op), cardId: card.id, desc: op.desc, date: op.date, amount: op.amountCents / 100,
        category: op.category, installments: op.installments, owner, splitMe: op.splitMe, createdAt: now });
      describe(messages[op.type], op.desc + ' · ' + op.installments + '×', op.amountCents, op.date);
    } else if (op.type === 'transfer') {
      assert(owner !== 'shared' && cashOwners.includes(op.toOwner) && owner !== op.toOwner &&
        enabledOwner(state,op.toOwner) && money(op.amountCents, 1) && op.date <= today, 'Transferência inválida.');
      const desc = op.desc || 'Transferência entre contas';
      const duplicate = state.transactions.some(row => F.kind(row) === 'transfer' && row.date === op.date &&
        (row.owner || 'me') === owner && F.cents(row.amount) === -op.amountCents && row.desc === desc);
      assert(!duplicate, 'Possível transferência duplicada.');
      transaction(desc, -op.amountCents, 'transfer', 'realized', { transferId: idFor(op) }, '_out');
      transaction(desc, op.amountCents, 'transfer', 'realized', { transferId: idFor(op), owner: op.toOwner }, '_in');
      describe(messages[op.type], owner + ' → ' + op.toOwner, op.amountCents, op.date);
    } else if (op.type === 'investmentMove') {
      const investment = state.investments.find(row => String(row.id) === required(op, 'investmentId'));
      assert(investment && ['aport','withdraw','yield'].includes(op.movement) && owner !== 'shared' && money(op.amountCents, 1) &&
        F.validDate(op.date) && op.date <= today, 'Movimentação de investimento inválida.');
      const isAport = op.movement === 'aport';
      const isWithdraw = op.movement === 'withdraw';
      const reserve = F.isReserveInvestment(investment);
      assert(op.reserveRepayment == null || (typeof op.reserveRepayment === 'boolean' &&
        (!op.reserveRepayment || (isAport && reserve))), 'Devoluções precisam ser aportes a um investimento marcado como reserva.');
      const amount = isAport ? -op.amountCents : op.amountCents;
      const label = op.reserveRepayment ? 'Devolução à reserva' : isAport ? 'Aporte' : isWithdraw ? 'Resgate' : 'Rendimento aplicado';
      assert(!isWithdraw || !state.modoAperto || cleanText(op.desc), 'Informe o motivo do resgate no modo recuperação.');
      if (isAport || isWithdraw) transaction(label+': '+investment.name, amount, isAport ? 'contribution' : 'withdrawal', 'realized',
        { category: 'investimento', investmentMoveId: idFor(op), notes: op.desc }, '_cash');
      state.investMovements.push({ id: idFor(op), investmentId: investment.id, type: op.movement,
        owner, ...(reserve && isWithdraw ? { reserveWithdrawal:true } : {}),
        ...(op.reserveRepayment ? { reserveRepayment:true } : {}),
        date: op.date, amount: op.amountCents / 100, notes: op.desc, createdAt: now });
      describe(label, investment.name, amount, op.date);
    } else if (op.type === 'editInvestmentMove') {
      const pair = investmentPair(state,{movementId:required(op,'movementId')});
      assert(pair, 'Não encontrei um único lançamento do Extrato ligado a essa movimentação.');
      const { movement, transaction, investment } = pair;
      const { amountCents, date, notes } = op;
      assert(money(amountCents,1) && F.validDate(date) && date<=today, 'Informe um valor positivo e uma data até hoje.');
      assert(notes==null || typeof notes==='string' && notes.length<=160 && (!notes.trim() || cleanText(notes)),
        'Informe uma observação válida de até 160 caracteres.');
      assert(!present(op,'asYield') || op.asYield===true && movement.type==='aport' && transaction?.amount<0 && investment,
        'Selecione um aporte vinculado ao investimento para corrigir como rendimento.');
      const before = [F.brl(F.cents(movement.amount)),movement.date].join(' · ');
      const signed = movement.type==='withdraw' ? amountCents : -amountCents;
      const changes = { date, ...(present(op,'notes') ? { notes:notes?.trim() || '' } : {}) };
      const next = { ...movement, ...changes, amount:amountCents/100 };
      const linkedTransaction = transaction && !op.asYield ?
        { ...transaction, ...changes, amount:signed/100, investmentMoveId:movement.id } : null;
      if (op.asYield) {
        next.type='yield';
        delete next.reserveRepayment;
        delete next.reserveWithdrawal;
      }
      assert(!same(movement,next) || !same(transaction,linkedTransaction), 'A movimentação já está atualizada.');
      state.investMovements[state.investMovements.indexOf(movement)]=next;
      if (op.asYield) state.transactions.splice(state.transactions.indexOf(transaction),1);
      else if (transaction) Object.assign(transaction,linkedTransaction);
      describe((op.asYield ? 'Corrigir para rendimento aplicado · ' : 'Editar movimentação · ')+(investment?.name || transaction?.desc || 'Investimento'),
        before+' → '+F.brl(amountCents)+' · '+date+(present(op,'notes') ? ' · '+(changes.notes || 'Sem observação') : ''),null);
      if (op.asYield) summary.push('O rendimento fica no investimento. A saída de '+F.brl(-F.cents(transaction.amount))+
        ' sai do Extrato e o cálculo do valor a devolver será atualizado.');
    } else if (op.type === 'removeInvestmentMove') {
      const pair = investmentPair(state,{movementId:required(op,'movementId')});
      assert(pair, 'Não encontrei a movimentação e seu vínculo para excluir com segurança.');
      const { movement, transaction, investment } = pair;
      state.investMovements.splice(state.investMovements.indexOf(movement),1);
      if (transaction) state.transactions.splice(state.transactions.indexOf(transaction),1);
      describe('Excluir movimentação · '+(investment?.name || transaction?.desc || 'Investimento'),
        transaction ? 'O registro sai do investimento e do Extrato. Desfazer fica no histórico.' :
          'O registro sai do investimento. Desfazer fica no histórico.', F.cents(movement.amount), movement.date);
    } else if (op.type === 'createBudget') {
      assert(op.category && money(op.amountCents, 1) && ['monthly','weekly','cycle'].includes(op.period), 'Orçamento inválido.');
      const thresholds = op.thresholds || [50,75,90,100];
      assert(Array.isArray(thresholds) && thresholds.every(t => Number.isInteger(t) && t >= 1 && t <= 100), 'Alertas inválidos.');
      state.v2.envelopes ||= [];
      const id = op.category + '_' + op.period;
      const row = { id, category: op.category, period: op.period, amountCents: op.amountCents, thresholds };
      state.v2.envelopes = state.v2.envelopes.filter(value => value.id !== id).concat(row);
      if (op.period === 'monthly') state.budgets[op.category] = op.amountCents / 100;
      describe('Orçamento ' + op.period, op.category, op.amountCents);
    } else if (op.type === 'createGoal') {
      assert(cleanText(op.desc) && money(op.amountCents, 1), 'Meta inválida.');
      assert(!state.objectives.some(row => row.name === op.desc && F.cents(row.targetAmount) === op.amountCents),
        'Possível meta duplicada.');
      state.objectives.push({ id: idFor(op), name: op.desc, targetAmount: op.amountCents / 100, currentAmount: 0,
        monthlyAmount: 0, deadline: op.date || '', owner, color: '#7c4dff', emoji: '◎' });
      describe('Meta', op.desc, op.amountCents, op.date);
    } else if (op.type === 'updatePlan') {
      for (const field of ['marginCents','weeklyCapCents','weeklyLivingCents','reserveCents']) if (present(op, field)) {
        assert(money(op[field], 0), 'Limite de planejamento inválido.');
        state.v2[field] = op[field];
        describe({ marginCents:'Margem de segurança', weeklyCapCents:'Limite semanal', weeklyLivingCents:'Verba semanal do dia a dia', reserveCents:'Reserva mínima' }[field], '', op[field]);
      }
      if (op.cycle) {
        const c = op.cycle;
        assert(subset(c, ['id','name','owner','day','amountCents','estimate']) && key(c.id) && cleanText(c.name) &&
          cashOwners.includes(c.owner) && enabledOwner(state,c.owner) &&
          money(c.amountCents, 1) && Number.isInteger(c.day) && c.day >= 1 && c.day <= 31 &&
          typeof c.estimate === 'boolean', 'Ciclo salarial inválido.');
        state.v2.cycles = (state.v2.cycles || []).filter(row => row.id !== c.id).concat(c);
        describe('Ciclo · dia ' + c.day, c.name, c.amountCents);
      }
    } else if (op.type === 'reconcile') {
      assert(owner !== 'shared' && money(op.targetCents) && op.date === today &&
        Array.isArray(op.items) && op.items.length <= 30, 'Conciliação inválida.');
      const initial = F.ledger(state, today, today, { scope: owner }).current;
      for (const [i, item] of op.items.entries()) {
        assert(Store.isObject(item) && ['createTransaction','transfer','investmentMove'].includes(item.type) &&
          subset(item, ['type', ...fields[item.type]]) && (!item.date || (F.validDate(item.date) && item.date <= today)) &&
          (!item.owner || item.owner === owner) && (!item.status || item.status === 'realized') &&
          item.movement!=='yield', 'Movimentação inválida na conciliação.');
        apply(state, { ...item, id: op.id + '_' + i, owner, date: item.date || today, status: 'realized' }, env);
      }
      const final = F.ledger(state, today, today, { scope: owner }).current;
      const remaining = op.targetCents - final;
      assert(Math.abs(remaining) <= Math.abs(op.targetCents - initial) &&
        (!remaining || Math.sign(remaining) === Math.sign(op.targetCents - initial)), 'As movimentações ultrapassam a diferença.');
      state.v2.reconciliations = (state.v2.reconciliations || [])
        .map(row => row.owner === owner && !row.superseded ? { ...row, superseded: true } : row);
      state.v2.reconciliations.push({ id: idFor(op), owner, at: new Date(now).toISOString(),
        calculatedCents: initial, statedCents: op.targetCents, finalCents: final, remainingCents: remaining });
      describe('Saldo informado', 'Diferença inicial ' + F.brl(op.targetCents - initial) + ' · pendência ' + F.brl(remaining), op.targetCents);
    }
  }

  function makeChanges(before, after) {
    const changes = [];
    for (const field of [...domain, ...planFields]) {
      const section = planFields.includes(field) ? 'v2' : 'state';
      const old = (section === 'v2' ? before.v2 : before)[field];
      const next = (section === 'v2' ? after.v2 : after)[field];
      if (same(old, next)) continue;
      if (idFields.includes(field)) {
        const left = new Map(old.map(row => [String(row.id), row]));
        const right = new Map(next.map(row => [String(row.id), row]));
        for (const id of new Set([...left.keys(), ...right.keys()])) if (!same(left.get(id), right.get(id))) {
          changes.push({ section, field, id, before: left.get(id) || null, after: right.get(id) || null });
        }
      } else changes.push({ section, field, before: old ?? null, after: next ?? null });
    }
    return changes;
  }
  function undo(input, batchId, now = Date.now()) {
    const state = Store.decode(input);
    const record = (state.v2.history || []).find(row => row.id === batchId);
    assert(record && !record.undoneAt, 'Alteração indisponível para desfazer.');
    const externalLinks = [];
    for (const change of record.changes || []) {
      assert(domain.includes(change.field) || planFields.includes(change.field), 'Histórico inválido.');
      const target = change.section === 'v2' ? state.v2 : state;
      const current = target[change.field];
      if (change.id) {
        const index = current.findIndex(row => String(row.id) === change.id);
        assert(same(current[index], change.after), 'Um lançamento foi alterado depois. O histórico foi preservado.');
        if (change.before && index<0) current.push(Store.clone(change.before));
        else if (change.before) current[index] = Store.clone(change.before);
        else current.splice(index, 1);
        if (change.field === 'cardPurchases') externalLinks.push(change.after);
      } else {
        assert(same(current, change.after), 'Há alterações mais recentes neste grupo de dados.');
        if (change.before == null) delete target[change.field];
        else target[change.field] = Store.clone(change.before);
      }
    }
    for (const purchase of externalLinks) {
      const card = state.cards.find(row => row.id === purchase.cardId);
      const keys = card ? Array.from({ length: purchase.installments }, (_, i) =>
        F.invoiceCycle(purchase.date, i + 1, card.closingDay, card.dueDay).invoiceKey) : [];
      assert(!state.cardInvoicesPaid.some(row => row.cardId === purchase.cardId && keys.includes(row.invoiceKey)),
        'Uma fatura vinculada já foi paga.');
    }
    record.undoneAt = new Date(now).toISOString();
    return state;
  }

  return { schema, revision, prepare, undo, investmentPair };
});
