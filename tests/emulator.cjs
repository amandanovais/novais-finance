/* Execute com os emuladores demo-novais ligados. Endereços de produção são bloqueados. */
const assert = require('node:assert/strict');
const http = require('node:http');
const { readFile } = require('node:fs/promises');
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

    await a.getByRole('button',{name:'Planejar',exact:true}).click();
    await a.getByRole('heading',{name:'Projeção de 12 meses'}).waitFor();
    assert.equal(await a.locator('#v2Months tbody tr').count(),12);
    await a.locator('#v2CashScope').selectOption('joint');
    assert.match(await a.locator('#v2CashSummary').innerText(),/500,00/);
    await a.locator('#v2CashScope').selectOption('me');
    await a.getByRole('button',{name:'Posso comprar?',exact:true}).click();
    await a.locator('#v2BuyForm input[name=desc]').fill('Compra simulada');
    await a.locator('#v2BuyForm input[name=amount]').fill('101.01');
    await a.locator('#v2BuyForm select[name=card]').selectOption('test_card');
    await a.locator('#v2BuyForm input[name=count]').fill('3');
    await a.getByRole('button',{name:'Simular compra'}).click();
    await a.getByRole('button',{name:'Revisar e registrar compra'}).waitFor();
    assert.equal(await a.evaluate(()=>S.cardPurchases.length),0);
    await a.getByRole('button',{name:'Ocultar valores'}).click();
    assert.equal(await a.getByRole('button',{name:'Mostrar valores'}).getAttribute('aria-pressed'),'true');
    for (const width of [320,390,768,1280]) {
      await a.setViewportSize({width,height:844});
      await a.getByRole('button',{name:'Início',exact:true}).click();
      const layout = await a.evaluate(()=>({scroll:document.documentElement.scrollWidth,width:window.innerWidth}));
      assert.ok(layout.scroll<=layout.width+1,JSON.stringify(layout));
    }

    const unauth = await fetch('http://127.0.0.1:9000/users/'+uid+'.json?ns=demo-novais-default-rtdb');
    assert.equal(unauth.status,401);
    const other = await emulate({});
    await other.evaluate(email=>firebase.auth().createUserWithEmailAndPassword(email,'apenas-emulador-456'),'other-'+randomUUID()+'@example.test');
    const rejected = await other.evaluate(uid=>firebase.database().ref('users/'+uid).once('value').then(()=>false,()=>true),uid);
    assert.equal(rejected,true);
    assert.deepEqual(errors,[]);
    assert.deepEqual(external,[]);
    console.log('Emulador: Auth, leitura privada, dois dispositivos, conciliação, exportação, conflito, idempotência, desfazer, simulação e responsividade verificados.');
  } finally {
    await browser?.close();
    server.close();
  }
}
main().catch(error=>{ console.error(error); process.exitCode=1; });
