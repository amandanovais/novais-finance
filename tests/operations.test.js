const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../js/finance');
const S = require('../js/storage');
const O = require('../js/operations');
const statement = require('../js/statements');

const today = '2026-06-08';
const options = { today, categories: ['pets','outros','salario','fatura'], now: Date.parse(today) };
const original = { initialBalance: 4042.63, transactions: {
  old_key: { id:'pay', date:'2026-06-01', amount:1000, desc:'Salário', category:'salario', confirmed:true, extraFutureField:'orig' },
  debit: { id:'debit', date:'2026-06-02', amount:-1000, desc:'Conta', category:'outros' }
}, futureField:{ important:'preserve' }, partner:{enabled:true,initialBalance:25} };
async function envelope(state, operations, id = 'batch-1') {
  return { schema:O.schema, exportId:'export-1', batchId:id, baseRevision:await O.revision(state), operations };
}
async function prepare(state, file) {
  return O.prepare(state,file,{...options,currentRevision:await O.revision(state)});
}
const operation = (type, properties, id = 'op-1') => ({ id,type,...properties });

test('prevê conciliação parcial, preserva pendência e desfaz sem perder saldo anterior', async () => {
  const op = operation('reconcile',{targetCents:350000,date:today,items:[
    {type:'createTransaction',desc:'Pets',amountCents:-15000,category:'pets'}
  ]});
  const prepared = await prepare(original,await envelope(original,[op]));
  assert.equal(prepared.state.v2.reconciliations[0].remainingCents,-39263);
  assert.equal(F.ledger(prepared.state,today,today).current,389263);
  assert.equal(F.ledger(prepared.state,today,today).safe,0);
  assert.equal(F.ledger(S.decode(original),today,today).current,404263);
  const undone = O.undo(prepared.state,'batch-1');
  assert.equal(undone.transactions.length,2);
  assert.equal(undone.v2.reconciliations,undefined);
  assert.ok(undone.v2.history[0].undoneAt);
});

test('conciliação completa usa a natureza da movimentação de cada conta', async () => {
  const op = operation('reconcile',{targetCents:350000,date:today,items:[
    {type:'transfer',toOwner:'partner',desc:'Envio para conta conjunta',amountCents:54263}
  ]});
  const { state } = await prepare(original,await envelope(original,[op]));
  assert.equal(state.v2.reconciliations[0].remainingCents,0);
  assert.equal(F.ledger(state,today,today).current,350000);
  assert.equal(F.ledger(state,today,today,{scope:'combined'}).current,406763);
  assert.equal(F.monthly(state,'2026-06',today,'combined').expense,-100000);
});

test('esquema inválido, datas impossíveis, valores fracionários e protótipos são rejeitados', async () => {
  const good = {desc:'Pets',amountCents:-100,date:today,category:'pets'};
  for (const patch of [{cmd:'alert(1)'},{date:'2026-02-30'},{amountCents:-1.3},{desc:'<img src=x>'},{category:'desconhecida'}]) {
    const file = await envelope(original,[operation('createTransaction',{...good,...patch})]);
    await assert.rejects(prepare(original,file));
  }
  assert.throws(() => S.verifyTree(JSON.parse('{"__proto__":{"polluted":true}}')));
});

test('importação idempotente e conflito por alteração depois da exportação', async () => {
  const op = operation('createTransaction',{desc:'Pets',amountCents:-100,date:today,category:'pets'});
  const file = await envelope(original,[op]);
  const { state } = await prepare(original,file);
  await assert.rejects(prepare(state,file),/já foi aplicado/);
  await assert.rejects(prepare({...original,initialBalance:100},file),/mudaram após a exportação/);
  await assert.rejects(prepare(state,await envelope(state,[{...op,id:'op-2'}],'batch-2')),/duplicado/);
  await assert.rejects(prepare(state,await envelope(state,[op],'batch-2')),/duplicada/);
  const undone = O.undo(state,file.batchId);
  await assert.rejects(prepare(undone,file),/já foi aplicado/);
});

