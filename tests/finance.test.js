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

test('teto de crédito usa o vencimento por cartão e o limite restante, sem somar o mesmo caixa', () => {
  const state = { initialBalance:100, v2:{marginCents:5000}, cards:[
    {id:'early',closingDay:2,dueDay:5,limit:2000},
    {id:'late',closingDay:20,dueDay:5,limit:2000},
    {id:'personal',closingDay:20,dueDay:5,limit:2000,personalLimit:420},
    {id:'bank',closingDay:20,dueDay:5,limit:500},
    {id:'partner',closingDay:20,dueDay:5,limit:2000,owner:'partner'},
    {id:'archived',closingDay:20,dueDay:5,limit:2000,archived:true}
  ], transactions:[
    tx('salary','2026-01-15',1000,{status:'planned'}),
    tx('bill','2026-02-10',-300,{status:'planned'})
  ], cardPurchases:[
    {id:'p',cardId:'late',date:today,amount:200},
    {id:'q',cardId:'bank',date:today,amount:100}
  ] };
  const credit = F.cardBuyingPower(state,today,'2026-12-31');
  assert.deepEqual(credit.cards.map(({card,dueDate,bank,max})=>[card.id,dueDate,bank,max]),[
    ['early','2026-01-05',200000,5000],
    ['late','2026-02-05',180000,45000],
    ['personal','2026-02-05',200000,42000],
    ['bank','2026-02-05',40000,40000],
    ['partner','2026-02-05',200000,null]
  ]);
  assert.equal(credit.max,45000);
});

test('teto de crédito preserva os gastos da semana, da viagem e a devolução à reserva', () => {
  const state = {initialBalance:500, cards:[{id:'c',closingDay:10,dueDay:20,limit:2000}],
    investments:[{id:'r',type:'reserva',amount:1000}],
    investMovements:[{id:'withdrawal',investmentId:'r',date:'2025-12-28',type:'withdraw',amount:250}],
    transactions:[tx('salary','2026-01-04',2000,{status:'planned'})],v2:{
      marginCents:5000, weeklyLivingCents:20000,
      trips:[{id:'trip',date:'2026-01-10',amountCents:100000,days:5,projectBudget:true}]
    }
  };
  const through = '2026-01-31';
  const plan = F.reservePlan(state,today,through);
  assert.equal(plan.repaid,25000);
  assert.equal(F.cardBuyingPower(state,today,through).max,20000);
  assert.equal(F.cardBuyingPower({...state,investMovements:[]},today,through).max,45000);
  assert.equal(F.cardBuyingPower({...state,v2:{...state.v2,trips:[]}},today,through).max,120000);
});

