const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../js/finance.js');

const today = '2026-01-01';
const tx = (id, date, amount, fields) => ({ id, date, amount, ...fields });

test('centavos, sinal negativo e divisão sem perda', () => {
  assert.equal(F.cents(1.005), 101);
  assert.equal(F.cents(-1.005), -101);
  assert.match(F.brl(-123456), /^-R\$\s1\.234,56$/);
  assert.deepEqual(F.split(-101, 'shared', 50), { me: -51, partner: -50 });
});

test('saldo real, despesas atrasadas, ordem cronológica e recuperação', () => {
  const forecast = F.ledger({ initialBalance: 100, v2: { marginCents: 2000 }, transactions: [
    tx('a', '2025-12-31', 10, { confirmed: true }),
    tx('late', '2025-12-30', -20, { status: 'planned' }),
    tx('stale', '2025-12-30', 900),
    tx('salary', '2026-01-10', 500, { category: 'salario' }),
    tx('bill', '2026-01-08', -200)
  ] }, today, '2026-01-31');
  assert.equal(forecast.current, 11000);
  assert.equal(forecast.firstDeficit.date, '2026-01-08');
  assert.equal(forecast.recovery.date, '2026-01-10');
  assert.equal(forecast.lowest, -11000);
  assert.equal(forecast.end, 39000);
  assert.equal(forecast.safe, 0);
  assert.equal(F.cashWindow(forecast,forecast.nextIncome.date).outflow, 22000);
});

test('parcelas atravessam fechamento, ano e fevereiro; fatura paga entra uma vez', () => {
  const state = { initialBalance: 1000, cards: [{ id: 'c', closingDay: 20, dueDay: 5 }],
    cardPurchases: [{ id: 'p', cardId: 'c', amount: 100, date: '2025-12-25', installments: 3, category: 'pets' }],
    cardInvoicesPaid: [{ cardId: 'c', invoiceKey: '2026-01' }],
    transactions: [tx('f', today, -33.34, { confirmed: true, invoiceRef: { cardId: 'c', invoiceKey: '2026-01' } })] };
  const installments = F.cardInstallments(state, state.cards[0]);
  assert.deepEqual(installments.map(row => row.amountCents), [3334, 3333, 3333]);
  assert.deepEqual(installments.map(row => row.dueDate), ['2026-02-05', '2026-03-05', '2026-04-05']);
  assert.equal(F.ledger(state, today, '2026-12-31').end, 90000);
  assert.equal(F.categorySpend(state, 'pets', '2025-12-01', '2025-12-31', today), 10000);
  assert.equal(F.categorySpend(state, 'fatura', today, '2026-01-31', today), 0);
  assert.equal(F.invoiceCycle('2026-01-31', 1, 20, 31).dueDate, '2026-02-28');
});

test('transferência e resgate afetam contas, sem inflar as receitas', () => {
  const state = { initialBalance: 100, partner: { initialBalance: 20 }, transactions: [
    tx('out', today, -25, { confirmed: true, kind: 'transfer' }),
    tx('in', today, 25, { confirmed: true, kind: 'transfer', owner: 'partner' }),
    tx('resgate-legado', '2025-12-31', 100, { confirmed: true, category: 'investimento', desc: 'Resgate: Reserva' })
  ] };
  assert.equal(F.ledger(state, today, today).current, 17500);
  assert.equal(F.ledger(state, today, today, { scope: 'combined' }).current, 22000);
  assert.equal(F.monthly(state, '2025-12', today).income, 0);
  assert.equal(F.monthly(state, '2026-01', today, 'combined').income, 0);
  assert.equal(F.noSpendDays(state, today), 2);
});

test('acordo em folha não reduz caixa e salário antecipado entra no orçamento do ciclo', () => {
  const state = { initialBalance: 0, acordos: [
    { id: 'a', startDate: today, installmentAmount: 100, totalInstallments: 3, withheldInNetSalary: true },
    { id: 'b', startDate: '2026-01-05', installmentAmount: 30, totalInstallments: 2 }
  ], transactions: [tx('salary', '2025-12-31', 1000, { confirmed: true, cycleId: 'pay', budgetMonth: '2026-01' })],
  v2: { cycles: [{ id: 'pay', day: 1, name: 'Salário', owner: 'me', amountCents: 100000, estimate: true }] } };
  assert.equal(F.monthly(state, '2026-01', today).income, 100000);
  const forecast = F.ledger(state, today, '2026-01-31');
  assert.equal(forecast.entries.length, 1);
  assert.equal(forecast.end, 97000);
  assert.equal(F.months(state, today)[1].debt, 3000);
});

test('dias sem gastos incluem compras no cartão e excluem liquidação de fatura', () => {
  const state = { cardPurchases: [{ id: 'p', amount: 20, date: '2026-01-07' }],
    transactions: [tx('invoice', '2026-01-09', -20, { category: 'fatura', confirmed: true })] };
  assert.equal(F.noSpendDays(state, '2026-01-10'), 3);
  assert.equal(F.noSpendDays({}, '2026-01-10'), 0);
});