test('desfazer preserva novas linhas, mas recusa se a linha original foi editada', async () => {
  const op = operation('createTransaction',{desc:'Compra',amountCents:-200,date:today,category:'pets'});
  const { state } = await prepare(original,await envelope(original,[op]));
  const modified = S.clone(state);
  modified.transactions.at(-1).amount = -100;
  assert.throws(()=>O.undo(modified,'batch-1'),/alterado depois/);
  state.transactions.push({ id:'third', desc:'Outro dispositivo', amount:1, date:today });
  assert.equal(O.undo(state,'batch-1').transactions.at(-1).id,'third');
});

test('compatibilidade de backup, campos desconhecidos e chaves de registros', () => {
  const old = {version:'novais-v9',transactions:[original.transactions.old_key,{id:'new',date:today,desc:'Novo',amount:30}]};
  const before = S.decode(original);
  const { state, added } = S.mergeBackup(before,old,F.validDate);
  assert.equal(added,1);
  const result = S.encodeChanges(original,before,state);
  assert.deepEqual(result.futureField,original.futureField);
  assert.deepEqual(result.transactions.old_key,original.transactions.old_key);
  assert.equal(result.transactions.new.amount,30);
  assert.equal(S.mergeBackup(state,old,F.validDate).added,0);
  const difference = {version:'novais-v9',transactions:[{...original.transactions.old_key,amount:5}]};
  assert.equal(S.mergeBackup(state,difference,F.validDate).conflicts.length,1);
});

test('CSV e OFX são analisados como dados e validam valores e datas', () => {
  assert.deepEqual(statement.parse('data;descrição;valor\n08/06/2026;"Pet, comida";-1.250,12'),
    [{date:today,desc:'Pet, comida',amountCents:-125012}]);
  assert.deepEqual(statement.parse('<OFX><STMTTRN><DTPOSTED>20260608000000[-3:BRT]\n<TRNAMT>100.25\n<MEMO>Pagamento</STMTTRN></OFX>'),
    [{date:today,desc:'Pagamento',amountCents:10025}]);
  assert.throws(()=>statement.parse('data,descricao,valor\n2026-12-32,Pet,12'));
});

test('a conta conjunta preserva os saldos individuais e consolida a transferência uma vez', async () => {
  const source = {...original, v2:{version:1,joint:{enabled:true,name:'Família',initialBalanceCents:50000}}};
  const op = operation('reconcile',{owner:'joint',targetCents:55000,date:today,items:[
    {type:'createTransaction',desc:'Estorno reconhecido',kind:'refund',amountCents:5000,category:'pets',date:'2026-06-07'}
  ]});
  const { state } = await prepare(source,await envelope(source,[op]));
  assert.equal(F.ledger(state,today,today,{scope:'joint'}).current,55000);
  assert.equal(F.ledger(state,today,today,{scope:'me'}).current,404263);
  assert.equal(F.monthly(state,'2026-06',today,'joint').income,0);
  const move = operation('transfer',{owner:'me',toOwner:'joint',amountCents:1000,desc:'Para a conta conjunta',date:today},'op-2');
  const next = await prepare(state,await envelope(state,[move],'batch-2'));
  assert.equal(F.ledger(next.state,today,today,{scope:'combined'}).current,461763);
  assert.equal(F.ledger(next.state,today,today,{scope:'joint'}).current,56000);
});

test('pagamento de cartão da conta conjunta elimina a obrigação e baixa apenas seu caixa', async () => {
  const source = {...original, v2:{version:1,joint:{enabled:true,name:'Família',initialBalanceCents:50000}},
    cards:[{id:'credit',name:'Cartão',closingDay:20,dueDay:5}],
    cardPurchases:[{id:'p',cardId:'credit',amount:100,category:'pets',date:'2026-05-19',owner:'joint',installments:1}] };
  const op = operation('confirmPayment',{cardId:'credit',invoiceKey:'2026-05',date:today});
  const { state } = await prepare(source,await envelope(source,[op]));
  assert.equal(F.invoiceEntries(state).length,0);
  assert.equal(F.ledger(state,today,today,{scope:'joint'}).current,40000);
  assert.equal(F.ledger(state,today,today,{scope:'me'}).current,404263);
  assert.equal(state.cardInvoicesPaid[0].txIdJoint,'v2_op-1_joint');
});

