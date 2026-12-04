/* Execute com os emuladores demo-novais ligados. Endereços de produção são bloqueados. */
const assert = require('node:assert/strict');
const http = require('node:http');
const { mkdir, readFile } = require('node:fs/promises');
const { resolve, extname } = require('node:path');
const { chromium } = require('playwright');
const { randomUUID } = require('node:crypto');

async function main() {
  const base = resolve(__dirname, '..');
  const server = http.createServer(async (request,response) => {
    const pathname = new URL(request.url,'http://localhost').pathname;
    const relative = pathname.replace(/^\/novais-finance\//,'') || 'index.html';
    if (!/^(index\.html|v2\.css|js\/[a-z]+\.js|docs\/chatgpt\.md)$/.test(relative)) {
      response.writeHead(404).end(); return;
    }
    const type = {'.html':'text/html','.css':'text/css','.js':'text/javascript','.md':'text/plain'}[extname(relative)];
    try { response.writeHead(200,{'Content-Type':type+'; charset=utf-8'}).end(await readFile(resolve(base,relative))); }
    catch { response.writeHead(404).end(); }
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const entry = 'http://127.0.0.1:'+server.address().port+'/novais-finance/?emulator';
  let browser;
  const errors=[];
  const external=[];
  const emulate = async options => {
    const context = await browser.newContext(options);
    await context.route('**/*',route=>{
      const url = new URL(route.request().url());
      const host = url.hostname;
      const asset = url.pathname.split('/').at(-1);
      if (process.env.NOVAIS_CDN_FIXTURES && ['www.gstatic.com','cdn.jsdelivr.net'].includes(host) && /^[a-z0-9.\-]+\.js$/.test(asset)) {
        return route.fulfill({path:resolve(process.env.NOVAIS_CDN_FIXTURES,asset),contentType:'text/javascript'});
      }
      if (!['127.0.0.1','www.gstatic.com','fonts.googleapis.com','fonts.gstatic.com','cdn.jsdelivr.net'].includes(host)) {
        external.push(host);
        return route.abort();
      }
      return route.continue();
    });
    await context.routeWebSocket('**/*', route => {
      const host = new URL(route.url()).hostname;
      if (host === '127.0.0.1') route.connectToServer();
      else { external.push(host); void route.close(); }
    });
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(entry,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>typeof window.V2?.render==='function',{},{timeout:8000}).catch(error=>{throw new Error(JSON.stringify({errors,external})+' '+error.message)});
    return page;
  };
  const themeColors = page => page.evaluate(()=>{
    const theme = getComputedStyle(document.body);
    return ['--bg','--green','--purple','--red','--yellow'].map(name => theme.getPropertyValue(name).trim());
  });
  const confirm = async page => {
    await page.getByRole('dialog').getByRole('button',{name:'Confirmar',exact:true}).click();
    await page.waitForFunction(()=>!dataSession.writing);
  };
  try {
    browser = await chromium.launch({executablePath:process.env.NOVAIS_CHROMIUM || undefined,args:['--no-sandbox']});
    const a = await emulate({viewport:{width:390,height:844},isMobile:true,hasTouch:true,acceptDownloads:true});
    const email='fixture-'+randomUUID()+'@example.test', password='apenas-emulador-123';
    const uid = await a.evaluate(async ({email,password})=>{
      const user=await firebase.auth().createUserWithEmailAndPassword(email,password);
      await firebase.database().ref('users/'+user.user.uid).set({
        initialBalance:4042.63,
        transactions:{ legacy_key:{id:'legacy_tx',date:'2024-06-01',desc:'Registro antigo',amount:-20,category:'outros',confirmed:true} },
        productionCompatibleField:{ preserved:'fixture value' },
        cards:{ test_card:{id:'test_card',name:'Cartão fictício',closingDay:20,dueDay:5,limit:5000,owner:'me',color:'#7C4DFF'} },
        partner:{enabled:true,name:'Outra pessoa',initialBalance:25}
      });
      return user.user.uid;
    },{email,password});
    await a.waitForFunction(()=>dataSession?.raw?.productionCompatibleField?.preserved==='fixture value');
    const b = await emulate({viewport:{width:1280,height:900}});
    await b.evaluate(({email,password})=>firebase.auth().signInWithEmailAndPassword(email,password),{email,password});
    await b.waitForFunction(()=>dataSession?.ready === true);

    assert.equal(await a.getByRole('navigation',{name:'Navegação principal'}).getByRole('button').count(),5);
    assert.match(await a.locator('#v2Dashboard').innerText(),/Teto para uma compra extra no cartão em 1×\s+R\$\s4\.022,63/);
    await a.getByRole('button',{name:'Ver por cartão',exact:true}).click();
    const credit = a.locator('#v2CardsSummary');
    assert.match(await credit.innerText(),/Teto para uma compra extra hoje em 1×\s+R\$\s4\.022,63/);
    assert.match(await credit.innerText(),/Cartão fictício · vence em/);
    assert.match(await credit.innerText(),/Limite do banco disponível \(estimado\)\s+R\$\s5\.000,00/);
    assert.match(await credit.innerText(),/Vencimento de uma compra hoje\s+\S+/);
    if (process.env.NOVAIS_CAPTURE_DIR) await a.screenshot({path:resolve(process.env.NOVAIS_CAPTURE_DIR,'novais-teto-cartao-celular.png'),animations:'disabled'});
    await a.getByRole('button',{name:'Simular uma compra parcelada',exact:true}).click();
    await a.locator('#v2BuyForm').getByRole('button',{name:'Simular compra',exact:true}).waitFor();
    await a.getByRole('navigation',{name:'Navegação principal'}).getByRole('button',{name:'Início',exact:true}).click();
    await a.getByRole('button',{name:'Atualizar meu saldo',exact:true}).first().click();
    await a.locator('#v2Reconcile input[name=target]').fill('3500');
    await a.locator('#v2ReconcileItem input[name=desc]').fill("Pets d'abril");
    await a.locator('#v2ReconcileItem input[name=amount]').fill('150');
    await a.locator('#v2ReconcileItem select[name=category]').selectOption('pets');
    await a.getByRole('button',{name:'Incluir na prévia'}).click();
    assert.match(await a.locator('#v2ReconcileTotals').innerText(),/372,63/);
    await a.getByRole('button',{name:'Revisar conciliação'}).click();
    await confirm(a);
    await b.waitForFunction(()=>S.v2?.reconciliations?.[0]?.remainingCents===-37263);
    assert.equal(await b.evaluate(()=>curBal()),3872.63);
    assert.equal(await b.evaluate(()=>dataSession.raw.transactions.legacy_key.id),'legacy_tx');

    await a.getByRole('button',{name:'Mais',exact:true}).click();
    await a.locator('#v2JointForm input[name=enabled]').check();
    await a.locator('#v2JointForm input[name=name]').fill('Conta conjunta fictícia');
    await a.locator('#v2JointForm input[name=balance]').fill('500');
    await a.getByRole('button',{name:'Salvar conta conjunta'}).click();
    await b.waitForFunction(()=>S.v2?.joint?.initialBalanceCents===50000);
    await a.getByRole('button',{name:'ChatGPT — Meu assistente financeiro'}).click();
    await a.locator('input[value=transactions]').check();
    const download = a.waitForEvent('download');
    await a.getByRole('button',{name:'Baixar contexto JSON'}).click();
    const exported=JSON.parse(await readFile(await (await download).path(),'utf8'));
    assert.equal(exported.schema,'novais-context/1');
    assert.equal(exported.balances,undefined);
    assert.match(exported.operationsSpecification,/confirmPayment/);
    const file = {
      schema:'novais-operations/1',batchId:'tested-batch',exportId:exported.exportId,baseRevision:exported.baseRevision,
      operations:[{type:'createTransaction',id:'new-item',date:await a.evaluate(()=>td()),desc:'Mercado de teste',category:'outros',amountCents:-2763}]
    };
    const select=payload=>a.locator('#v2Import').setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(payload))});
    await select(file);
    await a.getByRole('dialog').waitFor();
    // A synced change in the second device invalidates the review.
    await b.evaluate(async()=>{ S.monthlyGoal=78; await sync(); });
    await a.waitForFunction(()=>S.monthlyGoal===78);
    const expectAlert = async (pattern, action) => {
      const handling = a.waitForEvent('dialog').then(async dialog => {
        const message = dialog.message();
        await dialog.dismiss();
        assert.match(message,pattern);
      });
      await Promise.all([handling,action()]);
    };
    await expectAlert(/mudaram/,()=>a.getByRole('dialog').getByRole('button',{name:'Confirmar',exact:true}).click());
    file.baseRevision = await a.evaluate(()=>NovaisOperations.revision(dataSession.raw));
    await select(file);
    await confirm(a);
    await b.waitForFunction(()=>S.transactions.some(row=>row.id==='v2_new-item'));
    await expectAlert(/já foi aplicado/,()=>select(file));
    const history = a.locator('#v2History li').filter({hasText:'Mercado de teste'});
    await history.getByRole('button',{name:'Desfazer'}).click();
    await confirm(a);
    await b.waitForFunction(()=>!S.transactions.some(row=>row.id==='v2_new-item'));

    const nav = a.getByRole('navigation',{name:'Navegação principal'});
    await nav.getByRole('button',{name:'Início',exact:true}).click();
    const quick = a.getByRole('navigation',{name:'Acesso rápido aos recursos'});
    const projection = quick.getByRole('button',{name:'Projeção de caixa',exact:true});
    assert.ok((await projection.boundingBox()).y < 450);
    const assetVersions = await a.evaluate(() => Array.from(document.querySelectorAll('link[rel=stylesheet], script[src]'))
      .map(node => new URL(node.href || node.src))
      .filter(url => url.origin===location.origin).map(url => url.searchParams.get('v')));
    assert.ok(assetVersions.length >= 6 && assetVersions.every(Boolean));
    await projection.click();
    const projectionTable = a.getByRole('region',{name:'Projeção mês a mês'});
    assert.equal(await projectionTable.locator('tbody tr').count(),12);
    assert.deepEqual((await projectionTable.getByRole('columnheader').allTextContents()).slice(0,3),
      ['Mês','Saldo final','Menor saldo']);
    await a.locator('#v2CashScope').selectOption('joint');
    assert.match(await projectionTable.locator('tbody tr').first().innerText(),/500,00/);
    await a.getByRole('button',{name:'Fluxo de caixa',exact:true}).click();
    assert.match(await a.locator('#v2CashSummary').innerText(),/500,00/);
    await a.locator('#v2CashScope').selectOption('me');

    await nav.getByRole('button',{name:'Início',exact:true}).click();
    await quick.getByRole('button',{name:'Todos os recursos'}).click();
    await a.getByRole('button',{name:'ChatGPT — Meu assistente financeiro'}).waitFor();
    await nav.getByRole('button',{name:'Início',exact:true}).click();
    await quick.getByRole('button',{name:'Posso comprar?',exact:true}).click();
    await a.locator('#v2BuyForm input[name=desc]').fill('Compra simulada');
    await a.locator('#v2BuyForm input[name=amount]').fill('101.01');
    await a.locator('#v2BuyForm select[name=card]').selectOption('test_card');
    await a.locator('#v2BuyForm input[name=count]').fill('3');
    await a.getByRole('button',{name:'Simular compra'}).click();
    await a.getByRole('button',{name:'Revisar e registrar compra'}).waitFor();
    assert.match(await a.locator('#v2BuyResult').innerText(),/Menor saldo com a compra e o plano da reserva/);
    assert.equal(await a.evaluate(()=>S.cardPurchases.length),0);
    await a.getByRole('button',{name:'Ocultar valores'}).click();
    assert.equal(await a.getByRole('button',{name:'Mostrar valores'}).getAttribute('aria-pressed'),'true');
    for (const width of [320,390,768,1280]) {
      await a.setViewportSize({width,height:844});
      await a.getByRole('button',{name:'Início',exact:true}).click();
      const layout = await a.evaluate(()=>({scroll:document.documentElement.scrollWidth,width:window.innerWidth}));
      assert.ok(layout.scroll<=layout.width+1,JSON.stringify(layout));
    }

    // A projeção futura pode cair muito depois de um fechamento mensal positivo.
    await Promise.all([a,b].map(page=>page.clock.setFixedTime(new Date(2026,11,4,12))));
    await b.evaluate(async()=>{
      const item = (id,desc,date,amount,status='planned',category='outros') =>
        ({id,desc,date,amount,status,category,confirmed:status==='realized',owner:'me'});
      const rows = [
        item('realIncome','Recebimento registrado','2026-12-01',3500,'realized','salario'),
        item('realExpense','Contas pagas','2026-12-02',-3500,'realized'),
        item('housing','Moradia','2026-12-08',-1800,'planned','casa'),
        item('card','Fatura do cartão','2026-12-10',-4442.63,'planned','fatura'),
        item('income','Próximo recebimento','2026-12-15',3862.60,'planned','salario'),
        item('commitment','Compromisso do mês','2026-12-15',-4869.65),
        item('extraIncome','Recebimento adicional','2026-12-26',3667.95),
        item('extraBill','Conta de dezembro','2026-12-30',-1530),
        item('lastIncome','Recebimento de fim de mês','2026-12-31',1980),
        item('lastBill','Despesa de fim de mês','2026-12-31',-450),
        item('futureExpense','Reforma planejada','2027-03-18',-30080.70)
      ];
      await firebase.database().ref(dbPath).update({
        initialBalance:4042.63, transactions:Object.fromEntries(rows.map(row=>[row.id,row])),
        investments:{ reserve:{ id:'reserve',name:'Reserva',type:'reserva',isReserve:true,startDate:'2026-08-02',amount:5500 } },
        v2:{version:1,marginCents:30000}
      });
    });
    await Promise.all([a,b].map(page=>page.waitForFunction(()=>S.transactions.some(row=>row.id==='futureExpense'))));
    await b.getByRole('button',{name:'Início',exact:true}).click();
    const near = b.locator('.home-near');
    const month = b.locator('.home-month');
    const long = b.locator('.home-outlook');
    assert.match(await near.innerText(),/11\.112,28/);
    assert.match(await near.innerText(),/3\.207,05/);
    assert.doesNotMatch(await near.innerText(),/29\.619,80/);
    assert.match(await month.innerText(),/460,90/);
    assert.match(await month.innerText(),/-R\$\s3\.207,05/);
    assert.match(await long.innerText(),/-R\$\s29\.619,80/);
    assert.match(await long.innerText(),/18\/03\/2027/);

    await a.setViewportSize({width:390,height:900});
    await a.getByRole('button',{name:'Mostrar valores'}).click();
    await a.getByRole('button',{name:'Início',exact:true}).click();
    assert.match(await a.locator('.home-near').innerText(),/3\.207,05/);
    await long.getByRole('button',{name:'Ver mês do menor saldo'}).click();
    assert.equal(await b.locator('#v2CashMonth').inputValue(),'2027-03');
    await b.getByRole('button',{name:'Início',exact:true}).click();
    assert.deepEqual(await themeColors(b),['#0d0818','#4af594','#ba89ff','#ff809d','#ffda70']);
    await b.setViewportSize({width:1440,height:1180});
    if (process.env.NOVAIS_CAPTURE_DIR) {
      const dir=process.env.NOVAIS_CAPTURE_DIR;
      await mkdir(dir,{recursive:true});
      await Promise.all([a,b].map(page=>page.evaluate(async()=>{ hideToast(); await document.fonts.ready; })));
      await b.screenshot({path:resolve(dir,'novais-inicio-desktop.png'),animations:'disabled'});
      await a.screenshot({path:resolve(dir,'novais-inicio-celular.png'),animations:'disabled'});
      await a.getByRole('button',{name:'Alternar tema'}).click();
      await a.screenshot({path:resolve(dir,'novais-inicio-claro-celular.png'),animations:'disabled'});
      await projection.click();
      await a.screenshot({path:resolve(dir,'novais-planejar-projecao-celular.png'),animations:'disabled'});
      await a.getByRole('button',{name:'Alternar tema'}).click();
      await nav.getByRole('button',{name:'Início',exact:true}).click();
      await a.locator('.home-month').evaluate(card=>window.scrollTo(0,card.offsetTop-76));
      await a.screenshot({path:resolve(dir,'novais-projecoes-celular.png'),animations:'disabled'});
      await b.getByRole('button',{name:'Alternar tema'}).click();
      await b.screenshot({path:resolve(dir,'novais-inicio-tema-claro.png'),animations:'disabled'});
    }

    await a.evaluate(()=>{ S.currentYear=2026; S.currentMonth=11; });
    await nav.getByRole('button',{name:'Extrato',exact:true}).click();
    const lastDay = a.locator('#txList [data-date="2026-12-31"]');
    const heading = lastDay.locator('.day-totals');
    assert.match(await heading.innerText(),/Saldo previsto no fim do dia\s+R\$\s460,90/);
    const salaryLine = lastDay.locator('.tx-card').filter({hasText:'Recebimento de fim de mês'});
    const billLine = lastDay.locator('.tx-card').filter({hasText:'Despesa de fim de mês'});
    assert.match(await salaryLine.locator('.tx-val').innerText(),/\+R\$\s1\.980,00/);
    assert.match(await billLine.locator('.tx-val').innerText(),/-R\$\s450,00/);
    assert.match(await a.locator('#txList [data-date="2026-12-02"] .day-totals').innerText(),/Saldo no fim do dia\s+R\$\s4\.042,63/);
    assert.equal(await lastDay.locator('.tx-card').count(),2);
    await a.locator('#pageTx .tab-pill').filter({hasText:/^Entradas$/}).click();
    assert.equal(await lastDay.locator('.tx-card').count(),1);
    assert.match(await heading.innerText(),/460,90/);
    await a.locator('#pageTx .tab-pill').filter({hasText:/^Todos$/}).click();
    if (process.env.NOVAIS_CAPTURE_DIR) {
      await a.getByRole('button',{name:'Alternar tema'}).click();
      await a.screenshot({path:resolve(process.env.NOVAIS_CAPTURE_DIR,'novais-extrato-celular.png'),animations:'disabled'});
    }

    // Sugestões usam o fluxo de caixa e só produzem movimentos após confirmação.
    await b.evaluate(()=>firebase.database().ref(dbPath).update({
      initialBalance:-150,
      transactions:{ reserveIncome:{id:'reserveIncome',date:'2026-12-05',amount:350,desc:'Recebimento previsto',
        owner:'me',category:'salario',type:'income',status:'planned',confirmed:false} },
      investMovements:null,
      investments:{ reserve:{id:'reserve',name:'Reserva fictícia',amount:600,isReserve:true,startDate:'2026-08-02'} },
      v2:{version:1,marginCents:5000,reserveCents:20000}
    }));
    await a.waitForFunction(()=>S.initialBalance===-150);
    await nav.getByRole('button',{name:'Mais',exact:true}).click();
    await a.getByRole('button',{name:'Investimentos',exact:true}).click();
    await a.getByRole('button',{name:'Abrir plano da reserva'}).click();
    const single = a.locator('#v2ReserveSingle');
    assert.match(await single.innerText(),/Valor necessário em um único saque\s+R\$\s150,00/);
    assert.match(await single.innerText(),/Jan 2027\s+R\$\s150,00/);
    if (process.env.NOVAIS_CAPTURE_DIR) {
      await a.evaluate(()=>{ if (S.theme!=='dark') toggleTheme(); hideToast(); });
      await a.screenshot({path:resolve(process.env.NOVAIS_CAPTURE_DIR,'novais-saque-unico-celular.png'),animations:'disabled'});
    }
    await a.getByText('Simular desconto de adiantamento salarial',{exact:true}).click();
    const discount = a.locator('#v2ReserveSalary');
    await discount.getByLabel('Valor a descontar').fill('300');
    await discount.getByLabel('Recebimento que terá o desconto').selectOption('reserveIncome');
    assert.match(await a.locator('#v2ReserveSalaryStatus').innerText(),/300,00 descontados/);
    assert.match(await single.innerText(),/Total previsto para devolver\s+R\$\s0,00/);
    assert.equal(await b.evaluate(()=>S.transactions.find(row=>row.id==='reserveIncome').amount),350);
    await discount.getByRole('button',{name:'Limpar simulação'}).click();
    assert.match(await single.innerText(),/Total previsto para devolver\s+R\$\s150,00/);
    await a.getByText('Simular desconto de adiantamento salarial',{exact:true}).click();
    await a.getByText('Ver saques e devoluções por data',{exact:true}).click();
    const schedule = a.locator('#v2ReserveSteps > .workspace-list');
    assert.match(await schedule.innerText(),/4 Dez 2026.*Saque sugerido\s+R\$\s150,00/s);
    assert.match(await schedule.innerText(),/5 Dez 2026.*Devolução sugerida\s+R\$\s150,00/s);
    assert.equal(await b.evaluate(()=>S.investMovements.length),0);
    if (process.env.NOVAIS_CAPTURE_DIR) await a.screenshot({path:resolve(process.env.NOVAIS_CAPTURE_DIR,'novais-reserva-celular.png'),animations:'disabled'});

    const form = a.locator('#v2ReserveForm');
    await single.getByRole('button',{name:'Preencher registro do saque único de hoje'}).click();
    await form.locator('select[name=invest]').selectOption('reserve');
    assert.equal(await form.locator('input[name=amount]').inputValue(),'150');
    await form.getByRole('button',{name:'Revisar movimentação'}).click();
    await a.getByRole('dialog').waitFor();
    assert.equal(await b.evaluate(()=>S.investMovements.length),0);
    await confirm(a);
    await b.waitForFunction(()=>S.investMovements.some(row=>row.reserveWithdrawal === true));
    assert.match(await a.locator('#v2ReserveSummary').innerText(),/Já sacado e ainda a devolver\s+R\$\s150,00/);
    assert.doesNotMatch(await schedule.innerText(),/Saque sugerido/);

    await Promise.all([a,b].map(page=>page.clock.setFixedTime(new Date(2026,11,5,12))));
    await b.evaluate(()=>firebase.database().ref(dbPath+'/transactions/reserveIncome').update({confirmed:true,status:'realized'}));
    await a.waitForFunction(()=>S.transactions.some(row=>row.id==='reserveIncome' && row.confirmed));
    await schedule.getByRole('button',{name:'Preencher registro de hoje'}).click();
    assert.equal(await form.locator('select[name=kind]').inputValue(),'aport');
    await form.getByRole('button',{name:'Revisar movimentação'}).click();
    await confirm(a);
    await b.waitForFunction(()=>S.investMovements.some(row=>row.reserveRepayment === true));
    assert.match(await a.locator('#v2ReserveSummary').innerText(),/Já sacado e ainda a devolver\s+R\$\s0,00/);
    const recordedReturn = await b.evaluate(()=>{
      const movement=S.investMovements.find(row=>row.reserveRepayment===true);
      return {id:movement.id,tx:S.transactions.find(row=>row.investmentMoveId===movement.id).id,balance:curBal()};
    });
    await a.evaluate(()=>{ S.currentYear=2026; S.currentMonth=11; });
    await nav.getByRole('button',{name:'Extrato',exact:true}).click();
    await a.getByRole('button',{name:/Lista/}).click();
    await a.locator('#txList [data-date="2026-12-05"] .tx-card').filter({hasText:'Devolução à reserva: Reserva fictícia'}).click();
    await a.locator('#detailModal').getByRole('button',{name:'Editar movimentação'}).click();
    const editMovement = a.getByRole('dialog',{name:'Editar movimentação'});
    assert.equal(await editMovement.getByLabel('Valor (R$)',{exact:true}).inputValue(),'150');
    assert.equal(await editMovement.getByLabel('Data da movimentação').inputValue(),'2026-12-05');
    await editMovement.getByLabel('Valor (R$)',{exact:true}).fill('125');
    if (process.env.NOVAIS_CAPTURE_DIR) {
      await a.screenshot({path:resolve(process.env.NOVAIS_CAPTURE_DIR,'novais-editar-reserva-celular.png'),animations:'disabled'});
    }
    await editMovement.getByRole('button',{name:'Revisar alteração'}).click();
    const editReview = a.getByRole('dialog',{name:'Revisar alterações'});
    assert.match(await editReview.innerText(),/150,00.*125,00/);
    assert.equal(await b.evaluate(id=>S.investMovements.find(row=>row.id===id).amount,recordedReturn.id),150);
    await editReview.getByRole('button',{name:'Confirmar',exact:true}).click();
    await b.waitForFunction(id=>S.investMovements.find(row=>row.id===id).amount===125,recordedReturn.id);
    await editMovement.waitFor({state:'hidden'});
    assert.equal(await b.evaluate(id=>S.transactions.find(row=>row.id===id).amount,recordedReturn.tx),-125);
    assert.equal(await b.evaluate(()=>curBal()),recordedReturn.balance+25);
    assert.equal(await b.evaluate(()=>getInvestmentCurrentAmount(S.investments[0])),575);
    await nav.getByRole('button',{name:'Mais',exact:true}).click();
    await a.getByRole('button',{name:'Plano da reserva',exact:true}).click();
    assert.match(await a.locator('#v2ReserveSummary').innerText(),/Já sacado e ainda a devolver\s+R\$\s25,00/);
    await a.getByText('Ver movimentações',{exact:true}).click();
    await a.locator('#v2ReserveHistory li').filter({hasText:'Devolução'}).getByRole('button',{name:'Editar movimentação'}).click();
    await editMovement.getByLabel('Valor (R$)',{exact:true}).fill('150');
    await editMovement.getByRole('button',{name:'Revisar alteração'}).click();
    await editReview.getByRole('button',{name:'Confirmar',exact:true}).click();
    await b.waitForFunction(id=>S.investMovements.find(row=>row.id===id).amount===150,recordedReturn.id);
    await editMovement.waitFor({state:'hidden'});
    assert.equal(await b.evaluate(id=>S.transactions.filter(row=>row.investmentMoveId===id).length,recordedReturn.id),1);
    assert.match(await a.locator('#v2ReserveHistory').innerText(),/Valor abatido.*150,00/);
    const balance = await b.evaluate(()=>curBal());
    await a.getByRole('button',{name:'Voltar a aporte comum'}).click();
    await confirm(a);
    await b.waitForFunction(()=>S.investMovements.every(row=>!row.reserveRepayment));
    assert.equal(await b.evaluate(()=>curBal()),balance);
    assert.match(await a.locator('#v2ReserveSummary').innerText(),/Já sacado e ainda a devolver\s+R\$\s150,00/);

    // Reproduz uma entrada avulsa que a versão antiga apenas rotulou como mensal.
    await b.evaluate(()=>firebase.database().ref(dbPath).update({
      transactions:{ salary31:{id:'salary31',date:'2026-12-31',amount:1980,desc:'Salário fim do mês',
        owner:'me',category:'salario',type:'income',status:'planned',confirmed:false,recurrence:'monthly'} },
      v2:{version:1}
    }));
    await a.waitForFunction(()=>S.transactions.some(row=>row.id==='salary31'));
    await a.evaluate(()=>{ S.currentYear=2027; S.currentMonth=0; });
    await nav.getByRole('button',{name:'Extrato',exact:true}).click();
    const january = a.locator('#txList [data-date="2027-01-31"]');
    assert.match(await january.innerText(),/Salário fim do mês\s+Salário\s+Estimado/);
    assert.equal(await b.evaluate(()=>S.transactions.length),1);

    // Salvar o lançamento existente cria a sequência e preserva o valor e a data de dezembro.
    await a.evaluate(()=>{ S.currentYear=2026; S.currentMonth=11; renderTxPage(); });
    await a.locator('#txList [data-date="2026-12-31"] .tx-card').click();
    await a.locator('#detailModal').getByRole('button',{name:'Editar transação'}).click();
    await a.locator('#editModal').getByRole('button',{name:'Salvar alterações'}).click();
    await b.waitForFunction(()=>S.transactions.some(row=>row.date==='2027-02-28' && row.groupId));
    assert.equal(await b.evaluate(()=>S.transactions.find(row=>row.id==='salary31').date),'2026-12-31');

    // O formulário não deve herdar uma data de término digitada em outro cadastro.
    await a.evaluate(()=>openAddM());
    await a.locator('#recToggle').getByText('Mensal',{exact:true}).click();
    await a.locator('#fEndDate').fill('2026-12-31');
    await a.locator('#addModal .modal-close').click();
    await a.evaluate(()=>openAddM());
    await a.locator('#typeIn').click();
    await a.locator('#recToggle').getByText('Mensal',{exact:true}).click();
    assert.equal(await a.locator('#fEndDate').inputValue(),'');
    await a.locator('#fDesc').fill('Salário dia 15');
    await a.locator('#fAmount').fill('1500');
    await a.locator('#fDate').fill('2026-12-15');
    await a.locator('#addModal').getByRole('button',{name:'Adicionar',exact:true}).click();
    await b.waitForFunction(()=>S.transactions.some(row=>row.date==='2027-02-15' && row.desc==='Salário dia 15'));
    await a.evaluate(()=>{ S.currentYear=2027; S.currentMonth=1; renderTxPage(); hideToast(); });
    assert.match(await a.locator('#txList [data-date="2027-02-28"]').innerText(),/1\.980,00/);
    assert.match(await a.locator('#txList [data-date="2027-02-15"]').innerText(),/1\.500,00/);
    if (process.env.NOVAIS_CAPTURE_DIR) await a.screenshot({path:resolve(process.env.NOVAIS_CAPTURE_DIR,'novais-salarios-celular.png'),animations:'disabled'});

    await b.evaluate(()=>firebase.database().ref(dbPath+'/transactions/oneBill').set({
      id:'oneBill',date:'2027-02-20',desc:'Compra avulsa fictícia',amount:-90,owner:'me',
      category:'outros',type:'expense',recurrence:'none',status:'planned',confirmed:false
    }));
    await a.locator('#txList [data-date="2027-02-20"] .tx-card').click();
    await a.locator('#detailModal').getByRole('button',{name:'Editar transação'}).click();
    await a.locator('#editRecToggle').getByText('Parcelas',{exact:true}).click();
    assert.equal(await a.locator('#eInstTot').inputValue(),'');
    await a.locator('#eInstCur').fill('1');
    await a.locator('#eInstTot').fill('3');
    await a.locator('#editModal').getByRole('button',{name:'Salvar alterações'}).click();
    await b.waitForFunction(()=>S.transactions.some(row=>row.desc==='Compra avulsa fictícia' &&
      row.date==='2027-04-20' && row.instCurrent===3 && !row.confirmed));

    await b.evaluate(()=>firebase.database().ref(dbPath).update({
      cardPurchases:{ forecastCard:{id:'forecastCard',cardId:'test_card',desc:'Compra de cartão fictícia',
        date:'2027-01-03',amount:181.53,installments:1,owner:'me',category:'outros'} },
      'v2/trips':[{id:'forecastTrip',name:'Viagem fictícia',date:'2027-02-21',amountCents:7000,
        items:[{id:'hotel',name:'Hospedagem',date:'2027-02-21',amountCents:7000}]}]
    }));
    await a.waitForFunction(()=>S.cardPurchases.some(row=>row.id==='forecastCard') && S.v2.trips?.length===1);
    const summary = a.locator('#monthSummaryBar');
    assert.match(await summary.innerText(),/Entradas previstas\s+R\$\s3\.480,00/);
    assert.match(await summary.innerText(),/Saídas previstas\s+R\$\s341,53/);
    assert.match(await summary.innerText(),/Saldo previsto no fim do mês\s+5 movimentações na sua conta\s+R\$\s9\.948,47/);
    assert.match(await a.locator('#txList [data-date="2027-02-28"] .day-totals').innerText(),/9\.948,47/);
    await a.locator('#searchInput').fill('Salário');
    assert.equal(await a.locator('.tx-card').count(),2);
    assert.match(await summary.innerText(),/341,53/);
    await a.locator('#searchInput').clear();
    await a.locator('#filterToggle').click();
    const invoiceFilter = a.locator('#filterChips').getByRole('button',{name:/Fatura/});
    await invoiceFilter.click();
    assert.equal(await a.locator('#txList .tx-card').count(),1);
    assert.match(await a.locator('#txList .tx-card').innerText(),/Fatura Cartão fictício/);
    await invoiceFilter.click();
    await a.locator('#filterToggle').click();
    await a.evaluate(()=>{ if (S.theme!=='light') toggleTheme(); hideToast(); });
    assert.deepEqual(await themeColors(a),['#f7f2ff','#087641','#6c35b6','#a91640','#785000']);
    if (process.env.NOVAIS_CAPTURE_DIR) {
      await a.screenshot({path:resolve(process.env.NOVAIS_CAPTURE_DIR,'novais-resumo-extrato-celular.png'),animations:'disabled'});
    }

    await a.getByRole('button',{name:/Calendário/}).click();
    await a.locator('#calGrid [onclick*="2027-02-20"]').click();
    assert.match(await a.locator('#calDayDetail').innerText(),/Compra avulsa fictícia/);
    await a.locator('#pageTx .month-btn').last().click();
    assert.equal(await a.locator('#calDayDetail').innerText(),'');
    await nav.getByRole('button',{name:'Planejar',exact:true}).click();
    await a.getByRole('button',{name:'Fluxo de caixa',exact:true}).click();
    await a.locator('#v2CashMonth').fill('2028-02');
    assert.match(await a.locator('#v2CashRows').innerText(),/Salário dia 15/);
    assert.deepEqual(await themeColors(a),['#f7f0ff','#006b3f','#6e2ac2','#a71747','#795000']);

    await nav.getByRole('button',{name:'Extrato',exact:true}).click();
    const weeklyNote = a.locator('#txWeeklyNote');
    assert.match(await weeklyNote.innerText(),/Ative a verba semanal/);
    await weeklyNote.getByRole('button',{name:'Definir verba semanal'}).click();
    const weeklyForm = a.locator('#v2WeeklyLivingForm');
    assert.equal(await weeklyForm.locator('input[name=amount]').inputValue(),'200');
    assert.equal(await b.evaluate(()=>S.v2.weeklyLivingCents),undefined);
    await weeklyForm.getByRole('button',{name:'Salvar verba semanal'}).click();
    await b.waitForFunction(()=>S.v2.weeklyLivingCents===20000);
    assert.match(await a.locator('#v2WeeklyLivingStatus').innerText(),/200,00 por semana/);
    await a.getByRole('button',{name:'Planejar gastos de viagem'}).click();
    const tripForm = a.locator('#v2TripForm');
    assert.equal(await tripForm.locator('input[name=days]').inputValue(),'5');
    assert.equal(await tripForm.locator('input[name=daily]').inputValue(),'200');
    await tripForm.locator('input[name=name]').fill('Viagem de janeiro');
    await tripForm.locator('input[name=month]').fill('2027-01');
    assert.match(await tripForm.locator('#v2TripBudgetPreview').innerText(),/1\.000,00.*início do mês/);
    await tripForm.getByRole('button',{name:'Salvar viagem'}).click();
    await b.waitForFunction(()=>S.v2.trips?.some(row=>row.name==='Viagem de janeiro'));
    const projectedTrip = () => b.evaluate(()=>cashForecast('2027-01-31').entries
      .filter(row=>row.isVirtualTravel && row.desc.startsWith('Viagem de janeiro'))
      .map(row=>[row.date,row.amountCents]));
    assert.deepEqual(await projectedTrip(),[['2027-01-01',-100000]]);
    const tripCard = a.locator('#v2Trips .workspace-list > li').filter({hasText:'Viagem de janeiro'});
    if (process.env.NOVAIS_CAPTURE_DIR) {
      await tripCard.scrollIntoViewIfNeeded();
      await a.screenshot({path:resolve(process.env.NOVAIS_CAPTURE_DIR,'novais-viagem-celular.png'),animations:'disabled'});
    }
    await tripCard.getByRole('button',{name:'Editar viagem'}).click();
    await tripForm.locator('input[name=date]').fill('2027-01-11');
    await tripForm.getByRole('button',{name:'Salvar viagem'}).click();
    await b.waitForFunction(()=>S.v2.trips?.some(row=>row.name==='Viagem de janeiro' && row.date==='2027-01-11'));
    assert.deepEqual(await projectedTrip(),[
      ['2027-01-11',-20000],['2027-01-12',-20000],['2027-01-13',-20000],['2027-01-14',-20000],['2027-01-15',-20000]
    ]);
    await a.getByRole('button',{name:'Abrir plano da reserva',exact:true}).click();
    assert.match(await a.locator('#v2ReserveSteps').innerText(),/200,00 por semana.*provisões de viagem/);
    if (process.env.NOVAIS_CAPTURE_DIR) {
      await a.screenshot({path:resolve(process.env.NOVAIS_CAPTURE_DIR,'novais-reserva-orcamento-celular.png'),animations:'disabled'});
    }

    await b.evaluate(()=>firebase.database().ref(dbPath+'/transactions/manualInvoice').set({
      id:'manualInvoice',desc:'Banco Exemplo CC',date:'2026-12-22',category:'outros',amount:-187.10,status:'planned'
    }));
    await a.waitForFunction(()=>S.transactions.some(row=>row.id==='manualInvoice'));
    const originalTransactions = await a.evaluate(()=>dataSession.raw.transactions);
    const originalClosing = await a.evaluate(()=>cashForecast().end);
    await a.getByRole('navigation',{name:'Navegação principal'}).getByRole('button',{name:'Cartões'}).click();
    const statementBills = a.getByRole('article',{name:'Faturas encontradas no Extrato'});
    assert.match(await statementBills.innerText(),/Banco Exemplo CC · Em aberto .*187,10/);
    if (process.env.NOVAIS_CAPTURE_DIR) {
      await a.evaluate(()=>hideToast());
      await a.screenshot({path:resolve(process.env.NOVAIS_CAPTURE_DIR,'novais-faturas-extrato-celular.png'),animations:'disabled'});
    }
    await statementBills.getByRole('button',{name:'Completar dados de Banco Exemplo'}).click();
    const cardForm = a.locator('#cardModal.open');
    assert.equal(await cardForm.getByLabel('Nome do cartão').inputValue(),'Banco Exemplo');
    assert.equal(await cardForm.getByLabel('Limite (R$)',{exact:true}).inputValue(),'');
    assert.equal(await cardForm.getByLabel('Dia de fechamento').inputValue(),'');
    assert.equal(await cardForm.getByLabel('Dia de vencimento').inputValue(),'');
    await cardForm.getByLabel('Nome do cartão').fill('Meu cartão de teste');
    await cardForm.getByLabel('Limite (R$)',{exact:true}).fill('800');
    await cardForm.getByLabel('Dia de fechamento').fill('15');
    await cardForm.getByLabel('Dia de vencimento').fill('22');
    await cardForm.getByRole('button',{name:/Salvar cartão/}).click();
    await b.waitForFunction(()=>S.cards.some(row=>row.name==='Meu cartão de teste'));
    assert.equal(await statementBills.getByRole('button',{name:/Completar dados/}).count(),0);
    assert.match(await statementBills.innerText(),/Cartão cadastrado/);
    assert.match(await credit.innerText(),/Próxima fatura no Extrato\s+R\$\s187,10/);
    assert.deepEqual(await b.evaluate(()=>dataSession.raw.transactions),originalTransactions);
    assert.equal(await b.evaluate(()=>cashForecast().end),originalClosing);

    await b.evaluate(()=>firebase.database().ref(dbPath).update({
      'transactions/weeklyFood':{id:'weeklyFood',desc:'Mercado de teste',date:'2026-12-05',amount:-80,category:'alimentacao',status:'realized'},
      'transactions/weeklyTransport':{id:'weeklyTransport',desc:'Transporte de teste',date:'2026-12-06',amount:-20,category:'transporte',status:'planned'},
      'cardPurchases/weeklyPurchase':{id:'weeklyPurchase',desc:'Compra semanal de teste',cardId:'test_card',
        date:'2026-12-05',amount:30,category:'compras',installments:1,owner:'me'}
    }));
    await a.waitForFunction(()=>S.cardPurchases.some(row=>row.id==='weeklyPurchase'));
    await nav.getByRole('button',{name:'Início',exact:true}).click();
    const homeWeek = a.locator('.home-weekly');
    assert.match(await homeWeek.innerText(),/Já gasto\s+R\$\s110,00/);
    assert.match(await homeWeek.innerText(),/Já previsto\s+R\$\s20,00/);
    assert.match(await homeWeek.innerText(),/Resta na semana\s+R\$\s70,00/);
    await a.locator('#fabBtn').click();
    const add = a.locator('#addModal.open');
    const preview = add.locator('#v2AddWeekly');
    await add.locator('#catPicker .cat-chip').filter({hasText:'Alimentação'}).click();
    await add.getByLabel('Valor',{exact:true}).fill('40');
    assert.match(await preview.innerText(),/Cabe na verba\. Restam R\$\s30,00/);
    if (process.env.NOVAIS_CAPTURE_DIR) {
      await a.evaluate(()=>{hideToast(); document.querySelector('#addModal .modal').scrollTop=0;});
      await a.screenshot({path:resolve(process.env.NOVAIS_CAPTURE_DIR,'novais-verba-nova-compra-celular.png'),animations:'disabled'});
    }
    await add.getByLabel('Valor',{exact:true}).fill('80');
    assert.match(await preview.innerText(),/Passa da verba em R\$\s10,00/);
    await add.getByLabel('Data',{exact:true}).fill('2026-12-07');
    assert.match(await preview.innerText(),/Restam R\$\s120,00/);
    await add.locator('#typeIn').click();
    assert.equal(await preview.isHidden(),true);
    await add.locator('.modal-close').click();
    await nav.getByRole('button',{name:'Cartões',exact:true}).click();
    await a.getByRole('button',{name:/Compra rápida/}).click();
    const purchase = a.locator('#purchaseModal.open');
    await purchase.getByLabel('Valor total',{exact:true}).fill('40');
    await purchase.locator('#pInstallments').fill('2');
    const cardWeek = purchase.locator('#v2PurchaseWeekly');
    assert.match(await cardWeek.innerText(),/Restam R\$\s30,00/);
    assert.match(await cardWeek.innerText(),/O total da compra entra na verba da semana/);
    await purchase.locator('.modal-close').click();

    await b.evaluate(()=>firebase.database().ref(dbPath).update({
      initialBalance:1000, cardPurchases:null, v2:{version:1,weeklyLivingCents:20000}, transactions:{
        food:{id:'food',desc:'Mercado de exemplo',date:'2026-12-05',amount:-80,category:'alimentacao',status:'realized'},
        transit:{id:'transit',desc:'Transporte futuro',date:'2026-12-06',amount:-20,category:'transporte',status:'planned'},
        bill:{id:'bill',desc:'Conta de exemplo',date:'2026-12-08',amount:-200,category:'outros',status:'planned'},
        income:{id:'income',desc:'Recebimento futuro',date:'2026-12-12',amount:500,category:'salario',status:'planned'}
      }
    }));
    await a.waitForFunction(()=>S.transactions.some(row=>row.id==='food'));
    await a.evaluate(()=>{ S.currentYear=2026; S.currentMonth=11; hideToast(); });
    await nav.getByRole('button',{name:'Extrato',exact:true}).click();
    await a.getByRole('button',{name:/Lista/}).click();
    assert.match(await summary.innerText(),/Saídas no mês\s+R\$\s300,00/);
    assert.match(await summary.innerText(),/4 movimentações na sua conta/);
    assert.match(await summary.innerText(),/Se usar a verba\s+R\$\s300,00/);
    assert.match(await summary.innerText(),/Se segurar a verba\s+R\$\s1\.200,00/);
    const todayGroup = a.locator('#txList [data-date="2026-12-05"]');
    assert.match(await todayGroup.locator('.day-totals').innerText(),/Se usar a verba\s+R\$\s820,00/);
    assert.match(await todayGroup.locator('.day-totals').innerText(),/Se segurar a verba\s+R\$\s920,00/);
    assert.match(await todayGroup.locator('.tx-weekly-provision').innerText(),/Verba semanal prevista.*Até R\$\s100,00/s);
    assert.equal(await todayGroup.locator('.tx-card').count(),1);
    if (process.env.NOVAIS_CAPTURE_DIR) {
      await a.screenshot({path:resolve(process.env.NOVAIS_CAPTURE_DIR,'novais-extrato-dois-saldos-celular.png'),animations:'disabled'});
    }
    await a.locator('#pageTx .tab-pill').filter({hasText:/^Gastos$/}).click();
    assert.equal(await a.locator('#txList .tx-weekly-provision').count(),0);
    assert.match(await summary.innerText(),/Se segurar a verba\s+R\$\s1\.200,00/);
    await weeklyNote.getByRole('button',{name:'Ver previsão na lista'}).click();
    assert.equal(await a.locator('#txShowAll').evaluate(element=>element.classList.contains('active')),true);
    assert.equal(await a.locator('#txList .tx-weekly-provision').count(),5);
    await a.getByRole('button',{name:/Calendário/}).click();
    const calVerba = a.locator('#calGrid [onclick*="2026-12-07"]');
    assert.match(await calVerba.innerText(),/Verba/);
    assert.equal(await calVerba.locator('.cal-day-amount').count(),0);
    await calVerba.click();
    const calVerbaDetail = a.locator('#calDayDetail');
    assert.match(await calVerbaDetail.innerText(),/Se usar a verba\s+R\$\s600,00/);
    assert.match(await calVerbaDetail.innerText(),/Se segurar a verba\s+R\$\s900,00/);
    assert.deepEqual(await b.evaluate(()=>Object.keys(dataSession.raw.transactions).sort()),['bill','food','income','transit']);
    assert.equal(await a.evaluate(()=>curBal()),920);

    await a.locator('#pageTx .month-btn').first().click();
    await weeklyNote.getByRole('button',{name:'Ir para o mês atual'}).click();
    assert.match(await summary.innerText(),/Se segurar a verba\s+R\$\s1\.200,00/);
    await Promise.all([a,b].map(page=>page.clock.setFixedTime(new Date(2026,11,31,12))));
    await b.evaluate(()=>firebase.database().ref(dbPath+'/transactions/marketEnd').set({
      id:'marketEnd',desc:'Mercado de fim do mês',date:'2026-12-30',amount:-200,category:'alimentacao',status:'realized'
    }));
    await a.waitForFunction(()=>S.transactions.some(row=>row.id==='marketEnd'));
    assert.match(await weeklyNote.innerText(),/Os saldos são iguais/);
    assert.equal(await summary.locator('.weekly-scenario-use dd').innerText(),
      await summary.locator('.weekly-scenario-hold dd').innerText());

    await b.evaluate(()=>firebase.database().ref(dbPath).update({
      initialBalance:1000,v2:{version:1},
      investments:{yieldAsset:{id:'yieldAsset',name:'CDB de teste',amount:500,isReserve:true}},
      investMovements:{
        draw:{id:'draw',investmentId:'yieldAsset',type:'withdraw',date:'2026-12-28',amount:100},
        wrong:{id:'wrong',investmentId:'yieldAsset',type:'aport',date:'2026-12-30',amount:40,reserveRepayment:true}
      },
      transactions:{
        cashDraw:{id:'cashDraw',desc:'Resgate: CDB de teste',investmentMoveId:'draw',date:'2026-12-28',category:'investimento',amount:100,confirmed:true},
        cashWrong:{id:'cashWrong',desc:'Devolução à reserva: CDB de teste',investmentMoveId:'wrong',date:'2026-12-30',category:'investimento',amount:-40,confirmed:true}
      }
    }));
    await a.waitForFunction(()=>S.transactions.some(row=>row.id==='cashWrong'));
    await nav.getByRole('button',{name:'Mais',exact:true}).click();
    await a.getByRole('button',{name:'Investimentos',exact:true}).click();
    await a.getByRole('button',{name:/Movimentar/}).click();
    const investMovement = a.locator('#investMoveModal.open');
    await investMovement.getByRole('button',{name:'Rendimento',exact:true}).click();
    await investMovement.getByLabel('Valor (R$)',{exact:true}).fill('10');
    await investMovement.getByRole('button',{name:'Confirmar',exact:true}).click();
    await editReview.getByRole('button',{name:'Confirmar',exact:true}).click();
    await b.waitForFunction(()=>S.investMovements.some(row=>row.type==='yield'));
    assert.equal(await b.evaluate(()=>curBal()),1060);
    assert.equal(await b.evaluate(()=>getInvestmentCurrentAmount(S.investments[0])),450);

    await nav.getByRole('button',{name:'Extrato',exact:true}).click();
    await a.getByRole('button',{name:/Lista/}).click();
    await a.locator('#txList [data-date="2026-12-30"] .tx-card').filter({hasText:'Devolução à reserva: CDB de teste'}).click();
    await a.locator('#detailModal').getByRole('button',{name:'Editar movimentação'}).click();
    await editMovement.getByLabel('Foi rendimento e ficou aplicado').check();
    if (process.env.NOVAIS_CAPTURE_DIR) {
      await a.screenshot({path:resolve(process.env.NOVAIS_CAPTURE_DIR,'novais-corrigir-rendimento-celular.png'),animations:'disabled'});
    }
    await editMovement.getByRole('button',{name:'Revisar alteração'}).click();
    assert.match(await editReview.innerText(),/Corrigir para rendimento aplicado/);
    assert.equal(await b.evaluate(()=>curBal()),1060);
    await editReview.getByRole('button',{name:'Confirmar',exact:true}).click();
    await b.waitForFunction(()=>!S.transactions.some(row=>row.id==='cashWrong'));
    await editMovement.waitFor({state:'hidden'});
    assert.equal(await b.evaluate(()=>curBal()),1100);
    assert.equal(await b.evaluate(()=>getInvestmentCurrentAmount(S.investments[0])),450);
    assert.equal(await b.evaluate(()=>F.reservePlan(S,td(),td()).pending),10000);

    await nav.getByRole('button',{name:'Mais',exact:true}).click();
    await a.getByRole('button',{name:'Investimentos',exact:true}).click();
    const investmentHistory = a.locator('.investment-history');
    await investmentHistory.getByText('Ver movimentações',{exact:true}).click();
    await investmentHistory.locator('li').filter({hasText:/Rendimento aplicado.*40,00/s})
      .getByRole('button',{name:'Editar movimentação'}).click();
    await editMovement.getByRole('button',{name:'Excluir movimentação'}).click();
    assert.match(await editReview.innerText(),/Excluir movimentação/);
    await editReview.getByRole('button',{name:'Confirmar',exact:true}).click();
    await b.waitForFunction(()=>!S.investMovements.some(row=>row.id==='wrong'));
    assert.equal(await b.evaluate(()=>curBal()),1100);
    assert.equal(await b.evaluate(()=>getInvestmentCurrentAmount(S.investments[0])),410);
    await a.locator('#toastUndo').click();
    await editReview.getByRole('button',{name:'Confirmar',exact:true}).click();
    await b.waitForFunction(()=>S.investMovements.some(row=>row.id==='wrong' && row.type==='yield'));
    assert.equal(await b.evaluate(()=>curBal()),1100);
    assert.equal(await b.evaluate(()=>getInvestmentCurrentAmount(S.investments[0])),450);

    const unauth = await fetch('http://127.0.0.1:9000/users/'+uid+'.json?ns=demo-novais-default-rtdb');
    assert.equal(unauth.status,401);
    const other = await emulate({});
    await other.evaluate(email=>firebase.auth().createUserWithEmailAndPassword(email,'apenas-emulador-456'),'other-'+randomUUID()+'@example.test');
    const rejected = await other.evaluate(uid=>firebase.database().ref('users/'+uid).once('value').then(()=>false,()=>true),uid);
    assert.equal(rejected,true);
    assert.deepEqual(errors,[]);
    assert.deepEqual(external,[]);
    console.log('Emulador: Auth, leitura privada, sincronização, conciliação, exportação, importação, simulações, Extrato, reserva, salários, verba semanal, viagens, teto de cartão, faturas do Extrato e responsividade verificados.');
  } finally {
    await browser?.close();
    server.close();
  }
}
main().catch(error=>{ console.error(error); process.exitCode=1; });