test('falta até o próximo recebimento, fechamento do mês e pior déficit em 12 meses têm cortes distintos', () => {
  const state = { initialBalance:4042.63, transactions:[
    tx('moradia','2026-01-08',-1800,{status:'planned'}),
    tx('fatura','2026-01-10',-4442.63,{status:'planned'}),
    tx('recebimento','2026-01-15',3862.60,{status:'planned'}),
    tx('compromisso','2026-01-15',-4869.65,{status:'planned'}),
    tx('salário','2026-01-26',3667.95,{status:'planned',category:'salario'}),
    tx('despesa-posterior','2026-04-09',-30080.70,{status:'planned'})
  ] };
  const cash = F.ledger(state,today,'2026-12-31');
  assert.equal(cash.nextIncome.id,'recebimento');
  const short = F.cashWindow(cash,cash.nextIncome.date);
  const month = F.cashWindow(cash,F.monthEnd(today));
  assert.equal(short.outflow,1111228);
  assert.equal(short.needed,320705);
  assert.equal(short.lowestDate,'2026-01-15');
  assert.equal(month.end,46090);
  assert.equal(month.lowest,-320705);
  assert.equal(cash.lowest,-2961980);
  assert.equal(cash.lowestDate,'2026-04-09');
  assert.equal(cash.needed,2961980);
  assert.equal(cash.safe,0);
});

test('com o mesmo saldo final, contas antes do recebimento pedem mais caixa', () => {
  const scenario = billDate => F.ledger({ initialBalance:50, transactions:[
    tx('bill',billDate,-200,{status:'planned'}),
    tx('income','2026-01-10',300,{status:'planned'}),
    tx('refund','2026-01-02',10,{kind:'refund',status:'planned'}),
    tx('withdraw','2026-01-02',10,{kind:'withdrawal',status:'planned'})
  ] },today,'2026-01-31');
  const before = scenario('2026-01-09'), sameDay = scenario('2026-01-10');
  assert.equal(before.nextIncome.id,'income');
  assert.equal(before.end,sameDay.end);
  assert.equal(F.cashWindow(before,before.nextIncome.date).needed,13000);
  assert.equal(F.cashWindow(sameDay,sameDay.nextIncome.date).needed,0);
});

test('lançamento vinculado a fatura sem marca de baixa reduz a obrigação virtual pelo mesmo valor', () => {
  const state = { initialBalance:1000, cards:[{id:'c',name:'Cartão',closingDay:20,dueDay:5}],
    cardPurchases:[{id:'p', cardId:'c', amount:300, date:'2025-12-19', owner:'me'}],
    transactions:[
      tx('linked','2026-01-01',-100,{confirmed:true,invoiceRef:{cardId:'c',invoiceKey:'2025-12'}}),
      tx('unlinked','2026-01-06',-100,{status:'planned',category:'fatura'})
    ] };
  const cash = F.ledger(state,today,'2026-01-31');
  assert.equal(cash.current,90000);
  assert.equal(cash.entries.find(row=>row.isVirtual).amountCents,-20000);
  assert.equal(cash.end,60000);
  state.transactions[0].amount = -300;
  assert.equal(F.invoiceEntries(state).length,0);
});

test('saldo no cabeçalho fecha cada dia com todas as movimentações da conta', () => {
  const date = '2026-12-02';
  const state = { initialBalance:1000, transactions:[
    tx('previous','2026-11-28',250,{confirmed:true}),
    tx('posted','2026-12-01',-42.50,{confirmed:true}),
    tx('overdue','2026-12-01',-50,{status:'planned'}),
    tx('today','2026-12-02',25,{confirmed:true}),
    tx('bills','2026-12-29',-910,{status:'planned'}),
    tx('receive','2026-12-31',1980,{status:'planned'}),
    tx('spend','2026-12-31',-197.50,{status:'planned'}),
    tx('partner','2026-12-31',300,{owner:'partner',status:'planned'})
  ] };
  const forecast = F.ledger(state,date,'2026-12-31');
  const days = F.closingBalances(forecast,['2026-12-31','2026-12-01','2026-12-02','2026-12-29']);
  assert.deepEqual(days.get('2026-12-01'),{balance:120750,projected:false});
  assert.deepEqual(days.get('2026-12-02'),{balance:118250,projected:true});
  assert.deepEqual(days.get('2026-12-29'),{balance:27250,projected:true});
  assert.deepEqual(days.get('2026-12-31'),{balance:205500,projected:true});
  // Um filtro pode ocultar datas e linhas. O cálculo continua usando o fluxo inteiro.
  assert.deepEqual(F.closingBalances(forecast,['2026-12-31']).get('2026-12-31'),days.get('2026-12-31'));
});