test('saque e devolução registrados mantêm o histórico da reserva e conciliam o extrato',async()=>{
  const source={...original,investments:[{id:'asset',name:'Reserva',amount:500,isReserve:true}]};
  const withdraw=operation('investmentMove',{investmentId:'asset',movement:'withdraw',amountCents:15000,date:today});
  const afterWithdraw=(await prepare(source,await envelope(source,[withdraw]))).state;
  assert.equal(F.reservePlan(afterWithdraw,today,'2026-06-30').pending,15000);
  assert.equal(afterWithdraw.investMovements[0].reserveWithdrawal,true);
  const later='2026-06-09';
  const back=operation('investmentMove',{investmentId:'asset',movement:'aport',amountCents:10000,date:later,reserveRepayment:true},'op-2');
  const file=await envelope(afterWithdraw,[back],'batch-2');
  const replay=await prepare(afterWithdraw,await envelope(afterWithdraw,[{...back,date:today}],'batch-2'));
  assert.equal(replay.state.investMovements[1].reserveRepayment,true);
  assert.equal(F.reservePlan(replay.state,today,'2026-06-30').pending,5000);
  assert.equal(F.ledger(replay.state,today,today).current,409263);
  await assert.rejects(prepare(afterWithdraw,file),/inválida/);
});

test('salvar e desfazer verba semanal só altera a configuração da previsão',async()=>{
  const op=operation('updatePlan',{weeklyLivingCents:20000});
  const prepared=await prepare(original,await envelope(original,[op]));
  assert.equal(prepared.state.v2.weeklyLivingCents,20000);
  assert.deepEqual(prepared.state.transactions,S.decode(original).transactions);
  assert.equal(O.undo(prepared.state,'batch-1').v2.weeklyLivingCents,undefined);
});

test('editar devolução mantém os identificadores e atualiza caixa, investimento e dívida em conjunto',async()=>{
  const source={initialBalance:300,investments:{asset:{id:'r',name:'Reserva de teste',isReserve:true,amount:1000}},
    investMovements:{
      savedDraw:{id:'draw',investmentId:'r',type:'withdraw',date:'2026-06-05',amount:200},
      savedReturn:{id:'back',investmentId:'r',type:'aport',date:today,amount:100,reserveRepayment:true,extra:true}
    },transactions:{
      postedDraw:{id:'tx-draw',investmentMoveId:'draw',date:'2026-06-05',amount:200,kind:'withdrawal',confirmed:true},
      postedReturn:{id:'tx-back',investmentMoveId:'back',date:today,amount:-100,kind:'contribution',confirmed:true}
    }};
  const baseline=S.decode(source);
  const op=operation('editInvestmentMove',{movementId:'back',date:'2026-06-07',amountCents:12500,notes:'Conferido no banco'});
  const {state}=await prepare(source,await envelope(source,[op]));
  const updated=S.encodeChanges(source,baseline,state);
  assert.deepEqual(Object.keys(updated.investMovements),Object.keys(source.investMovements));
  assert.deepEqual(Object.keys(updated.transactions),Object.keys(source.transactions));
  assert.equal(updated.transactions.postedReturn.amount,-125);
  assert.equal(updated.transactions.postedReturn.date,'2026-06-07');
  assert.equal(updated.transactions.postedReturn.notes,'Conferido no banco');
  assert.equal(updated.investMovements.savedReturn.notes,'Conferido no banco');
  assert.equal(updated.investMovements.savedReturn.extra,true);
  assert.equal(updated.investMovements.savedReturn.reserveRepayment,true);
  assert.equal(F.ledger(state,today,today).current,37500);
  assert.equal(F.reservePlan(state,today,today).pending,7500);
  assert.equal(F.investmentAmount(state,state.investments[0],today),92500);
  const undone=O.undo(state,'batch-1');
  assert.ok(S.same(undone.transactions,baseline.transactions));
  assert.ok(S.same(undone.investMovements,baseline.investMovements));
});