test('teto de crédito respeita vencimento simulado, fatura paga, déficit descoberto e conciliação pendente', () => {
  const state = {initialBalance:100,cards:[{id:'c',closingDay:5,dueDay:10,limit:2000}],
    v2:{dueOverrides:{'vf_c_2026-01_me':'2026-01-02'}},
    transactions:[tx('salary','2026-01-05',500,{status:'planned'})]};
  const credit = value=>F.cardBuyingPower(value,today,'2026-01-31');
  assert.equal(credit(state).cards[0].dueDate,'2026-01-02');
  assert.equal(credit(state).max,10000);
  const paid = credit({...state,cardInvoicesPaid:[{cardId:'c',invoiceKey:'2026-01'}]});
  assert.equal(paid.max,0);
  assert.equal(paid.cards[0].paid,true);
  const deficit = credit({...state,transactions:[...state.transactions,tx('bill','2026-01-25',-700,{status:'planned'})]});
  assert.equal(deficit.max,0);
  assert.equal(deficit.reason,'deficit');
  const pending = credit({...state,v2:{reconciliations:[{owner:'me',remainingCents:-1}]}});
  assert.equal(pending.max,0);
  assert.equal(pending.reason,'reconciliation');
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

test('Cartões identifica faturas do Extrato sem criar cartões ou duplicar lançamentos', () => {
  const current = '2026-01-12';
  const through = '2026-02-28';
  const pending = tx('legacy','2026-01-20',-200,{desc:'Banco Exemplo CC',category:'outros',status:'planned'});
  const older = tx('previous','2025-12-20',-80,{desc:'Pagamento da fatura do Banco Exemplo (12/2025)',category:'fatura'});
  const card = {id:'c',name:'Meu cartão',statementName:'Banco Exemplo',limit:1200,closingDay:13,dueDay:20};
  const state = {initialBalance:1000,transactions:[pending,older,
    tx('other','2026-01-23',-30,{desc:'Fatura de internet',category:'servicos',status:'planned'}),
    tx('generic','2026-01-25',-30,{desc:'Fatura cartão de crédito',category:'fatura',status:'planned'}),
    tx('linked','2026-01-02',-10,{desc:'Cartão de crédito vinculado',invoiceRef:{cardId:'c',invoiceKey:'2025-12'}}),
    tx('transfer','2026-01-02',-10,{desc:'Outra Conta CC',kind:'transfer'})
  ]};
  const original = structuredClone(state);
  const unregistered = F.statementCardBills(state,current);
  assert.equal(unregistered.length,1);
  assert.equal(unregistered[0].name,'Banco Exemplo');
  assert.equal(unregistered[0].entry,pending);
  assert.deepEqual(unregistered[0].rows,[older,pending]);
  assert.equal(unregistered[0].pending,true);
  assert.equal(unregistered[0].card,undefined);
  assert.deepEqual(state,original);
  const registered = {...state,cards:[card]};
  assert.equal(F.statementCardBills(registered,current)[0].card,card);
  assert.equal(F.ledger(registered,current,through).end,F.ledger(state,current,through).end);
});

test('saque único cobre o pior saldo de meses seguintes e devolve em parcelas sem novo déficit', () => {
  const through = '2026-04-30';
  const state = {initialBalance:1000,investments:[{id:'r',amount:12000,isReserve:true}],
    v2:{reserveCents:100000,marginCents:10000},transactions:[
      tx('current-bill','2026-01-10',-3000,{status:'planned'}),
      tx('next-salary','2026-02-03',1500,{status:'planned'}),
      tx('next-bill','2026-02-10',-9500,{status:'planned'}),
      tx('march-salary','2026-03-01',4000,{status:'planned'}),
      tx('april-salary','2026-04-01',7000,{status:'planned'})
    ]};
  const cash = F.ledger(state,today,through);
  assert.equal(F.reservePlan(state,today,through,cash).steps[0].amount,200000);
  const plan = F.reservePlan(state,today,through,cash,{single:true});
  assert.equal(plan.drawDate,'2026-01-10');
  assert.equal(plan.lowestDate,'2026-02-10');
  assert.equal(plan.needed,1000000);
  assert.equal(plan.uncovered,0);
  assert.deepEqual(plan.steps.map(row=>[row.date,row.type,row.amount]),[
    ['2026-01-10','withdraw',1000000],['2026-03-01','repay',390000],['2026-04-01','repay',610000]
  ]);
  assert.ok([...F.cashAfterReserve(cash,plan.steps).values()].every(balance=>balance>=0));
  const insufficient = {...state,v2:{...state.v2,reserveCents:850000}};
  const limited = F.reservePlan(insufficient,today,through,undefined,{single:true});
  assert.equal(limited.withdrawn,350000);
  assert.equal(limited.uncovered,650000);
});

test('saque já realizado no mês continua em aberto e o desconto salarial aumenta a necessidade futura', () => {
  const date = '2026-01-10', through = '2026-03-31';
  const state = {initialBalance:0,investments:[{id:'r',amount:1000,isReserve:true}],
    investMovements:[{id:'draw',investmentId:'r',date,type:'withdraw',amount:200}],
    transactions:[
      tx('withdraw',date,200,{investmentMoveId:'draw',confirmed:true}),
      tx('salary','2026-02-03',500,{status:'planned'}),
      tx('bill','2026-02-09',-600,{status:'planned'}),
      tx('income','2026-03-09',200,{status:'planned'})
    ]};
  const baseline = F.reservePlan(state,date,through,undefined,{single:true});
  assert.equal(baseline.needed,0);
  assert.equal(baseline.steps[0].date,'2026-02-01');
  const cash = F.ledger(state,date,through,{extra:[
    tx('discount','2026-02-03',-250,{kind:'payrollDeduction',status:'planned'})
  ]});
  const plan = F.reservePlan(state,date,through,cash,{single:true});
  assert.equal(plan.drawDate,'2026-02-09');
  assert.equal(plan.needed,15000);
  assert.equal(plan.steps.find(row=>row.type==='repay').date,'2026-03-09');
  assert.equal(plan.remaining,15000);
  assert.equal(F.ledger(state,date,through).current,20000);
});

test('verba mostra gastos e previstos da semana, testa nova compra e não conta a fatura novamente', () => {
  const date = '2026-12-03';
  const state = {initialBalance:1000,v2:{weeklyLivingCents:20000},cards:[{id:'c',closingDay:15,dueDay:24}],
    transactions:[
      tx('food','2026-12-02',-80,{category:'alimentacao',confirmed:true}),
      tx('planned','2026-12-06',-20,{category:'transporte',status:'planned'}),
      tx('fixed','2026-12-03',-40,{category:'transporte',recurrence:'monthly',confirmed:true}),
      tx('invoice','2026-12-01',-100,{category:'fatura',confirmed:true})
    ],cardPurchases:[{id:'p',cardId:'c',category:'compras',date,amount:30}]};
  const draft = {date,category:'lazer',amount:-40};
  const week = F.weeklyLiving(state,date,date,{draft});
  assert.deepEqual([week.start,week.end,week.spent,week.planned,week.left,week.afterLeft],
    ['2026-11-30','2026-12-06',11000,2000,7000,3000]);
  assert.equal(F.ledger(state,date,week.end).entries.find(row=>row.isVirtualLiving).amountCents,-week.left);
  assert.equal(F.weeklyLiving(state,date,date,{draft:{...draft,amount:-100}}).afterOver,3000);
  assert.equal(F.weeklyLiving(state,date,date,{draft:{...draft,owner:'shared',splitMe:25}}).afterLeft,6000);
  assert.equal(F.weeklyLiving(state,date,date,{draft:{...draft,category:'fatura'}}).afterLeft,7000);
  assert.equal(F.weeklyLiving(state,'2026-12-07',date).left,20000);
  assert.equal(F.weeklyLiving(state,date,date,{card:true,excludePurchase:'p',draft:{...draft,amount:30}}).afterLeft,7000);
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
  assert.deepEqual(days.get('2026-12-01'),{balance:120750,withoutLiving:120750,projected:false});
  assert.deepEqual(days.get('2026-12-02'),{balance:118250,withoutLiving:118250,projected:true});
  assert.deepEqual(days.get('2026-12-29'),{balance:27250,withoutLiving:27250,projected:true});
  assert.deepEqual(days.get('2026-12-31'),{balance:205500,withoutLiving:205500,projected:true});
  // Um filtro pode ocultar datas e linhas. O cálculo continua usando o fluxo inteiro.
  assert.deepEqual(F.closingBalances(forecast,['2026-12-31']).get('2026-12-31'),days.get('2026-12-31'));
});

test('cenários do Extrato comparam saldo sem gastar a verba sem excluir contas registradas', () => {
  const now='2026-12-02', end='2026-12-31';
  const state={initialBalance:1000,v2:{weeklyLivingCents:20000},transactions:[
    tx('market','2026-12-01',-60,{category:'alimentacao',confirmed:true}),
    tx('bus','2026-12-03',-40,{category:'transporte',status:'planned'}),
    tx('rent','2026-12-04',-300,{category:'casa',status:'planned'})
  ]};
  const forecast=F.ledger(state,now,end);
  const dates=['2026-12-01',now,'2026-12-04','2026-12-07'];
  const days=F.closingBalances(forecast,dates);
  assert.deepEqual([...days.values()].map(row=>[row.balance,row.withoutLiving]),[
    [94000,94000],[84000,94000],[50000,60000],[30000,60000]
  ]);
  const month=F.statementMonth(forecast,'2026-12');
  assert.deepEqual(month.planned,{incoming:0,outgoing:34000,count:2});
  assert.equal(month.actual.count,1);
  assert.equal(month.closing,-30000);
  assert.equal(month.closingWithoutLiving,60000);
  assert.equal(forecast.current,94000);

  const purchased={...state,transactions:[...state.transactions,tx('new',now,-50,{category:'lazer',confirmed:true})]};
  const posted=F.ledger(purchased,now,end);
  assert.equal(posted.current,89000);
  assert.deepEqual(F.closingBalances(posted,[now]).get(now),{balance:84000,withoutLiving:89000,projected:true});
});

test('reserva cobre o negativo e sugere devoluções parciais sem provocar novo déficit',()=>{
  const state={initialBalance:100,investments:[{id:'reserva',amount:600,isReserve:true}],v2:{marginCents:5000},transactions:[
    tx('conta','2026-01-03',-250,{status:'planned'}),
    tx('recebimento','2026-01-05',260,{status:'planned'}),
    tx('conta2','2026-01-06',-100,{status:'planned'}),
    tx('recebimento2','2026-01-07',140,{status:'planned'})
  ]};
  const plan=F.reservePlan(state,today,'2026-01-31');
  assert.deepEqual(plan.steps.map(row=>[row.date,row.type,row.amount]),[
    ['2026-01-03','withdraw',15000], ['2026-01-05','repay',11000], ['2026-01-07','repay',4000]
  ]);
  assert.equal(plan.pending,0);
  assert.equal(plan.withdrawn,15000);
  assert.equal(plan.repaid,15000);
  assert.equal(plan.remaining,0);
  assert.equal(state.investMovements,undefined);
});

test('reserva insuficiente protege o piso e não soma a mesma falta todos os dias',()=>{
  const state={initialBalance:-200,investments:[{id:'reserva',amount:200,isReserve:true},{id:'cdb',amount:8000}],
    v2:{reserveCents:15000}};
  const plan=F.reservePlan(state,today,'2026-01-31');
  assert.equal(plan.reserve,20000);
  assert.equal(plan.available,5000);
  assert.equal(plan.withdrawn,5000);
  assert.equal(plan.uncovered,15000);
  assert.equal(plan.steps.length,1);
  assert.equal(plan.remaining,5000);
});

test('histórico separa resgates, aportes comuns e devoluções já feitas',()=>{
  const date='2026-01-06';
  const movement=(id,type,date,amount,flags)=>({id,investmentId:'reserva',type,date,amount,...flags});
  const state={initialBalance:500,investments:[{id:'reserva',amount:1000,isReserve:true}],investMovements:[
    movement('antigo','aport','2026-01-01',25,{reserveRepayment:true}),
    movement('saque','withdraw','2026-01-02',100),
    movement('aporte','aport','2026-01-03',50),
    movement('volta','aport','2026-01-04',40,{reserveRepayment:true}),
    movement('parceira','withdraw','2026-01-05',25,{owner:'partner'})
  ]};
  const plan=F.reservePlan(state,date,'2026-01-31');
  assert.equal(plan.pending,6000);
  assert.deepEqual(plan.history.map(row=>row.repaid),[0,0,0,4000]);
  assert.equal(plan.repaid,6000);
  assert.equal(plan.steps[0].date,date);
  state.v2={reconciliations:[{owner:'me',remainingCents:1}]};
  assert.equal(F.reservePlan(state,date,'2026-01-31').repaid,0);
});

test('devolução já programada não gera outra sugestão para o mesmo valor',()=>{
  const state={initialBalance:300,investments:[{id:'reserva',amount:300,isReserve:true}],
    investMovements:[
      {id:'saque',investmentId:'reserva',type:'withdraw',date:'2025-12-31',amount:100},
      {id:'devolucao',investmentId:'reserva',type:'aport',date:'2026-01-05',amount:100,reserveRepayment:true}
    ],transactions:[tx('aporte','2026-01-05',-100,{kind:'contribution',investmentMoveId:'devolucao',status:'planned'})]};
  const plan=F.reservePlan(state,today,'2026-01-31');
  assert.equal(plan.pending,10000);
  assert.equal(plan.repaid,0);
  assert.equal(plan.remaining,0);
  assert.equal(plan.steps.length,0);
});

test('mensal usa o último dia disponível e não inventa recebimentos realizados',()=>{
  const seed={id:'salary',groupId:'salary',desc:'Salário',owner:'me',amount:1000,category:'salario',type:'income',
    date:'2026-12-31',nominalDay:31};
  let i=0;
  const rows=F.monthlyPlannedRows({},seed,'2026-12-02',()=>String(++i));
  assert.deepEqual(rows.slice(0,4).map(row=>row.date),['2027-01-31','2027-02-28','2027-03-31','2027-04-30']);
  assert.ok(rows.every(row=>row.status==='planned' && !row.confirmed && row.nominalDay===31));
  assert.deepEqual(F.monthlyPlannedRows({}, {...seed,endDate:'2027-02-28'},'2026-12-02',()=>String(++i))
    .map(row=>row.date),['2027-01-31','2027-02-28']);
  assert.equal(F.monthlyPlannedRows({},seed,'2027-03-07',()=>String(++i))[0].date,'2027-03-31');
  assert.equal(F.monthlyDate(seed.date,1,31,true),'2027-01-29');
  assert.equal(F.monthlyDate(seed.date,2,15),'2027-02-15');
});

test('entrada antiga só marcada como mensal aparece nas projeções e na reserva sem duplicar ciclos',()=>{
  const now='2026-12-02';
  const state={initialBalance:50,investments:[{id:'reserve',amount:500,isReserve:true}],
    transactions:[
      tx('dec','2026-12-31',1980,{desc:'Pagamento',category:'salario',recurrence:'monthly',status:'planned'}),
      tx('jan','2027-01-31',2000,{desc:'Pagamento',category:'salario',status:'planned'}),
      tx('bill','2026-12-10',-150,{desc:'Conta',status:'planned'})
    ],
    v2:{cycles:[{id:'end',name:'Salário fim do mês',owner:'me',day:31,amountCents:197500,estimate:true},
      {id:'middle',name:'Salário dia 15',owner:'me',day:15,amountCents:20000,estimate:true}]}};
  const result=F.ledger(state,now,'2027-02-28');
  assert.equal(result.estimatedReceipts.filter(row=>row.date==='2027-01-31').length,0);
  assert.deepEqual(result.estimatedReceipts.filter(row=>row.date==='2027-02-28').map(row=>row.amount),[1980]);
  assert.ok(result.estimatedReceipts.some(row=>row.date==='2027-02-15'));
  assert.equal(F.monthly(state,'2027-02',now).expected,218000);
  const reserve=F.reservePlan(state,now,'2027-02-28');
  assert.deepEqual(reserve.steps.slice(0,2).map(row=>[row.date,row.type,row.amount]),[
    ['2026-12-10','withdraw',10000],['2026-12-15','repay',10000]
  ]);
});

test('preencher uma série preserva ocorrências existentes e não recria lançamento na lixeira',()=>{
  const seed={id:'dec',groupId:'dec',date:'2026-12-31',nominalDay:31,amount:1980,desc:'Salário',type:'income'};
  const state={transactions:[seed,{id:'existing',groupId:'dec',date:'2027-01-29',amount:1999}],
    trash:[{id:'cancelled',groupId:'dec',date:'2027-02-28',amount:1980}]};
  const rows=F.monthlyPlannedRows(state,seed,'2026-12-02',()=>crypto.randomUUID());
  assert.equal(rows[0].date,'2027-03-31');
  assert.equal(state.transactions[1].amount,1999);
});

test('editar um lançamento para parcelas cria as restantes como previstas',()=>{
  const anchor={id:'purchase',groupId:'group',date:'2026-12-31',amount:-90,
    type:'expense',instCurrent:2,instTotal:5};
  const rows=F.installmentPlannedRows(anchor,'2027-01-01',()=>crypto.randomUUID());
  assert.deepEqual(rows.map(row=>[row.instCurrent,row.date,row.amount,row.status]),[
    [3,'2027-01-31',-90,'planned'],[4,'2027-02-28',-90,'planned'],[5,'2027-03-31',-90,'planned']
  ]);
});

test('resumo mensal carrega o saldo anterior e inclui salários, fatura, acordo e viagem previstos',()=>{
  const now='2026-12-31';
  const state={initialBalance:1000,transactions:[
    tx('posted','2026-12-20',200,{confirmed:true}),
    tx('decSalary','2026-12-31',900,{category:'salario',status:'planned'}),
    tx('bill','2027-01-02',-300,{status:'planned'}),
    tx('refund','2027-01-12',30,{kind:'refund',status:'planned'}),
    tx('partner','2027-01-20',-600,{status:'planned',owner:'partner'})
  ],cards:[{id:'card',name:'Teste',closingDay:20,dueDay:27}],
  cardPurchases:[{id:'purchase',cardId:'card',date:'2027-01-05',amount:181.53}],
  acordos:[{id:'agreement',name:'Acordo',startDate:'2027-01-07',installmentAmount:200,totalInstallments:1}],
  v2:{cycles:[
    {id:'mid',day:15,name:'Salário 15',owner:'me',amountCents:150000,estimate:true},
    {id:'end',day:31,name:'Salário fim do mês',owner:'me',amountCents:198000,estimate:true}
  ],trips:[{id:'trip',name:'Viagem',items:[{id:'hotel',name:'Hospedagem',date:'2027-01-10',amountCents:9000}]}]}};
  const ledger=F.ledger(state,now,'2027-01-31');
  const month=F.statementMonth(ledger,'2027-01');
  assert.equal(month.opening,210000);
  assert.deepEqual(month.actual,{incoming:0,outgoing:0,count:0});
  assert.deepEqual(month.planned,{incoming:351000,outgoing:77153,count:7});
  assert.equal(month.closing,483847);
  assert.equal(month.closing,F.closingBalances(ledger,['2027-01-31']).get('2027-01-31').balance);
  assert.ok(month.projected);
});

test('resumo histórico ignora despesas em aberto deslocadas para hoje',()=>{
  const state={initialBalance:100,transactions:[
    tx('posted','2026-11-07',40,{confirmed:true}),
    tx('overdue','2026-11-18',-66,{status:'planned'})
  ]};
  const historic=F.ledger(state,'2026-12-02','2026-11-30');
  assert.equal(historic.entries.length,0);
  const month=F.statementMonth(historic,'2026-11');
  assert.equal(month.opening,10000);
  assert.equal(month.closing,14000);
  assert.deepEqual(month.actual,{incoming:4000,outgoing:0,count:1});
  assert.equal(month.projected,false);
  const current=F.statementMonth(F.ledger(state,'2026-12-02','2026-12-31'),'2026-12');
  assert.equal(current.planned.outgoing,6600);
});

test('verba semanal desconta mercado já pago, compra no cartão e lançamento previsto',()=>{
  const now='2026-12-09';
  const state = {initialBalance:400, v2:{weeklyLivingCents:20000},
    cards:[{id:'card',name:'Cartão',closingDay:20,dueDay:5}],
    cardPurchases:[{id:'grocery',cardId:'card',category:'alimentacao',date:'2026-12-08',amount:20}],
    transactions:[
      tx('groceries','2026-12-07',-50,{category:'alimentacao',confirmed:true}),
      tx('transport','2026-12-11',-30,{category:'transporte',status:'planned'}),
      tx('fixed','2026-12-11',-60,{category:'transporte',recurrence:'monthly',status:'planned'})
    ]};
  const forecast=F.ledger(state,now,'2026-12-14');
  assert.deepEqual(forecast.entries.filter(row=>row.isVirtualLiving).map(row=>[row.date,row.amountCents]),
    [['2026-12-09',-10000],['2026-12-14',-20000]]);
  assert.equal(forecast.current,35000);
  assert.ok(forecast.entries.some(row=>row.id==='fixed' && row.amountCents===-6000));
});

test('viagem de cinco dias a R$ 200 totaliza R$ 1.000 e mantém os gastos vinculados uma vez',()=>{
  const base={id:'trip',name:'Viagem',date:'2027-01-14',days:5,dailyBudgetCents:20000,amountCents:100000,projectBudget:true};
  const state={initialBalance:1500,v2:{trips:[base]}};
  assert.deepEqual(F.ledger(state,'2026-12-31','2027-01-31').entries.filter(row=>row.isVirtualTravel).map(row=>[row.date,row.amountCents]),[
    ['2027-01-14',-20000],['2027-01-15',-20000],['2027-01-16',-20000],['2027-01-17',-20000],['2027-01-18',-20000]
  ]);
  const provisional={...base,date:null,month:'2027-01',items:[
    {id:'hotel',name:'Hotel',date:'2027-01-14',amountCents:30000},
    {id:'meal',name:'Alimentação',date:'2027-01-15',amountCents:20000,paid:true,transactionId:'meal-tx'}
  ]};
  state.v2.trips=[provisional];
  const rows=F.ledger(state,'2026-12-31','2027-01-31').entries.filter(row=>row.isVirtualTravel);
  assert.deepEqual(rows.map(row=>[row.date,row.amountCents]),[['2027-01-01',-50000],['2027-01-14',-30000]]);
  assert.equal(F.tripBudgetProvisions(state,provisional,'2027-02-01').length,0);
});

test('devolução da reserva respeita verba semanal e provisão da viagem nos meses seguintes',()=>{
  const now='2026-12-07';
  const state={initialBalance:100,investments:[{id:'reserve',amount:3000,isReserve:true}],
    v2:{weeklyLivingCents:20000,trips:[{id:'trip',name:'Viagem',month:'2027-01',days:5,
      amountCents:100000,projectBudget:true}]},
    transactions:[
      tx('dec-income','2026-12-15',1500,{status:'planned'}),
      tx('jan-income','2027-01-15',1700,{status:'planned'})
    ]};
  const plan=F.reservePlan(state,now,'2027-01-15');
  assert.equal(plan.tripBudget,100000);
  const repayments=plan.steps.filter(row=>row.type==='repay');
  assert.ok(repayments.every(row=>row.date>='2027-01-15'));
  assert.ok(repayments.length>0);
  assert.equal(plan.remaining,0);
});
