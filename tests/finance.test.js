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
  assert.equal(forecast.committed, 22000);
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