test('edição reconhece um resgate antigo e recusa vínculo ambíguo ou data futura',async()=>{
  const move={id:'old',investmentId:'r',type:'withdraw',date:'2026-06-04',amount:100};
  const tx={id:'legacy',desc:'Resgate: Fundo de teste',category:'investimento',date:move.date,amount:100,confirmed:true};
  const source={investments:[{id:'r',name:'Fundo de teste',amount:500}],investMovements:[move],transactions:[tx]};
  assert.equal(O.investmentPair(source,{transactionId:'legacy'}).movement,move);
  const op=operation('editInvestmentMove',{movementId:'old',amountCents:11525,date:today});
  const {state}=await prepare(source,await envelope(source,[op]));
  assert.equal(state.transactions.length,1);
  assert.equal(state.transactions[0].id,'legacy');
  assert.equal(state.transactions[0].amount,115.25);
  assert.equal(state.transactions[0].investmentMoveId,'old');
  for (const ambiguous of [{...source,transactions:[tx,{...tx,id:'other'}]},
    {...source,investMovements:[move,{...move,id:'other'}]}]) {
    await assert.rejects(prepare(ambiguous,await envelope(ambiguous,[op])),/único lançamento/);
  }
  await assert.rejects(prepare(source,await envelope(source,[{...op,date:'2026-06-09'}])),/até hoje/);
});

test('rendimento aplicado e correção de devolução preservam o caixa e a dívida corretos',async()=>{
  const source={initialBalance:1000,investments:[{id:'r',name:'Reserva de exemplo',amount:1000,isReserve:true}],
    investMovements:[{id:'draw',investmentId:'r',date:'2026-06-02',amount:100,type:'withdraw'},
      {id:'wrong',investmentId:'r',date:today,amount:40,type:'aport',reserveRepayment:true}],
    transactions:[{id:'cashDraw',investmentMoveId:'draw',date:'2026-06-02',amount:100,confirmed:true},
      {id:'cashWrong',investmentMoveId:'wrong',date:today,amount:-40,confirmed:true}]};
  const correction=operation('editInvestmentMove',{movementId:'wrong',amountCents:4000,date:today,asYield:true});
  const {state:corrected}=await prepare(source,await envelope(source,[correction]));
  assert.equal(F.ledger(corrected,today,today).current,110000);
  assert.equal(F.investmentAmount(corrected,corrected.investments[0],today),94000);
  assert.equal(F.reservePlan(corrected,today,today).pending,10000);
  assert.equal(corrected.investMovements[1].type,'yield');
  assert.equal(corrected.investMovements[1].reserveRepayment,undefined);
  assert.ok(!corrected.transactions.some(row=>row.id==='cashWrong'));
  const restored=O.undo(corrected,'batch-1');
  assert.deepEqual(restored.transactions,source.transactions);
  assert.deepEqual(restored.investMovements,source.investMovements);

  const yieldOperation=operation('investmentMove',{investmentId:'r',movement:'yield',date:today,amountCents:2500},'yield');
  const {state:withYield}=await prepare(corrected,await envelope(corrected,[yieldOperation],'batch-2'));
  assert.equal(F.investmentAmount(withYield,withYield.investments[0],today),96500);
  assert.deepEqual(withYield.transactions,corrected.transactions);
  assert.equal(F.reservePlan(withYield,today,today).pending,10000);
  const yieldRemoval=operation('removeInvestmentMove',{movementId:'v2_yield'},'remove-yield');
  const {state:yieldRemoved}=await prepare(withYield,await envelope(withYield,[yieldRemoval],'batch-3'));
  assert.equal(F.investmentAmount(yieldRemoved,yieldRemoved.investments[0],today),94000);
  assert.deepEqual(yieldRemoved.transactions,corrected.transactions);
  assert.equal(F.investmentAmount(O.undo(yieldRemoved,'batch-3'),withYield.investments[0],today),96500);

  const remove=operation('removeInvestmentMove',{movementId:'draw'},'remove');
  const {state:removed}=await prepare(withYield,await envelope(withYield,[remove],'batch-4'));
  assert.equal(F.ledger(removed,today,today).current,100000);
  assert.equal(F.investmentAmount(removed,removed.investments[0],today),106500);
  assert.equal(F.reservePlan(removed,today,today).pending,0);
  const undone=O.undo(removed,'batch-4');
  assert.deepEqual(undone.transactions,withYield.transactions);
  assert.equal(F.reservePlan(undone,today,today).pending,10000);
  const reconcile=operation('reconcile',{date:today,targetCents:100000,items:[
    {type:'investmentMove',investmentId:'r',movement:'yield',amountCents:2500}
  ]});
  await assert.rejects(prepare(source,await envelope(source,[reconcile])),/inválida na conciliação/);
});
