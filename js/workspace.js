/* Controles da interface. Os cálculos e as operações ficam nos módulos Finance e Operations. */
window.V2 = (() => {
  const O = NovaisOperations;
  const byId = id => document.getElementById(id);
  const text = value => htmlText(value);
  const money = value => fmt(value / 100);
  const uuid = () => crypto.randomUUID();
  const labels = { me: 'Minha conta', partner: 'Conta da parceira', combined: 'Casal consolidado', joint: 'Conta conjunta', shared: 'Compartilhado' };
  const shortcuts = { Reconcile:'Atualizar meu saldo', Plan:'Ver fluxo de caixa', Cards:'Cartões', Assistant:'Meu assistente financeiro', Invest:'Investimentos', Reserve:'Plano da reserva', Signals:'Alertas' };
  const periods = { monthly: 'Mês', weekly: 'Semana', cycle: 'Ciclo' };
  const horizon = () => F.monthEnd(F.plusMonths(td(), 11));
  const p = () => S.v2 || {};
  const bankChoices = () => [['me',labels.me], ...(S.partner.enabled ? [['partner',labels.partner]] : []),
    ...(p().joint?.enabled ? [['joint',p().joint.name || labels.joint]] : [])];
  const set = (id, markup) => { byId(id).innerHTML = markup; };
  const value = (form, name) => form.elements[name].value;
  const amount = (form, name = 'amount') => F.cents(value(form, name));
  function buyTotal(form) {
    const original = amount(form);
    return original + Math.round(original*Number(value(form,'interest'))/100);
  }
  const allCategories = () => [...getAllCats().map(c => c.id), 'fatura', 'investimento', 'salario'];
  const dateFmt = date => date ? dateLabel(date) : '—';
  const metric = rows => '<dl class="workspace-metrics">' + rows.map(([label,val]) =>
    '<div><dt>' + text(label) + '</dt><dd>' + text(val) + '</dd></div>').join('') + '</dl>';
  const list = (rows, empty = 'Nenhum registro neste período.') => rows.length ?
    '<ul class="workspace-list">' + rows.map(row => '<li>' + row + '</li>').join('') + '</ul>' : '<p>' + text(empty) + '</p>';
  const table = (columns, rows, caption) => rows.length ?
    '<table><caption>' + text(caption) + '</caption><thead><tr>' + columns.map(cell =>
      '<th scope="col">' + text(cell) + '</th>').join('') + '</tr></thead><tbody>' + rows.map(([title, ...cells]) =>
      '<tr><th scope="row">' + text(title) + '</th>' + cells.map(cell => '<td>' + text(cell) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table>' : '<p>Nenhum lançamento neste período.</p>';
  const choices = (element, rows) => {
    const before = element.value;
    const markup = rows.map(([id, label]) => '<option value="' + text(id) + '">' + text(label) + '</option>').join('');
    if (element.innerHTML === markup) return;
    element.innerHTML = markup;
    if (rows.some(row => row[0] === before)) element.value = before;
  };
  const openPlan = name => {
    selectPlanPanel(name);
    goPage('Plan');
    byId('planTitle').focus({preventScroll:true});
  };
  const button = (label, action, id = '') =>
    '<button type="button" data-v2-action="' + action + '" data-id="' + text(id) + '">' + text(label) + '</button>';
  const categories = () => getAllCats().filter(row => !['fatura','investimento'].includes(row.id)).map(c => [c.id, c.name]);
  let activePanel = 'Cash';
  let chart, chartSignature, move, buy, statement = [], reconItems = [], pending;
  let investmentEdit;
  const options = {
    balances: 'Saldos', transactions: 'Transações, receitas e despesas', categories: 'Categorias',
    cards: 'Cartões, faturas e parcelas', agreements: 'Acordos', investments: 'Investimentos',
    budgets: 'Orçamentos', goals: 'Metas', forecasts: 'Projeções e regras de planejamento'
  };
  const prompt = 'Use o contexto financeiro JSON que vou anexar. Explique incertezas e diferencie caixa, reserva e limite de crédito. ' +
    'Se eu pedir alterações, gere um arquivo JSON no esquema novais-operations/1 seguindo a especificação incluída no contexto. ' +
    'Copie exportId e baseRevision sem alterá-los. Use identificadores existentes, centavos inteiros, datas ISO e IDs novos para cada operação. ' +
    'Não invente categorias ou movimentações para zerar diferenças não identificadas. Só proponha operações que eu solicitar.';

  function rangeFor(period, today, scope = 'me') {
    if (period === 'weekly') {
      const weekday = new Date(today + 'T00:00:00Z').getUTCDay();
      const start = F.plusDays(today, -((weekday + 6) % 7));
      return [start, F.plusDays(start, 6)];
    }
    if (period === 'cycle') {
      const schedules = (p().cycles || []).filter(row => row.owner === scope);
      const dates = [-1, 0, 1].flatMap(offset => schedules.map(row => F.plusMonths(today, offset, row.day))).sort();
      const previous = dates.filter(date => date <= today).at(-1);
      const next = dates.find(date => date > today);
      if (previous && next) return [previous, F.plusDays(next, -1)];
    }
    return [today.slice(0,7) + '-01', F.monthEnd(today)];
  }

  const weekRange = ({start,end}) => [start,end].map(date=>date.slice(5).split('-').reverse().join('/')).join(' a ');
  function weeklyNumbers(week) {
    return metric([['Já gasto',money(week.spent)],
      ...(week.planned ? [[week.planned<0?'Estornos previstos':'Já previsto',money(Math.abs(week.planned))]] : []),
      [week.over?'Acima da verba':'Resta na semana',money(week.over || week.left)]]);
  }
  function renderWeeklyPreview(id,date,amount,details,{card=false,excludePurchase,installments=1}={}) {
    const target = byId(id);
    if (!F.validDate(date)) {
      target.hidden = true;
      return;
    }
    const entered = amount>0 && amount<=Number.MAX_SAFE_INTEGER/100;
    const draft = {date,amount:entered ? (card?amount:-amount) : 0,...details};
    const week = F.weeklyLiving(S,date,td(),{draft,card,excludePurchase});
    let result = '';
    if (entered && week.added) {
      const status = week.afterOver ? 'Passa da verba em '+money(week.afterOver) :
        'Cabe na verba. Restam '+money(week.afterLeft)+' depois deste gasto.';
      result = '<p class="'+(week.afterOver?'weekly-warning':'weekly-positive')+'"><strong>'+text(status)+'</strong></p>';
      if (card && installments>1) result += '<p>O total da compra entra na verba da semana. As parcelas entram nas faturas.</p>';
    } else if (entered) {
      result = '<p>Este lançamento fica fora da verba do dia a dia.</p>';
    }
    target.hidden = false;
    set(id,'<strong>Verba da semana</strong> <small>'+text(weekRange(week))+'</small>' +
      (week.limit ? '<p class="weekly-limit">Limite de '+text(money(week.limit))+'</p>'+weeklyNumbers(week)+result +
        (entered && week.added ? '<p>Confira o saldo futuro em Posso comprar?</p>' : '') :
        '<p>Defina sua verba semanal no Plano da reserva.</p>'));
  }

  function renderWeeklyPreviews() {
    if (byId('addModal').classList.contains('open')) {
      const target = byId('v2AddWeekly');
      if (editType==='income') target.hidden = true;
      else renderWeeklyPreview('v2AddWeekly',byId('fDate').value,byId('fAmount').valueAsNumber,{
        category:editCat,recurrence:editRec,owner:S.partner.enabled?editOwner:'me',splitMe:Number(byId('fSplitMe').value)
      });
    }
    if (byId('purchaseModal').classList.contains('open')) {
      const card = S.cards.find(row=>row.id===purchaseSelectedCardId);
      if (!card) byId('v2PurchaseWeekly').hidden = true;
      else renderWeeklyPreview('v2PurchaseWeekly',byId('pDate').value,byId('pAmount').valueAsNumber,{
        category:purchaseEditCat,owner:['me','partner'].includes(card.owner)?card.owner:purchaseEditOwner,
        splitMe:Number(byId('pSplitMe').value),subscription:byId('pSubscription').checked
      },{card:true,excludePurchase:byId('purchaseEditId').value || undefined,installments:Number(byId('pInstallments').value)});
    }
    if (activePanel==='Buy' && byId('pagePlan').classList.contains('active')) {
      const form = byId('v2BuyForm');
      const original = form.elements.amount.valueAsNumber;
      const total = original>0 && original<=Number.MAX_SAFE_INTEGER/100 ? buyTotal(form)/100 : 0;
      renderWeeklyPreview('v2BuyWeekly',value(form,'date'),total,{category:value(form,'category')},
        {card:!!value(form,'card'),installments:Number(value(form,'count'))});
    }
  }

  function dashboard() {
    const today = td();
    const cash = cashForecast();
    const credit = F.cardBuyingPower(S,today,cash.through,cash);
    const month = F.cashWindow(cash, F.monthEnd(today));
    const next = cash.nextIncome;
    const short = F.cashWindow(cash, next?.date || month.through);
    const stats = F.monthly(S, today.slice(0,7), today);
    const pending = (p().reconciliations || []).some(row => !row.superseded && row.remainingCents && row.owner === 'me');
    const weekly = F.weeklyLiving(S,today,today);
    const recoveryLeft = !weekly.limit && p().weeklyCapCents>0 ?
      Math.max(0,Math.min(cash.safe,p().weeklyCapCents - categories().reduce((sum,[id])=>
        sum + F.categorySpend(S,id,weekly.start,weekly.end,today),0))) : null;
    const monthEntries = cash.entries.filter(row => row.date <= month.through);
    const liabilities = -monthEntries.filter(row => ['invoice','agreement'].includes(F.kind(row)))
      .reduce((sum,row) => sum + row.amountCents,0);
    const income = stats.income + monthEntries.filter(row => row.amountCents > 0 && !F.internal(row) && F.kind(row) !== 'refund')
      .reduce((sum,row) => sum + row.amountCents,0);
    const upcoming = cash.entries.filter(row => row.amountCents < 0).slice(0,4);
    const { reserve, invested } = reserveState();
    const wealth = F.wealthHistory(S,today);
    const shortTitle = next ? 'Até o próximo recebimento' : 'Até o fim do mês';
    const monthName = MO[Number(today.slice(5,7)) - 1];
    const exactDate = date => date.split('-').reverse().join('/');
    const dateLine = (date, note = '') => '<small>' + text(exactDate(date) + note) + '</small>';
    const status = short.needed ? 'home-risk-value' : '';
    const focus = (label, cents, color, detail = '') =>
      '<div><dt>' + text(label) + '</dt><dd class="' + color + '">' + text(money(cents)) + '</dd>' + detail + '</div>';
    const options = (p().shortcuts || ['Reconcile','Plan']).filter(key=>Object.hasOwn(shortcuts,key))
      .map(key=>button(shortcuts[key],'shortcut',key)).join('');

    set('v2Dashboard', `
      <header class="workspace-heading home-heading">
        <p>${text(new Date().toLocaleDateString('pt-BR',{ weekday:'long', day:'numeric', month:'long' }))}</p>
        <h1>Minha visão financeira</h1>
        <nav class="home-feature-links" aria-label="Acesso rápido aos recursos">
          ${button('Projeção de caixa', 'planPanel', 'Forecast')}
          ${button('Posso comprar?', 'planPanel', 'Buy')}
          ${button('Todos os recursos', 'shortcut', 'More')}
        </nav>
      </header>
      <div class="home-grid">
        <article class="workspace-card home-card home-weekly">
          <h2>Quanto resta para esta semana?</h2>
          ${weekly.limit ? '<p class="home-period">'+text(weekRange(weekly))+' · '+text(money(weekly.limit))+' para o dia a dia</p>'+
            weeklyNumbers(weekly) : '<p>Defina quanto quer gastar com o dia a dia por semana.</p>'+
            (recoveryLeft==null ? '' : metric([['Teto de recuperação restante',money(recoveryLeft)]]))}
          ${button(weekly.limit?'Editar verba semanal':'Definir verba semanal','weeklyConfig')}
        </article>
        <article class="workspace-card home-card home-cash">
          <h2>Dinheiro em conta</h2>
          <dl class="home-key-figures">
            ${focus('Saldo bancário registrado', cash.current, cash.current < 0 ? 'home-risk-value' : '')}
            ${focus(weekly.limit?'Sobra além da verba semanal':'Livre para gastar', cash.safe, cash.safe > 0 ? 'home-positive' : '')}
          </dl>
          ${credit.max == null ? '' : '<p class="home-note">Teto para uma compra extra no cartão em 1× <strong>' +
            text(money(credit.max)) + '</strong> ' + button('Ver por cartão','shortcut','Cards') + '</p>'}
          <div class="workspace-actions">${options}</div>
          ${pending ? '<p class="home-note home-warning">Conciliação em aberto. Confira a diferença antes de gastar.</p>' : ''}
          <div class="home-near">
            <h3>${shortTitle}</h3>
            <p class="home-period">Até ${exactDate(short.through)}, inclusive</p>
            <dl class="home-inline-metrics">
              ${next ? focus('Próximo recebimento', next.amountCents, 'home-positive', dateLine(next.date, next.estimated ? ' · estimado' : ' · previsto')) :
                '<div><dt>Próximo recebimento</dt><dd class="home-unavailable">Sem previsão cadastrada</dd></div>'}
              ${focus('Saídas previstas no período', short.outflow, '')}
              ${focus('Falta em caixa no período', short.needed, status, short.needed ? dateLine(short.lowestDate, ' · ponto mais baixo') : '')}
            </dl>
          </div>
        </article>
        <article class="workspace-card home-card home-month">
          <h2>Fechamento de ${text(monthName.toLowerCase())}</h2>
          <dl class="home-key-figures">
            ${focus('Saldo final projetado', month.end, month.end < 0 ? 'home-risk-value' : 'home-positive', dateLine(month.through))}
            ${focus('Menor saldo previsto no mês', month.lowest, month.lowest < 0 ? 'home-risk-value' : '', dateLine(month.lowestDate))}
          </dl>
          ${metric([
            ['Receitas realizadas',money(stats.income)], ['Saídas realizadas',money(-stats.expense)],
            ['Resultado realizado',money(stats.income + stats.expense)],
            ['Renda comprometida com dívida a vencer', income > 0 ? percent(liabilities / income) : 'Sem renda registrada']
          ])}
          ${month.lowest < 0 && month.end >= 0 ? '<p class="home-note home-warning">O mês pode fechar no positivo mesmo passando por um déficit antes do último dia.</p>' : ''}
        </article>
        <article class="workspace-card home-card home-outlook">
          <h2>Projeção de caixa em 12 meses</h2>
          <p class="home-period">${exactDate(today)} a ${exactDate(cash.through)}</p>
          <dl class="home-key-figures">
            ${focus('Menor saldo previsto em 12 meses', cash.lowest, cash.lowest < 0 ? 'home-risk-value' : '', dateLine(cash.lowestDate))}
            ${focus('Falta para evitar o pior déficit', cash.needed, cash.needed ? 'home-risk-value' : '')}
          </dl>
          ${cash.firstDeficit ? '<p class="home-note home-warning">Primeiro saldo negativo em <strong>' + exactDate(cash.firstDeficit.date) + '</strong></p>' : ''}
          <div class="workspace-actions">
            ${button('Ver projeção mês a mês', 'planPanel', 'Forecast')}
            ${cash.needed ? button('Calcular saque único', 'shortcut', 'Reserve') : ''}
            ${cash.needed ? button('Ver mês do menor saldo', 'forecastMonth', cash.lowestDate.slice(0,7)) : ''}
          </div>
          <details class="home-math">
            <summary>Como calculamos esses valores</summary>
            <ul>
              <li>Partimos do saldo bancário registrado e somamos as entradas e descontamos as saídas por data. No mesmo dia, as entradas previstas entram antes das saídas. Saídas vencidas em aberto entram no dia de hoje.</li>
              <li>A falta em caixa é o valor necessário para trazer a zero o menor saldo do período indicado. O saldo final do mês é o saldo após as movimentações até o último dia desse mês.</li>
              <li>Os 12 meses de calendário incluem o mês atual. Os valores dependem das receitas e despesas cadastradas, incluindo estimativas. O valor livre usa o menor saldo de 12 meses menos a margem de ${text(money(cash.margin))}, com mínimo de zero.</li>
            </ul>
          </details>
        </article>
        <article class="workspace-card home-card home-upcoming">
          <h2>Próximas saídas</h2>
          ${list(upcoming.map(row => '<div class="home-due-row"><span><strong>' + text(row.desc) +
            '</strong><small>' + text(exactDate(row.scheduledDate) + (row.scheduledDate < today ? ' · vencido' : '')) +
            '</small></span><strong>' + text(money(-row.amountCents)) + '</strong></div>'))}
        </article>
        <article class="workspace-card home-card home-assets">
          <h2>Evolução patrimonial registrada</h2>
          ${metric([['Investimentos registrados',money(invested)],['Reserva identificada',money(reserve)]])}
          <div class="workspace-table">${table(['Mês','Saldo do banco','Investimentos','Patrimônio bruto'],
            wealth.map(row=>[row.month,money(row.bank),money(row.invested),money(row.gross)]),'Histórico de valores registrados')}</div>
        </article>
      </div>`);
  }

  function percent(value) {
    return document.body.classList.contains('private-values') ? '••••' : new Intl.NumberFormat('pt-BR', { style:'percent', maximumFractionDigits:1 }).format(value);
  }
  function renderCash() {
    const today = td();
    const scope = byId('v2CashScope').value || 'me';
    const chosen = byId('v2CashMonth').value || today.slice(0,7);
    const start = chosen + '-01', end = F.monthEnd(start);
    const options = { moves: move ? { [move.id]: move.date } : {} };
    const far = cashForecast(horizon(),scope,options);
    const selected = end>far.through ? cashForecast(end,scope,options) : far;
    const { rows:monthRows, opening, closing, closingWithoutLiving } = F.statementMonth(selected,chosen);
    const compareLiving = closing!==closingWithoutLiving;
    let running = opening;
    const daily = [];
    for (let date = start; date <= end; date = F.plusDays(date,1)) {
      const rows = monthRows.filter(row => row.date === date);
      const incoming = rows.filter(row => row.amountCents > 0).reduce((sum,row) => sum + row.amountCents,0);
      const outflow = -rows.filter(row => row.amountCents < 0).reduce((sum,row) => sum + row.amountCents,0);
      running += incoming - outflow;
      daily.push({date, incoming, outflow, running});
    }
    const responsible = far.firstDeficit ? far.entries.filter(row => row.amountCents < 0 &&
      (row.date === far.firstDeficit.date || row.balance < 0)).slice(0,5) : [];
    set('v2CashSummary', metric([
      ['Saldo inicial do mês',money(opening)],
      ...(compareLiving ? [['Saldo no fim do mês se usar a verba',money(closing)],
        ['Saldo no fim do mês se segurar a verba',money(closingWithoutLiving)]] : [['Saldo no fim do mês',money(closing)]]),
      ['Primeiro déficit em 12 meses',dateFmt(far.firstDeficit?.date)], ['Falta no pior ponto em 12 meses',money(far.needed)],
      ['Data do menor saldo em 12 meses',dateFmt(far.lowestDate)],
      ['Recuperação prevista em 12 meses',far.firstDeficit ? dateFmt(far.recovery?.date) : 'Sem déficit']
    ]) + (responsible.length ? '<p>Contas ligadas ao déficit: ' + text(responsible.map(row => row.desc).join(', ')) + '.</p>' : '') +
      (move ? '<p>Simulação: ' + text(move.label) + ' → ' + text(dateFmt(move.date)) + '.</p>' : ''));
    set('v2Daily', table(['Data','Entradas',compareLiving?'Saídas com a verba':'Saídas','Saldo ao fechar'], daily.map(row =>
      [dateFmt(row.date),money(row.incoming),money(-row.outflow),money(row.running)]),'Saldos reais e previstos por dia'));
    set('v2CashRows', table(['Data','Movimentação','Situação','Valor','Saldo após'], monthRows.map(row => [
      dateFmt(row.date), row.desc, row.isVirtualLiving ? 'Verba opcional' :
        F.realized(row,today) ? 'Realizado' : row.estimated ? 'Estimado' : 'Previsto',
      money(row.amountCents), money(row.balance)
    ]), 'Movimentações de ' + chosen));
    choices(byId('v2MoveEntry'), [['','Selecione uma conta'], ...far.entries.filter(row => row.amountCents < 0 && !row.isVirtualLiving)
      .map(row => [String(row.id), row.desc + ' · ' + row.originalDate])]);
    byId('v2ApplyMove').hidden = !move;
    if (!pending) draw(daily);
  }

  function renderForecast() {
    const today = td();
    const scope = byId('v2CashScope').value || 'me';
    byId('v2ForecastSimulation').hidden = !move;
    const forecast = F.months(S,today,{scope,moves:move ? { [move.id]:move.date } : {}});
    set('v2Months', table(['Mês','Saldo final','Menor saldo','Receitas futuras','Parte estimada','Saídas futuras','Dívidas a pagar'],
      forecast.map(row => [row.month,money(row.end),money(row.lowest),money(row.income),money(row.estimated),money(row.outflow),money(row.debt)]),
      'Projeção de caixa a partir de hoje'));
    const debts = [
      ...F.agreements(S,true).map(row => ({...row, group:'a_' + row.acordoId, label:S.acordos.find(a => a.id === row.acordoId)?.name || row.desc, amountCents:-F.unit(row,scope)})),
      ...S.cards.flatMap(card => F.cardInstallments(S,card,true)
        .map(row => ({ ...row, group:'p_' + row.purchaseId, date:row.dueDate,label:row.desc,amountCents:F.unit({...row,amount:row.amountCents/100},scope) })))
    ].filter(row => row.amountCents > 0).sort((a,b)=>b.date.localeCompare(a.date));
    set('v2Debt', list([...new Map(debts.reverse().map(row => [row.group,row])).values()].sort((a,b) => a.date.localeCompare(b.date))
      .map(row => '<strong>' + text(row.label) + '</strong> termina em ' + text(dateFmt(row.date)) + ' · última parcela ' + text(money(row.amountCents)))));
  }

  function draw(daily) {
    if (typeof Chart === 'undefined' || document.body.classList.contains('private-values')) return;
    const theme = document.body.dataset.theme;
    const signature = JSON.stringify([theme,daily.map(row => [row.date,row.running])]);
    if (signature === chartSignature) return;
    chartSignature = signature;
    if (chart) chart.destroy();
    const style = getComputedStyle(document.body);
    const axis = style.getPropertyValue('--text3').trim();
    const purple = style.getPropertyValue('--purple2').trim();
    const red = style.getPropertyValue('--red').trim();
    chart = new Chart(byId('v2CashChart'), {
      type:'line',
      data:{ labels:daily.map(row => row.date.slice(-2)), datasets:[
        { label:'Saldo ao fechar', data:daily.map(row => row.running), borderColor:purple,
          backgroundColor:purple, pointRadius:2, pointHoverRadius:6, tension:.2,
          segment:{ borderColor:ctx => ctx.p0.parsed.y < 0 || ctx.p1.parsed.y < 0 ? red : purple } },
        { label:'Referência zero', data:daily.map(() => 0), borderColor:axis, borderDash:[6,6], pointRadius:0 }
      ] },
      options:{ responsive:true, maintainAspectRatio:false, interaction:{ mode:'index', intersect:false },
        plugins:{ legend:{ labels:{ color:axis } }, tooltip:{ callbacks:{ label:ctx => ctx.dataset.label + ' · ' + money(ctx.parsed.y) } } },
        scales:{ x:{ ticks:{ color:axis } },y:{ ticks:{ color:axis, callback:value => money(value) } } } }
    });
  }

  function renderCycles() {
    const today = td();
    const cycles = p().cycles || [];
    const currentMonth = today.slice(0,7);
    const descriptions = cycles.slice().sort((a,b)=>a.day-b.day).map(cycle => {
      const date = F.plusMonths(today,0,cycle.day);
      const next = [-1,0,1].flatMap(offset => cycles.filter(row => row.owner === cycle.owner)
        .map(row => F.plusMonths(today,offset,row.day))).sort().find(day => day > date);
      const until = next ? F.plusDays(next,-1) : F.monthEnd(date);
      const cash = cashForecast(until,cycle.owner);
      const received = cash.actual.filter(row => row.amount > 0 &&
        (row.cycleId === cycle.id && (row.budgetMonth || row.date.slice(0,7)) === currentMonth ||
         !row.cycleId && row.date >= date && row.date <= until && !F.internal(row) && row.category === 'salario'))
        .reduce((sum,row) => sum + F.unit(row,cycle.owner),0);
      const incoming = cash.entries.filter(row => row.date >= date && row.amountCents > 0 && !F.internal(row))
        .reduce((sum,row)=>sum+row.amountCents,0);
      const bills = [...cash.actual.filter(row => row.date >= date && row.date <= until && F.unit(row,cycle.owner)<0)
        .map(row => ({...row,amountCents:F.unit(row,cycle.owner)})), ...cash.entries.filter(row=>row.date>=date && row.amountCents<0)];
      const committed = -bills.reduce((sum,row)=>sum+row.amountCents,0);
      const difference = received+incoming-committed;
      return '<strong>' + text(cycle.name) + '</strong> · ' + text(labels[cycle.owner] + ' · ' + dateFmt(date) + ' a ' + dateFmt(until)) +
        metric([['Recebido',money(received)], ['Receitas futuras',money(incoming)], ['Contas no ciclo',money(committed)],
          ['Resultado do ciclo',money(difference)], ['Limite de gastos',money(Math.max(0,Math.min(cash.safe,difference)))]]) +
        (bills.length ? '<p>' + text(bills.slice(0,8).map(row=>row.desc).join(', ')) + '</p>' : '') + button('Editar ciclo','cycle',cycle.id);
    });
    set('v2Cycles',list(descriptions,'Cadastre seus recebimentos, como salários nos dias 1 e 15.'));
    choices(byId('v2LinkOptions'), [['','Selecione'], ...cycles.map(row => [row.id,row.name])]);
    choices(byId('v2LinkTx'), [['','Selecione'], ...S.transactions.filter(row => row.amount>0 && !F.internal(row)).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,180)
      .map(row=>[String(row.id),row.date+' · '+row.desc])]);
    const settings = byId('v2Settings');
    if (!settings.contains(document.activeElement)) {
      for (const [input, field] of [['margin','marginCents'],['weekly','weeklyCapCents'],['reserve','reserveCents']])
        settings.elements[input].value = (p()[field] || 0) / 100;
    }
    set('v2Envelopes', list(envelopes().map(row => {
      const [first,last] = rangeFor(row.period,today);
      const used = F.categorySpend(S,row.category,first,last,today);
      const progress = used / row.amountCents;
      const threshold = Math.max(0,...(row.thresholds || [50,75,90,100]).filter(level => progress*100 >= level));
      const estimate = Math.round(used / Math.max(1,F.daysBetween(first,today)+1) * (F.daysBetween(first,last)+1));
      const prior = row.period === 'weekly' ? F.plusDays(first,-7) : F.plusMonths(first,-1);
      const lastPrior = row.period === 'monthly' ? F.monthEnd(prior) : F.plusDays(prior,F.daysBetween(first,last));
      const previous = F.categorySpend(S,row.category,prior,lastPrior,today);
      return '<strong>' + text(getCat(row.category).name + ' · ' + periods[row.period]) + '</strong>' +
        metric([['Orçado',money(row.amountCents)],['Comprometido',money(used)],['Restante',money(row.amountCents-used)],
          ['Percentual',percent(progress)],['Período anterior',money(previous)],['Ritmo projetado',money(estimate)]]) +
        '<p>' + text((threshold ? 'Alerta de ' + threshold + '%. ' : '') + (estimate > row.amountCents ? 'O ritmo de gastos sugere estouro.' : 'Dentro do ritmo do orçamento.')) + '</p>';
    }),'Adicione limites semanais, mensais ou por ciclo.'));
  }
  function envelopes() {
    const result = (p().envelopes || []).filter(row => row.period !== 'monthly' || S.budgets[row.category] > 0).map(row =>
      row.period === 'monthly' ? {...row,amountCents:F.cents(S.budgets[row.category])} : row);
    for (const [category,limit] of Object.entries(S.budgets)) {
      if (limit > 0 && !result.some(row => row.category === category && row.period === 'monthly'))
        result.push({category,period:'monthly',amountCents:F.cents(limit)});
    }
    return result;
  }
  function reserveState() {
    const ids = new Set(S.investments.filter(F.isReserveInvestment).map(row => row.id));
    const invested = F.cents(getTotalInvested());
    const reserve = S.investments.filter(row => ids.has(row.id)).reduce((sum,row)=>sum+F.cents(getInvestmentCurrentAmount(row)),0);
    const withdrawals = S.investMovements.filter(row => ids.has(row.investmentId) && row.type === 'withdraw' &&
      row.date.slice(0,7) === td().slice(0,7) && row.date <= td());
    return { invested, reserve, withdrawals };
  }

  function reserveRepaymentMonths(steps) {
    const monthlyRepayments = new Map();
    for (const step of steps.filter(row=>row.type==='repay')) {
      const month=step.date.slice(0,7);
      monthlyRepayments.set(month,(monthlyRepayments.get(month)||0)+step.amount);
    }
    return [...monthlyRepayments].map(([month,total])=>
      '<div class="reserve-row"><span>'+text(MS[Number(month.slice(5))-1]+' '+month.slice(0,4))+
      '</span><strong>'+text(money(total))+'</strong></div>');
  }

  function singleReserveScenario(today,until,cash) {
    const form = byId('v2ReserveSalary');
    const receipts = cash.entries.filter(row=>row.amountCents>0 && !F.internal(row) && F.kind(row)!=='refund');
    choices(form.elements.receipt,[['','Selecione o recebimento'],...receipts.map(row=>
      [String(row.id),row.desc+' · '+dateFmt(row.date)+' · '+money(row.amountCents)])]);
    const receipt = receipts.find(row=>String(row.id)===value(form,'receipt'));
    const deduction = amount(form);
    const valid = deduction>0 && receipt && deduction<=receipt.amountCents;
    const forecast = valid ? F.ledger(S,today,until,{extra:[{id:'reserve_salary_discount',
      date:receipt.date,amount:-deduction/100,owner:'me',status:'planned',kind:'payrollDeduction'}]}) : cash;
    byId('v2ReserveSalaryStatus').textContent = valid ?
      money(deduction)+' descontados de '+receipt.desc+' em '+dateFmt(receipt.date)+', apenas nesta simulação.' :
      form.elements.amount.value || form.elements.receipt.value ? 'Informe um desconto positivo até o valor do recebimento e selecione sua data.' : '';
    return F.reservePlan(S,today,until,forecast,{single:true});
  }

  function renderReservePlanner() {
    const today = td();
    const until = horizon();
    const cash = F.ledger(S,today,until);
    const plan = F.reservePlan(S,today,until,cash);
    const single = singleReserveScenario(today,until,cash);
    const singleRepayments = reserveRepaymentMonths(single.steps);
    const finalRepayment = single.steps.findLast(row=>row.type==='repay');
    set('v2ReserveSingle',
      '<p>Previsão da sua conta até '+text(dateFmt(until))+'.</p>' +
      '<p class="reserve-single-amount"><span>Valor necessário em um único saque</span><strong>'+text(money(single.needed))+'</strong></p>' +
      (single.drawDate ? metric([['Prazo para o saque',dateFmt(single.drawDate)],['Dia de maior aperto',dateFmt(single.lowestDate)],
        ['Parte coberta pela reserva',money(single.withdrawn)]]) : '<p>Nenhum saque adicional é necessário na projeção atual.</p>') +
      (single.uncovered ? '<p class="workspace-danger">Falta sem cobertura no pior ponto da projeção '+text(money(single.uncovered))+'.</p>' : '') +
      (single.scheduledWithdrawals ? '<p>A previsão já inclui saques programados. O valor acima é o saque adicional.</p>' : '') +
      (single.reconciliationPending ? '<p class="workspace-danger">Conclua a conciliação para confiar no cenário e planejar a devolução.</p>' : '') +
      (single.withdrawn && single.drawDate===today && !single.reconciliationPending ?
        button('Preencher registro do saque único de hoje','reserveToday','single') : '') +
      '<h3>Devoluções por mês</h3>' + list(singleRepayments,single.remaining ?
        'Sem sobra para devoluções adicionais até o fim da projeção.' : 'Sem devoluções adicionais previstas.') +
      metric([['Total previsto para devolver',money(single.repaid)],['Ainda a devolver ao fim da previsão',money(single.remaining)],
        ...(finalRepayment && !single.remaining ? [['Última devolução prevista',dateFmt(finalRepayment.date)]] : [])]));
    const weekly = byId('v2WeeklyLivingForm');
    if (!weekly.contains(document.activeElement)) weekly.elements.amount.value=(p().weeklyLivingCents??20000)/100;
    const weeklyEnabled = Number(p().weeklyLivingCents)||0;
    byId('v2WeeklyLivingStatus').textContent=weeklyEnabled ?
      money(weeklyEnabled)+' por semana incluídos na previsão.' :
      p().weeklyLivingCents===0 ? 'Verba semanal desativada.' : 'Salve o valor para incluir a verba na previsão.';
    const tripBudget = plan.tripBudget;
    const assets = S.investments.filter(asset => F.isReserveInvestment(asset) && (asset.owner || 'me') === 'me');
    const names = new Map(S.investments.map(asset=>[String(asset.id),asset.name]));
    choices(byId('v2ReserveInvestment'),[['','Selecione'],...assets.map(asset=>[String(asset.id),asset.name])]);
    byId('v2ReserveForm').elements.date.max = today;
    byId('v2ReserveForm').querySelector('button[type=submit]').disabled = !assets.length;
    set('v2ReserveSummary', metric([
      ['Já sacado e ainda a devolver',money(plan.pending)],['Saldo da reserva identificada',money(plan.reserve)],
      ['Disponível acima da reserva protegida',money(plan.available)],['Piso protegido',money(plan.floor)]
    ]) + (!assets.length ? '<p>Em Investimentos, edite o investimento com liquidez e marque “Faz parte da reserva de emergência”.</p>' : ''));

    const timeline = plan.steps.map(step=> {
      const title = step.type==='repay' ? 'Devolução sugerida' : step.amount ? 'Saque sugerido' : 'Falta sem cobertura';
      const amount = step.amount || step.uncovered;
      return '<div class="reserve-row"><span>' + text(dateFmt(step.date)) + ' · ' + text(title) +
        '</span><strong>' + text(money(amount)) + '</strong></div>' +
        (step.amount && step.uncovered ? '<p class="workspace-danger">Falta sem cobertura ' + text(money(step.uncovered)) + '</p>' : '') +
        (step.amount && step.date===today ? button('Preencher registro de hoje','reserveToday',step.type) : '');
    });
    const monthlyRepayments = reserveRepaymentMonths(plan.steps);
    const repayments = monthlyRepayments.length ? '<details><summary>Devoluções sugeridas por mês</summary>' +
      list(monthlyRepayments)+'</details>' : '';
    set('v2ReserveSteps', '<p>Previsão para sua conta até ' + text(dateFmt(until)) + '.</p>' +
      (weeklyEnabled || tripBudget ? '<p>Inclui ' +
        [weeklyEnabled ? money(weeklyEnabled)+' por semana para o dia a dia' : '',
          tripBudget ? money(tripBudget)+' em compromissos e provisões de viagem' : ''].filter(Boolean).map(text).join(' e ') + '.</p>' : '') +
      (plan.uncovered ? '<p class="workspace-danger">Maior falta sem cobertura ' + text(money(plan.uncovered)) + '.</p>' : '') +
      (plan.reconciliationPending ? '<p>As sugestões de devolução voltam após resolver a pendência de conciliação.</p>' : '') +
      list(timeline,'Nenhum saque ou devolução sugerido neste período.') + metric([
        ['Total de saques sugeridos',money(plan.withdrawn)],['Total de devoluções sugeridas',money(plan.repaid)],
        ['Ainda a devolver no fim da previsão',money(plan.remaining)]
      ]) + repayments);

    set('v2ReserveHistory',list(plan.history.toReversed().map(row=>{
      return '<div class="reserve-row"><span><strong>' + text(investmentMovementLabel(row)) + '</strong> · ' + text(names.get(String(row.investmentId)) || 'Investimento') +
        ' · <small>' + text(dateFmt(row.date)) + '</small></span><strong>' + text(money(F.cents(row.amount))) + '</strong></div>' +
        ((row.type==='aport' && row.reserveRepayment) ? '<p>Valor abatido do que faltava devolver ' + text(money(row.repaid)) + '.</p>' : '') +
        button('Editar movimentação','editInvestmentMove',row.id) +
        (row.type==='aport' ? button(row.reserveRepayment ? 'Voltar a aporte comum' : 'Marcar como devolução','reserveClassify',row.id) : '');
    }),'Nenhuma movimentação registrada na reserva.'));
  }

  function investmentMovementLabel(row) {
    if (row.type==='yield') return 'Rendimento aplicado';
    if (row.type==='withdraw') return 'Resgate';
    return row.reserveRepayment ? 'Devolução à reserva' : 'Aporte';
  }

  function investmentHistory(investmentId) {
    const history=S.investMovements.filter(row=>String(row.investmentId)===String(investmentId) && F.validDate(row.date))
      .sort((a,b)=>F.compare(b,a));
    if (!history.length) return '';
    return '<details class="investment-history"><summary>Ver movimentações</summary>'+list(history.map(row=>
      '<div class="reserve-row"><span>'+text(investmentMovementLabel(row)+' · '+dateFmt(row.date))+
      '</span><strong>'+text(money(F.cents(row.amount)))+'</strong></div>'+
      button('Editar movimentação','editInvestmentMove',row.id)))+'</details>';
  }

  async function classifyReserveRepayment(id) {
    const expected = snapshot(), state = Store.decode(expected);
    const row = F.reservePlan(state,td(),horizon()).history.find(item=>String(item.id)===id && item.type==='aport');
    if (!row) throw new Error('Aporte da reserva não encontrado.');
    const movement = state.investMovements.find(item=>String(item.id)===id);
    if (row.reserveRepayment) delete movement.reserveRepayment;
    else movement.reserveRepayment=true;
    preview([(row.reserveRepayment ? 'Voltar a aporte comum' : 'Marcar como devolução') + ' · ' +
      money(F.cents(row.amount)) + ' · ' + dateFmt(row.date)],()=>saveState(state,expected));
  }

  function openInvestmentEditor(locator) {
    if (document.body.classList.contains('private-values')) {
      showToast('Toque em Mostrar valores para editar esta movimentação.');
      return;
    }
    const pair = O.investmentPair(Store.decode(snapshot()),locator);
    if (!pair) throw new Error('Não encontrei um único lançamento do Extrato ligado a essa movimentação.');
    investmentEdit = pair;
    const { movement, transaction, investment } = pair;
    const label = investmentMovementLabel(movement);
    const form = byId('v2InvestmentEditForm');
    byId('v2InvestmentEditAsset').textContent = investment ? label+' · '+investment.name : transaction?.desc || label;
    form.elements.amount.value = Math.abs(F.cents(movement.amount))/100;
    form.elements.date.max = td();
    form.elements.date.value = movement.date;
    form.elements.notes.value = movement.notes ?? transaction?.notes ?? '';
    form.elements.asYield.checked = false;
    byId('v2InvestmentYieldOption').hidden = movement.type!=='aport' || !investment;
    byId('v2InvestmentEditDialog').showModal();
  }

  async function reviewInvestmentEdit(form, remove=false) {
    const draft = investmentEdit;
    if (!draft) return;
    const expected = snapshot();
    const movementId = String(draft.movement.id);
    const current = O.investmentPair(Store.decode(expected),{movementId});
    if (!current || !Store.same(current.movement,draft.movement) || !Store.same(current.transaction,draft.transaction))
      throw new Error('A movimentação mudou em outro dispositivo. Abra a edição novamente.');
    const notes = value(form,'notes').trim();
    const priorNotes = draft.movement.notes ?? draft.transaction?.notes ?? '';
    const asYield = form.elements.asYield.checked;
    const operation = remove ? {type:'removeInvestmentMove',movementId} :
      {type:'editInvestmentMove',movementId,amountCents:amount(form),date:value(form,'date'),
        ...(notes!==priorNotes ? {notes} : {}),...(asYield ? {asYield:true} : {})};
    const result = await makePlan([operation],expected);
    if (investmentEdit!==draft || !byId('v2InvestmentEditDialog').open) return;
    const historyId = result.state.v2.history.at(-1).id;
    preview(result.summary,async()=>{
      await saveState(result.state,expected);
      byId('v2InvestmentEditDialog').close();
      showToast(remove ? 'Movimentação excluída. Você pode desfazer pelo histórico.' :
        asYield || draft.movement.type==='yield' ? 'Rendimento registrado no investimento.' :
        'Movimentação atualizada no Extrato e no investimento.',()=>void guarded(()=>undoAction(historyId)));
    });
  }

  function renderTripBudgetInput() {
    const form=byId('v2TripForm');
    const daily=value(form,'method')==='daily';
    byId('v2TripTotal').hidden=daily;
    byId('v2TripDays').hidden=!daily;
    byId('v2TripDaily').hidden=!daily;
    form.elements.amount.required=!daily;
    form.elements.days.required=daily;
    form.elements.daily.required=daily;
    const total=daily ? amount(form,'daily')*Number(value(form,'days')) : amount(form);
    byId('v2TripBudgetPreview').textContent = (daily ? 'Orçamento da viagem ' + money(total) + '. ' : '') +
      (!value(form,'date') ? 'Sem o dia exato, a previsão separa o valor no início do mês.' : '');
    byId('v2TripCancelEdit').hidden=!form.dataset.edit;
  }

  function resetTripForm() {
    const form=byId('v2TripForm');
    delete form.dataset.edit;
    form.reset();
    form.elements.month.value=F.plusMonths(td(),1).slice(0,7);
    renderTripBudgetInput();
  }

  function renderProtect() {
    const { invested, reserve, withdrawals } = reserveState();
    const cash = cashForecast();
    const stats = F.monthly(S,td().slice(0,7),td());
    const month = cashForecast(F.monthEnd(td()));
    const remainingDebt = -F.agreements(S,true).reduce((sum,row)=>sum+F.cents(row.amount),0) +
      S.cards.reduce((sum,card)=>sum+F.cardInstallments(S,card,true).reduce((total,row)=>total+row.amountCents,0),0);
    const gross = cash.current + invested;
    const review = stats.income+stats.expense < 0 || !!cash.firstDeficit || withdrawals.length > 1 ||
      envelopes().some(row => {
        const [first,last] = rangeFor(row.period,td());
        return F.categorySpend(S,row.category,first,last,td()) > row.amountCents;
      });
    set('v2Recovery', metric([
      ['Caixa registrado',money(cash.current)],['Investimentos',money(invested)],['Patrimônio bruto registrado',money(gross)],
      ['Dívidas remanescentes',money(remainingDebt)],['Patrimônio líquido após dívidas',money(gross-remainingDebt)],
      ['Reserva identificada',money(reserve)],['Reserva protegida',money(p().reserveCents || 0)],
      ['Falta para recompor reserva',money(Math.max(0,(p().reserveCents||0)-reserve))],
      ['Resgates da reserva no mês',money(withdrawals.reduce((sum,row)=>sum+F.cents(row.amount),0))],
      ['Estabilização do caixa',cash.firstDeficit ? dateFmt(cash.recovery?.date) : 'Sem déficit previsto'],
      ['Saldo no fim do mês',money(month.end)]
    ]) + (review && !S.modoAperto ? '<p class="workspace-danger">O cenário tem sinais de pressão. Considere ativar a recuperação financeira.</p>' : '') +
      (S.modoAperto ? '<p>Priorize contas essenciais e acompanhe o limite semanal. Novos parcelamentos podem adiar a estabilização.</p>' : '') +
      list(withdrawals.map(row=>text(dateFmt(row.date) + ' · ' + money(F.cents(row.amount)) + ' · ' + (row.notes || 'Motivo não registrado'))),'Nenhum resgate de reserva identificado neste mês.'));
    byId('v2RecoveryToggle').textContent = S.modoAperto ? 'Desativar modo recuperação' : 'Ativar modo recuperação';
    const trips = p().trips || [];
    renderTripBudgetInput();
    choices(byId('v2TripOptions'), [['','Selecione'], ...trips.map(trip=>[trip.id,trip.name])]);
    choices(byId('v2TripPurchase'), [['','Sem cartão vinculado'], ...S.cardPurchases.map(row=>[String(row.id),row.desc+' · '+row.date])]);
    const tripsMarkup = trips.map(trip => {
      const items = trip.items || [];
      let paid = 0, remaining = 0;
      for (const row of items) {
        const purchase = row.purchaseId && S.cardPurchases.find(entry => entry.id === row.purchaseId);
        const card = purchase && S.cards.find(entry => entry.id === purchase.cardId);
        if (purchase && card) {
          const parts = F.cardInstallments(S,card).filter(entry => entry.purchaseId === purchase.id);
          paid += parts.filter(entry=>entry.paid).reduce((sum,entry)=>sum+entry.amountCents,0);
          remaining += parts.filter(entry=>!entry.paid).reduce((sum,entry)=>sum+entry.amountCents,0);
        } else if (row.paid) paid += row.amountCents;
        else remaining += row.amountCents;
      }
      const label = trip.date ? dateFmt(trip.date) : (trip.month || '—') + ' · dia a definir';
      const provision = -F.tripBudgetProvisions(S,trip,td()).reduce((sum,row)=>sum+F.cents(row.amount),0);
      return '<strong>' + text(trip.name) + '</strong> · ' + text(label) +
        (trip.dailyBudgetCents ? '<p>' + text(trip.days+' dias × '+money(trip.dailyBudgetCents)+'/dia') + '</p>' : '') +
        metric([['Orçamento',money(trip.amountCents)],['Pago',money(paid)],['Pendente',money(remaining)],
          trip.projectBudget ? ['Provisão no caixa',money(provision)] : ['Sem destinação',money(trip.amountCents-paid-remaining)]]) +
        button('Editar viagem','tripEdit',trip.id) + list(items.map(row=>
        text([row.name,money(row.amountCents),dateFmt(row.date),row.purchaseId ? 'Cartão vinculado' : row.paid ? 'Pago' : 'Previsto'].join(' · ')) +
        (!row.paid && !row.purchaseId ? ' ' + button('Registrar pagamento','tripPay',row.id) : '')));
    });
    set('v2Trips',list(tripsMarkup,'Nenhuma viagem cadastrada.'));
  }

  function renderCards() {
    const cash = cashForecast();
    const today = cash.today;
    const month = today.slice(0,7);
    const credit = F.cardBuyingPower(S,today,cash.through,cash);
    const statementBills = F.statementCardBills(S,today);
    const statementIds = new Set(statementBills.flatMap(bill=>bill.rows.map(row=>row.id)).filter(id=>id!=null));
    const cardDebt = -cash.entries.filter(row=>row.amountCents<0 && row.date.startsWith(month) &&
      (F.kind(row)==='invoice' || statementIds.has(row.id))).reduce((sum,row)=>sum+row.amountCents,0);
    const salary = F.monthly(S,month,today).income + cash.entries.filter(row=>row.date.startsWith(month) &&
      row.amountCents>0 && !F.internal(row) && F.kind(row)!=='refund').reduce((sum,row)=>sum+row.amountCents,0);
    const best = credit.max>0 && credit.cards.find(row=>row.max===credit.max);
    const reason = { reconciliation:'Conclua a conciliação do saldo da sua conta para recalcular o teto.',
      deficit:'Há um déficit previsto que o plano da reserva não cobre. O teto para novas compras extras é zero.' }[credit.reason];
    const fromStatement = statementBills.length ?
      '<article class="workspace-card" aria-labelledby="cardBillsTitle"><h2 id="cardBillsTitle">Faturas encontradas no Extrato</h2>' +
      list(statementBills.map(({key,name,entry,pending,card})=>
        '<strong>'+text(card?.name || name)+'</strong><p>'+text(entry.desc)+' · '+text(pending ? 'Em aberto' : 'Realizada')+
        ' · '+text(dateFmt(entry.date))+' · <strong>'+text(money(-F.cents(entry.amount)))+'</strong></p>' +
        (card ? '<p>'+text(card.archived ? 'Cartão arquivado' : 'Cartão cadastrado')+'</p>' :
          button('Completar dados de '+name,'completeCard',key)))) + '</article>' : '';
    const needsCardData = statementBills.some(bill=>!bill.card);
    const empty = needsCardData ?
      'Complete os dados de um cartão encontrado no Extrato para calcular o teto.' :
      'Cadastre um cartão seu ou compartilhado para estimar o teto pela sua conta.';
    set('v2CardsSummary','<header class="workspace-heading"><h1>Cartões</h1></header>' + (needsCardData ? fromStatement : '') +
      '<article class="workspace-card"><h2>Quanto posso gastar no cartão?</h2>' +
      (credit.max == null ? '<p>'+text(empty)+'</p>' :
        metric([['Teto para uma compra extra hoje em 1×',money(credit.max)]]) +
        (best ? '<p><strong>'+text(best.card.name)+'</strong> · vence em '+text(dateFmt(best.dueDate))+'</p>' : '') +
        '<p>Estimativa para a sua conta nos próximos 12 meses, depois das contas, da verba semanal, das viagens cadastradas e da devolução à reserva.</p>' +
        '<p>Os cartões usam o mesmo caixa. Confira o teto de cada um antes de comprar.</p>' +
        (reason ? '<p class="workspace-danger">'+text(reason)+'</p>' : '') +
        button('Simular uma compra parcelada','planPanel','Buy')) +
      '</article>' + (needsCardData ? '' : fromStatement) + '<article class="workspace-card"><h2>Visão consolidada</h2>' +
      metric([['Faturas a pagar neste mês',money(cardDebt)],['Renda do mês comprometida',salary > 0 ? percent(cardDebt/salary) : 'Sem renda de referência'],
        ['Limite informado pelos bancos',money(credit.cards.reduce((sum,row)=>sum+F.cents(row.card.limit),0))]]) +
      list(credit.cards.map(({card,installments:parts,dueDate,paid,bank,max}) => {
        const nextTracked = parts.map(row=>row.dueDate).sort()[0];
        const manual = statementBills.filter(bill=>bill.card===card && bill.pending).map(bill=>bill.entry).sort(F.compare)[0];
        const nextManual = manual && (!nextTracked || manual.date<=nextTracked) ? manual : null;
        const due = nextManual ? -F.cents(nextManual.amount) :
          parts.filter(row=>row.dueDate===nextTracked).reduce((sum,row)=>sum+row.amountCents,0);
        const personal = card.personalLimit == null ? null : F.cents(card.personalLimit);
        return '<strong>'+text(card.name)+'</strong>' + metric([
          [nextManual ? 'Próxima fatura no Extrato' : 'Próxima fatura',money(due)],
          ['Vencimento',dateFmt(nextManual?.date || nextTracked)],['Fechamento','Dia '+card.closingDay],
          ['Limite do banco disponível (estimado)',money(bank)],['Limite pessoal',personal==null?'A definir':money(personal)],
          ['Teto para compra extra em 1×',max == null ? 'Conta da parceira' : money(max)],
          ['Vencimento de uma compra hoje',paid ? 'Fatura já paga' : dateFmt(dueDate)],
          ['Parcelas e compras em aberto',String(parts.length)]
        ]) + button('Definir limite pessoal','cardLimit',card.id);
      }),'Nenhum cartão ativo.') + '</article>');
  }

  function renderSignals() {
    const today = td(), last = F.monthEnd(today), first = today.slice(0,7)+'-01', previous = F.plusMonths(first,-1);
    const growth = categories().map(([id,name])=>{
      const a = F.categorySpend(S,id,previous,F.monthEnd(previous),today);
      const b = F.categorySpend(S,id,first,last,today);
      return {name, delta:b-a};
    }).filter(row=>row.delta>0).sort((a,b)=>b.delta-a.delta).slice(0,5);
    const cash = cashForecast();
    const reserves = reserveState();
    const envelopesExceeded = envelopes().filter(row=>{
      const [begin,end]=rangeFor(row.period,today);
      return F.categorySpend(S,row.category,begin,end,today)>=row.amountCents;
    }).map(row=>getCat(row.category).name);
    const signals = [];
    if (cash.firstDeficit) signals.push('Primeiro déficit previsto em ' + dateFmt(cash.firstDeficit.date) +
      '. No pior ponto dos 12 meses, em ' + dateFmt(cash.lowestDate) + ', faltam ' + money(cash.needed) + '.');
    if (reserves.withdrawals.length > 1) signals.push('Resgates no mês: ' + reserves.withdrawals.length + '. Revise despesas que exigiram uso da reserva.');
    if (envelopesExceeded.length) signals.push('Categorias no limite: ' + envelopesExceeded.join(', ') + '.');
    const impulse=S.transactions.filter(row=>row.impulsive&&F.realized(row,today)&&row.date>=first&&row.amount<0);
    if (impulse.length) signals.push(impulse.length+' compras marcadas como impulso, somando '+money(-impulse.reduce((sum,row)=>sum+F.unit(row,'me'),0))+'.');
    if (growth.length) signals.push(...growth.map(row=>row.name + ' cresceu ' + money(row.delta) + ' em relação ao mês anterior.'));
    if (calcDuplicateAlert().length) signals.push('Há possíveis lançamentos duplicados. Compare data, descrição e valor no extrato.');
    set('v2Signals',list(signals.map(text),'Nenhum alerta detectado.') + '<p>O risco de caixa compara o menor saldo projetado com zero. Crescimento compara despesas por categoria com o mês anterior.</p>');
    const rec = detectRecurrences().map(row => text(row.desc + ' · ' + fmt(row.amount) + ' · ' + row.months.size + ' meses'));
    const subscriptions = S.cardPurchases.filter(row=>row.category==='streaming' || row.kind==='subscription' || row.subscription).map(row=>text(
      row.desc + ' · ' + fmt(row.amount) + ' · ' + dateFmt(row.date)));
    set('v2Subscriptions',list([...new Set([...rec,...subscriptions])],'Nenhuma recorrência identificada.'));
  }

  function renderReconcile() {
    const form = byId('v2Reconcile');
    const scope = form.elements.owner.value || 'me';
    const current = cashForecast(td(),scope).current;
    const input = form.elements.target.value;
    const total = reconItems.reduce((sum, row) => sum + signedReconcile(row),0);
    set('v2ReconcileTotals', metric([
      ['Saldo calculado',money(current)], ['Saldo no banco',input ? money(F.cents(input)) : 'A informar'],
      ['Diferença inicial',input ? money(F.cents(input)-current) : '—'],
      ['Falta conciliar',input ? money(F.cents(input)-current-total) : '—']
    ]));
    set('v2ReconcileItems',list(reconItems.map((row,i)=>text(row.desc + ' · ' + dateFmt(row.date) + ' · ' + money(signedReconcile(row))) +
      ' ' + button('Remover','removeRecon',i)),'Finalize com pendência se ainda houver valores sem identificação.'));
    const rows = (p().reconciliations || []).slice().reverse();
    set('v2ReconcileHistory', list(rows.map(row=>{
      const record = (p().history || []).find(item=>item.operationIds?.some(id=>'v2_'+id===row.id));
      return '<strong>' + text(labels[row.owner] + ' · ' + new Date(row.at).toLocaleString('pt-BR')) + '</strong> · ' +
        text(row.superseded ? 'Substituída' : row.remainingCents ? 'Pendência ' + money(row.remainingCents) : 'Conciliada') +
        (record && !record.undoneAt ? ' ' + button('Desfazer','undo',record.id) : '');
    })));
  }
  function signedReconcile(row) {
    return row.type === 'createTransaction' ? row.amountCents :
      row.type === 'investmentMove' && row.movement === 'withdraw' ? row.amountCents : -row.amountCents;
  }

  function renderClosing() {
    const first=pfx(S.currentYear,S.currentMonth)+'-01', last=F.monthEnd(first);
    const rows=Object.entries(S.budgets).filter(([,limit])=>F.cents(limit)>0).map(([id,limit])=>{
      const actual=F.categorySpend(S,id,first,last,td(),'me',{realizedOnly:true});
      return [getCat(id).name,money(F.cents(limit)),money(actual),money(F.cents(limit)-actual)];
    });
    set('v2ClosingSummary','<article class="workspace-card"><h2>Planejado e realizado</h2><div class="workspace-table">'+
      table(['Categoria','Orçamento','Realizado','Diferença'],rows,'Envelopes mensais · '+first.slice(0,7))+'</div></article>');
  }
  function renderShortcuts() {
    const selected=p().shortcuts||['Reconcile','Plan'];
    set('v2ShortcutOptions',Object.entries(shortcuts).map(([id,label])=>
      '<label class="workspace-check"><input type="checkbox" name="shortcut" value="'+id+'"'+(selected.includes(id)?' checked':'')+'> '+text(label)+'</label>').join(''));
  }
  function renderHistory() {
    const history=[...(p().history||[]),...(p().restoredHistory||[]).map(row=>({...row,restored:true}))].sort((a,b)=>b.at.localeCompare(a.at));
    set('v2History',list(history.map(row=> '<strong>' +
      text(new Date(row.at).toLocaleString('pt-BR')) + '</strong> · ' + text(document.body.classList.contains('private-values') ? 'Valores ocultos' : row.label) +
      (row.undoneAt ? ' · Desfeita' : row.restored ? ' · Histórico restaurado' : ' ' + button('Desfazer','undo',row.id)))));
  }

  function render() {
    const current = document.querySelector('.page.active')?.id;
    if (!current) return;
    renderWeeklyPreviews();
    if (current === 'pageHome') { dashboard(); return; }
    if (current === 'pageCards') return;
    if (current === 'pageReserve') { renderReservePlanner(); return; }
    if (current === 'pageMore') {
      renderShortcuts();
      const form=byId('v2JointForm');
      if (!form.contains(document.activeElement)) {
        form.elements.enabled.checked=!!p().joint?.enabled;
        form.elements.name.value=p().joint?.name||'';
        form.elements.balance.value=(p().joint?.initialBalanceCents||0)/100;
      }
      return;
    }
    if (!['pagePlan','pageReconcile','pageAssistant','pageSignals','pageStatements'].includes(current)) return;
    const owners = bankChoices();
    document.querySelectorAll('[data-v2-owners]').forEach(element=>choices(element,owners));
    document.querySelectorAll('[data-v2-categories]').forEach(element=>choices(element,categories()));
    if (current === 'pageAssistant') renderHistory();
    if (current === 'pageSignals') renderSignals();
    if (current === 'pageReconcile') {
      choices(byId('v2ReconcileInvest'),[['','Selecione'],...S.investments.map(row=>[String(row.id),row.name])]);
      renderReconcile();
    }
    if (current === 'pagePlan') {
      choices(byId('v2CashScope'),owners.length>1 ? [...owners,['combined',labels.combined]] : owners);
      choices(byId('v2BuyCard'),[['','Débito ou Pix'],...S.cards.filter(card=>!card.archived).map(row=>[String(row.id),row.name])]);
      if (activePanel==='Cash') renderCash();
      if (activePanel==='Forecast') renderForecast();
      if (activePanel==='Cycle') renderCycles();
      if (activePanel==='Buy') {
        renderWeeklyPreviews();
        renderWishes();
      }
      if (activePanel==='Protect') renderProtect();
    }
  }

  function selectPlanPanel(name) {
    activePanel = name;
    document.querySelectorAll('[data-plan-panel]').forEach(control=>{
      const active = name === control.dataset.planPanel;
      byId(control.getAttribute('aria-controls')).hidden = !active;
      control.setAttribute('aria-pressed', String(active));
    });
    byId('v2PlanScope').hidden = !['Cash','Forecast'].includes(name);
  }

  function panel(name) {
    selectPlanPanel(name);
    render();
  }
  function togglePrivacy() {
    const enabled = document.body.classList.toggle('private-values');
    localStorage.setItem('novais_private', enabled ? '1' : '0');
    byId('privacyBtn').textContent = enabled ? 'Mostrar valores' : 'Ocultar valores';
    byId('privacyBtn').setAttribute('aria-label', byId('privacyBtn').textContent);
    byId('privacyBtn').setAttribute('aria-pressed',String(enabled));
    if (byId('v2ReviewDialog').open) byId('v2ReviewDialog').close();
    if (byId('v2InvestmentEditDialog').open) byId('v2InvestmentEditDialog').close();
    byId('v2BuyResult').replaceChildren();
    byId('v2IncomeResult').replaceChildren();
    renderAll();
  }

  function snapshot() {
    if (!dataSession?.ready || dataSession.writing) throw new Error('Aguarde a sincronização dos dados.');
    return Store.clone(dataSession.raw);
  }
  async function saveState(proposed, expected) {
    if (!dataSession?.ready || dataSession.writing || !Store.same(expected,dataSession.raw)) {
      throw new Error('Os dados mudaram. Revise a operação novamente.');
    }
    installState(proposed);
    if (!await sync({ reviewed:true, expected })) throw new Error('As alterações não foram gravadas.');
  }
  async function makePlan(operations, raw) {
    const revision = await O.revision(raw);
    const file = { schema:O.schema, exportId:uuid(), baseRevision:revision, batchId:uuid(),
      operations:operations.map(op=>({ ...op, id:op.id || uuid() })) };
    return O.prepare(raw,file,{today:td(),categories:allCategories(),currentRevision:revision});
  }
  async function local(operations, { review = false, backup = false, onSuccess } = {}) {
    const expected = snapshot();
    const result = await makePlan(operations,expected);
    if (review) {
      preview(result.summary, async () => {
        if (backup) backupForReview(expected);
        await saveState(result.state,expected);
        onSuccess?.();
      },backup);
    } else {
      await saveState(result.state,expected);
      onSuccess?.();
    }
    return result;
  }
  function preview(lines, action, backup = false) {
    pending = action;
    byId('v2ReviewNote').textContent = backup ? 'Ao confirmar, o aplicativo baixa um backup anterior e grava o histórico.' :
      'Confira o impacto de cada alteração antes de confirmar.';
    set('v2ReviewList',lines.map(row=>'<li>'+text(document.body.classList.contains('private-values') ? 'Alteração com valores ocultos' : row)+'</li>').join(''));
    byId('v2ReviewDialog').showModal();
  }
  function backupForReview(expected) {
    if (!dataSession?.ready || dataSession.writing || !Store.same(expected,dataSession.raw)) throw new Error('Os dados mudaram. Abra a prévia novamente.');
    exportBackup();
  }

  async function importOperations(input) {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    const expected = snapshot();
    if (file.size > 1024*1024) throw new Error('O limite para operações é 1 MB.');
    const payload = JSON.parse(await file.text());
    const currentRevision = await O.revision(expected);
    const result = O.prepare(expected,payload,{today:td(),categories:allCategories(),currentRevision});
    preview(result.summary,async () => {
      backupForReview(expected);
      await saveState(result.state,expected);
      byId('v2AssistantMessage').textContent = 'Operações aplicadas. Você pode desfazê-las no histórico.';
    },true);
  }
  async function undoAction(id) {
    const expected = snapshot();
    const result = O.undo(expected,id);
    preview(['Desfazer as alterações deste registro do histórico.'],async () => {
      backupForReview(expected);
      await saveState(result,expected);
      showToast('Operação desfeita.');
    },true);
  }
  async function exportContext(form) {
    const raw = snapshot();
    const state = Store.decode(raw);
    const from = value(form,'from'), until = value(form,'until');
    if (!F.validDate(from) || !F.validDate(until) || from > until) throw new Error('Informe um período válido.');
    const selected = new Set(new FormData(form).getAll('group'));
    if (!selected.size) throw new Error('Selecione pelo menos um grupo.');
    const select = (rows, keys, inPeriod = false) => rows.filter(row => !inPeriod || (row.date >= from && row.date <= until))
      .map(row => Object.fromEntries(keys.filter(k => Object.hasOwn(row,k)).map(k => [k,row[k]])));
    const exportId = uuid();
    const payload = { schema:'novais-context/1', exportedAt:new Date().toISOString(), exportId,
      baseRevision:await O.revision(raw), period:{from,until}, currency:'BRL' };
    const response = await fetch('./docs/chatgpt.md');
    const context = payload;
    if (!response.ok) throw new Error('Não foi possível incluir a especificação do formato.');
    context.operationsSpecification = await response.text();
    if (selected.has('balances')) {
      const active = bankChoices().map(([id])=>id);
      const scope = active.length>1 ? [...active,'combined'] : active;
      context.balances = scope.map(owner=>({owner, currentCents:F.ledger(state,td(),td(),{scope:owner}).current}));
    }
    if (selected.has('transactions')) {
      const rows=state.transactions.map(row=>({...row,amountCents:F.cents(row.amount),kind:F.kind(row)}));
      context.transactions=select(rows,
        ['id','desc','date','category','owner','splitMe','confirmed','status','recurrence','budgetMonth','cycleId','kind','amountCents'],true);
    }
    if (selected.has('categories')) context.categories = getAllCats().map(row=>({id:row.id,name:row.name}));
    if (selected.has('cards')) {
      context.cards = select(state.cards,['id','name','owner','limit','closingDay','dueDay','personalLimit','archived']);
      context.cardPurchases = select(state.cardPurchases,['id','cardId','desc','date','category','amount','owner','splitMe','installments'],true);
      context.paidInvoices = select(state.cardInvoicesPaid,['cardId','invoiceKey','paidDate','amountMe','amountPartner','amountJoint'])
        .filter(row=>row.paidDate>=from && row.paidDate<=until);
      context.openInvoices = F.invoiceEntries(state).filter(row=>row.date>=from&&row.date<=until);
    }
    if (selected.has('agreements')) context.agreements = select(state.acordos,
      ['id','name','startDate','originalAmount','installmentAmount','totalInstallments','paidInstallments','withheldInNetSalary']);
    if (selected.has('investments')) {
      context.investments = select(state.investments,['id','name','type','amount','startDate','rate','isReserve']);
      context.investmentMovements = select(state.investMovements,['id','investmentId','type','amount','date','reserveWithdrawal','reserveRepayment'],true);
    }
    if (selected.has('budgets')) { context.budgets = state.budgets; context.envelopes = envelopes(); }
    if (selected.has('goals')) context.goals = select(state.objectives,['id','name','targetAmount','currentAmount','monthlyAmount','deadline','owner']);
    if (selected.has('forecasts')) {
      context.forecast = F.months(state,td()).filter(row=>row.month>=from.slice(0,7)&&row.month<=until.slice(0,7));
      context.rules = { marginCents:p().marginCents||0, reserveCents:p().reserveCents||0, weeklyCapCents:p().weeklyCapCents||0, weeklyLivingCents:p().weeklyLivingCents||0,
        cycles:select(p().cycles||[],['id','name','owner','day','amountCents','estimate']), recoveryMode:state.modoAperto };
    }
    downloadJson('novais-contexto-'+td()+'.json',context);
  }
  function openChatGPT() {
    window.open('https://chatgpt.com/','_blank','noopener,noreferrer');
    navigator.clipboard?.writeText(prompt).then(()=>showToast('Prompt copiado. Anexe seu arquivo no ChatGPT.'))
      .catch(()=>showToast('Abra “Ver prompt” para copiar o texto manualmente.'));
  }

  function renderWishes() {
    set('v2Wishes',list((p().wishes || []).map(row=>{
      const unlocked = Date.now() >= row.createdAt + 72*3600000;
      const release = new Date(row.createdAt+72*3600000).toLocaleString('pt-BR');
      return '<strong>'+text(row.op.desc)+'</strong> · '+text(money(Math.abs(row.op.amountCents)))+' · '+
        text(unlocked ? 'Reflexão concluída' : 'Refletir até '+release) +
        (unlocked ? ' '+button('Simular novamente','wishUse',row.id) : '')+' '+button('Remover','wishRemove',row.id);
    }),'Nenhum desejo cadastrado.'));
  }
  async function simulateBuy(operation) {
    const before = snapshot();
    const base = Store.decode(before);
    const result = await makePlan([operation],before);
    const today = td();
    const baseline = F.months(base,today);
    const projected = F.months(result.state,today);
    let low = Math.min(...projected.map(row=>row.lowest));
    const total = Math.abs(operation.amountCents);
    const price = operation.installments ? F.installment(total,operation.installments,1) : total;
    const impacts = envelopes().filter(row=>row.category===operation.category).map(row=>{
      const [start,end] = rangeFor(row.period,operation.date);
      return {row, spent:F.categorySpend(base,row.category,start,end,today), added:total};
    });
    const cash = F.ledger(base,today,horizon());
    const selectedCard = base.cards.find(row=>row.id===operation.cardId);
    const limits = selectedCard && F.cardLimitAvailable(selectedCard,F.cardInstallments(base,selectedCard,true));
    const overCard = limits && total > Math.min(limits.bank,limits.personal ?? limits.bank);
    const protectsReserve = selectedCard && selectedCard.owner!=='partner';
    let unsafe = !protectsReserve && calcSafeSpend()===0;
    let afterHorizon = false;
    let belowMargin = low<cash.margin;
    if (protectsReserve) {
      const plan = F.reservePlan(base,today,cash.through,cash);
      const after = F.cashAfterReserve(F.ledger(result.state,today,cash.through),plan.steps);
      const dates = Array.from({length:operation.installments},(_,i)=>{
        const cycle = F.invoiceCycle(operation.date,i+1,Number(selectedCard.closingDay)||1,Number(selectedCard.dueDay)||1);
        return F.cardPaymentDate(base,today,selectedCard,cycle);
      }).sort();
      low = Math.min(...after.values());
      belowMargin = [...after].some(([date,balance])=>date>=dates[0] && balance<cash.margin);
      afterHorizon = dates.at(-1)>cash.through;
      unsafe = !!(plan.uncovered || plan.reconciliationPending || belowMargin);
    }
    const overBudget = impacts.some(row=>row.spent+row.added>row.row.amountCents);
    const affected = projected.filter((row,i)=>row.end!==baseline[i].end || row.outflow!==baseline[i].outflow);
    const goals = S.objectives.filter(row=>row.deadline && row.deadline>=today && row.currentAmount<row.targetAmount);
    const goalRisk = goals.filter(row=>affected.some(month=>month.month===row.deadline.slice(0,7) &&
      month.end<Math.max(0,F.cents(row.targetAmount)-F.cents(row.currentAmount))));
    const conclusion = low<0 || overCard || unsafe ?
      'Compra não recomendada no cenário atual' : afterHorizon || overBudget || S.modoAperto || belowMargin || goalRisk.length ?
      'Compra exige atenção' : 'Compra compatível com o orçamento';
    set('v2BuyResult','<h3>'+text(conclusion)+'</h3>'+metric([
      ['Total com juros',money(total)],['Primeira parcela',money(price)],
      [protectsReserve ? 'Menor saldo com a compra e o plano da reserva' : 'Menor saldo após a compra',money(low)],
      ['Metas que merecem revisão',goalRisk.length ? goalRisk.map(row=>row.name).join(', ') : 'Nenhuma identificada']
    ]) + (impacts.length ? list(impacts.map(row=>text(periods[row.row.period]+': '+money(row.spent+row.added)+' de '+money(row.row.amountCents)))) : '<p>Sem envelope para esta categoria.</p>') +
      (overCard ? '<p class="workspace-danger">A compra ultrapassa o limite bancário ou pessoal.</p>' : '') +
      (protectsReserve && belowMargin ? '<p class="workspace-danger">Com a compra, a projeção ficaria abaixo da margem de segurança mantendo o plano da reserva.</p>' : '') +
      (afterHorizon ? '<p>Há parcelas após os 12 meses analisados.</p>' : '') +
      '<div class="workspace-table">' + table(['Mês','Saldo original','Saldo com a compra','Mudança','Saídas futuras / renda'],
        affected.map(row=>{
          const previous=baseline.find(month=>month.month===row.month);
          const income = row.income + F.monthly(base,row.month,today).income;
          return [row.month,money(previous.end),money(row.end),money(row.end-previous.end),income ? percent(row.outflow/income) : '—'];
        }),'Meses afetados na projeção de 12 meses')+'</div><div class="workspace-actions">'+
      button('Revisar e registrar compra','buySave')+button('Guardar por 72 horas','buyWish')+'</div>');
    buy = { operation, result, before };
  }

  async function applyMove() {
    if (!move) return;
    const { id,date,label } = move;
    const expected = snapshot();
    if (!Store.same(expected,move.expected)) throw new Error('Os dados mudaram. Simule a conta novamente.');
    const state = Store.decode(expected);
    const row=state.transactions.find(item=>String(item.id)===id);
    if (row && !F.realized(row,td())) {
      row.date=date;
      row.status='planned';
      row.confirmed=false;
    } else {
      state.v2.dueOverrides ||= {};
      state.v2.dueOverrides[id]=date;
    }
    preview([label+' · novo vencimento '+dateFmt(date)],async ()=>{
      await saveState(state,expected);
      move = null;
      render();
    });
  }

  async function loadStatement(input) {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    if (file.size > 1024*1024) throw new Error('Limite de 1 MB por extrato.');
    statement = NovaisStatements.parse(await file.text());
    set('v2StatementRows',list(statement.map((row,index)=>
      '<label class="workspace-check"><input type="checkbox" data-statement-row="'+index+'"> '+
      text(row.date+' · '+row.desc+' · '+money(row.amountCents))+'</label><label>Categoria<select data-statement-category="'+index+'">'+
      categories().map(([id,name])=>'<option value="'+text(id)+'">'+text(name)+'</option>').join('')+'</select></label>')));
    byId('v2ReviewStatement').hidden = false;
  }
  async function reviewStatement() {
    const checked = [...document.querySelectorAll('[data-statement-row]:checked')];
    if (!checked.length) throw new Error('Selecione e classifique ao menos uma movimentação.');
    await local(checked.map(element=>{
      const index=Number(element.dataset.statementRow);
      return {type:'createTransaction',...statement[index],
        owner:byId('v2StatementOwner').value,category:document.querySelector('[data-statement-category="'+index+'"]').value};
    }),{review:true,backup:true,onSuccess:()=>{
      statement=[]; byId('v2StatementRows').replaceChildren(); byId('v2ReviewStatement').hidden=true;
    }});
  }

  const actions = {
    undo:undoAction,
    weeklyConfig:()=>{
      goPage('Reserve');
      const section=byId('weeklyLivingConfig');
      section.focus({preventScroll:true});
      section.scrollIntoView({block:'start'});
    },
    shortcut:id=>{
      if (id === 'Plan') openPlan('Cash');
      else if (id === 'More' || Object.hasOwn(shortcuts,id)) goPage(id);
    },
    planPanel:openPlan,
    editInvestmentMove:id=>openInvestmentEditor({movementId:id}),
    removeInvestmentEdit:()=>reviewInvestmentEdit(byId('v2InvestmentEditForm'),true),
    reserveClassify:classifyReserveRepayment,
    clearReserveSalary:()=>{
      byId('v2ReserveSalary').reset();
      renderReservePlanner();
    },
    reserveToday:type=>{
      const today=td();
      const until=horizon();
      const plan=type==='single' ? singleReserveScenario(today,until,F.ledger(S,today,until)) : F.reservePlan(S,today,until);
      const step=plan.steps.find(row=>row.date===today && row.type===(type==='single'?'withdraw':type) && row.amount);
      if (!step) return;
      const form=byId('v2ReserveForm');
      form.elements.kind.value=step.type==='withdraw'?'withdraw':'aport';
      form.elements.amount.value=step.amount/100;
      form.elements.date.value=today;
      form.elements.invest.focus();
    },
    forecastMonth:month=>{
      byId('v2CashMonth').value = month;
      openPlan('Cash');
    },
    removeRecon:index=>{ reconItems.splice(Number(index),1); renderReconcile(); },
    cycle:id=>{
      const form=byId('v2CycleForm');
      const row=(p().cycles||[]).find(cycle=>cycle.id===id);
      if (!row) return;
      form.dataset.edit=id;
      for (const key of ['name','owner','day']) form.elements[key].value=row[key];
      form.elements.amount.value=row.amountCents/100;
      form.elements.estimate.checked=row.estimate;
      form.elements.name.focus();
    },
    cardLimit:async id=>{
      const expected=snapshot();
      const state=Store.decode(expected);
      const card=state.cards.find(row=>String(row.id)===id);
      if (!card) return;
      const input=window.prompt('Limite pessoal em reais. Deixe em branco para usar apenas o limite bancário.',card.personalLimit ?? '');
      if (input == null) return;
      const parsed=Number(input.replace(',','.'));
      if (input.trim() && (!Number.isFinite(parsed)||parsed<0||parsed>1e9)) throw new Error('Limite inválido.');
      if (input.trim()) card.personalLimit=F.cents(parsed)/100;
      else delete card.personalLimit;
      await saveState(state,expected);
    },
    completeCard:key=>{
      const bill=F.statementCardBills(S,td()).find(row=>row.key===key);
      if (bill && !bill.card) openCardModal(null,bill);
    },
    buySave:()=>{
      if (!buy) return;
      const { result,before }=buy;
      preview(result.summary,async ()=>{
        await saveState(result.state,before);
        buy=null;
        set('v2BuyResult','<p>Compra registrada.</p>');
      });
    },
    buyWish:async ()=>{
      if (!buy) return;
      const expected=snapshot(), state=Store.decode(expected);
      state.v2.wishes ||= [];
      if (state.v2.wishes.some(row=>Store.same(Store.clean(row.op),Store.clean(buy.operation)))) throw new Error('Este desejo já está na lista.');
      state.v2.wishes.push({id:uuid(),createdAt:Date.now(),op:buy.operation});
      await saveState(state,expected);
    },
    wishUse:async id=>{
      const row=(p().wishes||[]).find(item=>item.id===id);
      if (!row || Date.now()<row.createdAt+72*3600000) return;
      await simulateBuy({...row.op,date:row.op.date<td()?td():row.op.date});
    },
    wishRemove:async id=>{
      const expected=snapshot(), state=Store.decode(expected);
      state.v2.wishes=(state.v2.wishes||[]).filter(row=>row.id!==id);
      await saveState(state,expected);
    },
    tripReset:resetTripForm,
    reserveTripPlan:()=>{
      openPlan('Protect');
      const form=byId('v2TripForm');
      if (!form.dataset.edit && !form.elements.name.value) form.elements.method.value='daily';
      renderTripBudgetInput();
      form.elements.name.focus({preventScroll:true});
      form.scrollIntoView({block:'center'});
    },
    tripEdit:id=>{
      const trip=(p().trips||[]).find(row=>row.id===id);
      if (!trip) return;
      const form=byId('v2TripForm');
      form.dataset.edit=id;
      form.elements.name.value=trip.name;
      form.elements.month.value=trip.month || (trip.date||'').slice(0,7);
      form.elements.date.value=trip.date||'';
      form.elements.owner.value=trip.owner||'me';
      form.elements.method.value=trip.dailyBudgetCents?'daily':'total';
      form.elements.amount.value=trip.amountCents/100;
      form.elements.days.value=trip.days||5;
      form.elements.daily.value=trip.dailyBudgetCents ? trip.dailyBudgetCents/100 : 200;
      form.elements.projectBudget.checked=trip.projectBudget===true;
      renderTripBudgetInput();
      form.elements.name.focus();
    },
    tripPay:async id=>{
      const expected=snapshot(), state=Store.decode(expected);
      const trip=(state.v2.trips||[]).find(row=>row.items?.some(item=>item.id===id));
      const item=trip?.items.find(row=>row.id===id);
      if (!item || item.paid || item.purchaseId) return;
      const result=await makePlan([{type:'createTransaction',desc:trip.name+' · '+item.name,amountCents:-item.amountCents,
        category:'outros',date:td(),owner:trip.owner}],expected);
      const updated=result.state.v2.trips.find(row=>row.id===trip.id).items.find(row=>row.id===id);
      updated.paid=true;
      updated.transactionId=result.state.transactions.at(-1).id;
      const journal=result.state.v2.history.at(-1);
      journal.changes.push({section:'v2',field:'trips',before:state.v2.trips,after:result.state.v2.trips});
      preview(result.summary,()=>saveState(result.state,expected));
    }
  };
  async function guarded(task) {
    try { await task(); }
    catch (error) {
      const message = error instanceof SyntaxError ? 'JSON inválido.' : error.message;
      byId('v2AssistantMessage').textContent = message;
      alert(message);
    }
  }
  function submit(id, task) {
    byId(id).addEventListener('submit',event=>{ event.preventDefault(); void guarded(()=>task(event.currentTarget)); });
  }
  submit('v2ContextForm', exportContext);
  submit('v2InvestmentEditForm',reviewInvestmentEdit);
  submit('v2ReserveSalary',renderReservePlanner);
  byId('v2ReserveSalary').addEventListener('input',renderReservePlanner);
  submit('v2ReserveForm', form=>{
    const investmentId=value(form,'invest'), movement=value(form,'kind'), date=value(form,'date');
    const notes=value(form,'notes').trim();
    const investment=S.investments.find(row=>String(row.id)===investmentId);
    if (!F.isReserveInvestment(investment) || (investment.owner || 'me')!=='me')
      throw new Error('Selecione um investimento da sua reserva.');
    return local([{type:'investmentMove',investmentId,movement,date,amountCents:amount(form),
      reserveRepayment:movement==='aport',...(notes?{desc:notes}:{})}],{review:true,onSuccess:()=>{
      form.elements.amount.value='';
      form.elements.notes.value='';
      showToast(movement==='yield' ? 'Rendimento registrado na reserva.' : 'Movimentação registrada no extrato e na reserva.');
    }});
  });
  submit('v2JointForm',async form=>{
    const expected=snapshot(), state=Store.decode(expected), balance=amount(form,'balance');
    const name=value(form,'name').trim()||labels.joint;
    if (/[<>]/.test(name) || Math.abs(balance)>1e11) throw new Error('Nome ou saldo inicial inválido.');
    state.v2.joint={ enabled:form.elements.enabled.checked, name, initialBalanceCents:balance };
    await saveState(state,expected);
    showToast('Conta conjunta salva.');
  });
  submit('v2Shortcuts',async form=>{
    const expected=snapshot(), state=Store.decode(expected);
    const selected=new FormData(form).getAll('shortcut').filter(key=>Object.hasOwn(shortcuts,key));
    if (!selected.length) throw new Error('Selecione pelo menos um atalho.');
    state.v2.shortcuts=selected;
    await saveState(state,expected);
    showToast('Atalhos salvos.');
  });
  submit('v2MoveDateForm', form=>{
    const id=value(form,'entry'), date=value(form,'date');
    const row=cashForecast(horizon(),byId('v2CashScope').value||'me').entries.find(item=>String(item.id)===id);
    if (!row || !F.validDate(date) || date<td() || date>horizon()) throw new Error('Selecione uma conta e uma data dentro do horizonte.');
    move={id,date,label:row.desc,expected:snapshot()};
    renderCash();
  });
  submit('v2IncomeForm',form=>{
    const start=value(form,'month')+'-01', delta=amount(form);
    if (!F.validDate(start) || !delta) throw new Error('Informe mês e variação diferentes de zero.');
    const items=Array.from({length:12},(_,i)=>({
      id:'income_'+i,desc:'Variação de renda',amount:delta/100,date:F.plusMonths(start,i,Math.max(1,Number(td().slice(-2)))),
      status:'planned',owner:'me',kind:delta>0?'income':'expense'
    })).filter(row=>row.date>=td());
    const original=F.months(S,td()), changed=F.months(S,td(),{extra:items});
    set('v2IncomeResult','<div class="workspace-table">'+table(['Mês','Saldo original','Saldo simulado'],
      changed.map((row,i)=>[row.month,money(original[i].end),money(row.end)]),'Somente simulação')+'</div>');
  });
  submit('v2CycleForm',async form=>{
    await local([{type:'updatePlan',cycle:{id:form.dataset.edit||uuid(),name:value(form,'name').trim(),
      owner:value(form,'owner'),day:Number(value(form,'day')),amountCents:amount(form),estimate:form.elements.estimate.checked}}]);
    delete form.dataset.edit;
    form.reset();
  });
  submit('v2LinkCycle',form=>local([{type:'editTransaction',transactionId:value(form,'tx'),
    cycleId:value(form,'cycle'),budgetMonth:value(form,'month')}],{review:true}));
  submit('v2Settings',form=>local([{type:'updatePlan',marginCents:amount(form,'margin'),
    weeklyCapCents:amount(form,'weekly'),reserveCents:amount(form,'reserve')}]));
  submit('v2BudgetForm',form=>local([{type:'createBudget',category:value(form,'category'),period:value(form,'period'),
    amountCents:amount(form),thresholds:value(form,'thresholds').split(',').map(value=>Number(value.trim()))}]));
  submit('v2BuyForm',form=>{
    const count=Number(value(form,'count')), cardId=value(form,'card');
    const total=buyTotal(form);
    const common={desc:value(form,'desc').trim(),category:value(form,'category'),date:value(form,'date')};
    if (!cardId && count!==1) throw new Error('Escolha um cartão para parcelar.');
    return simulateBuy(cardId ? {type:'createInstallment',...common,cardId,installments:count,amountCents:total} :
      {type:'createTransaction',...common,amountCents:-total});
  });
  byId('v2BuyForm').addEventListener('input',renderWeeklyPreviews);
  const weeklyInputs = new Set(['fAmount','fDate','fSplitMe','fSplitPartner','pAmount','pDate','pSplitMe','pSplitPartner','pSubscription','pInstallments']);
  document.addEventListener('input',event=>{
    if (weeklyInputs.has(event.target.id)) renderWeeklyPreviews();
  });
  submit('v2ReconcileItem',form=>{
    const kind=value(form,'kind'), owner=byId('v2Reconcile').elements.owner.value, desc=value(form,'desc').trim();
    const cost=amount(form), date=value(form,'date');
    if (!F.validDate(date) || date>td()) throw new Error('Informe a data da movimentação até hoje.');
    if (!desc || cost<=0) throw new Error('Informe descrição e valor positivo.');
    if (kind==='transfer') {
      const toOwner=value(form,'toOwner');
      if (!toOwner || toOwner===owner) throw new Error('Selecione uma conta de destino diferente da origem.');
      reconItems.push({type:'transfer',toOwner,desc,date,amountCents:cost});
    } else if (kind==='aport' || kind==='withdraw') {
      const investmentId=value(form,'invest');
      if (!investmentId) throw new Error('Selecione o investimento.');
      reconItems.push({type:'investmentMove',investmentId,movement:kind,desc,date,amountCents:cost});
    } else reconItems.push({type:'createTransaction',desc,category:value(form,'category'),
      amountCents:kind==='expense'?-cost:cost,kind,date});
    form.elements.desc.value='';
    form.elements.amount.value='';
    renderReconcile();
  });
  submit('v2Reconcile',form=>local([{type:'reconcile',owner:value(form,'owner'),date:td(),targetCents:amount(form,'target'),items:reconItems}],
    {review:true,backup:true,onSuccess:()=>{ reconItems=[]; form.elements.target.value=''; renderReconcile(); }}));
  submit('v2WeeklyLivingForm',form=>{
    const weeklyLivingCents=amount(form);
    return local([{type:'updatePlan',weeklyLivingCents}],{onSuccess:()=>showToast(weeklyLivingCents ?
      'Verba semanal incluída na previsão.' : 'Verba semanal desativada.')});
  });
  byId('v2TripForm').addEventListener('input',renderTripBudgetInput);
  submit('v2TripForm',async form=>{
    const expected=snapshot(), state=Store.decode(expected), name=value(form,'name').trim(), date=value(form,'date');
    const month=date ? date.slice(0,7) : value(form,'month');
    const daily=value(form,'method')==='daily';
    const days=daily ? Number(value(form,'days')) : null;
    const dailyBudgetCents=daily ? amount(form,'daily') : null;
    const budget=daily ? days*dailyBudgetCents : amount(form);
    if (!name || /[<>]/.test(name) || (date && !F.validDate(date)) || !F.validDate(month+'-01') ||
      !(budget>0 && Number.isSafeInteger(budget) && budget<=1e11) ||
      (daily && (!Number.isInteger(days)||days<1||days>90))) throw new Error('Informe destino, mês e um orçamento válido.');
    const owner=value(form,'owner');
    if (!bankChoices().some(([key])=>key===owner)) throw new Error('Selecione uma conta disponível.');
    state.v2.trips ||= [];
    const existing=state.v2.trips.find(row=>row.id===form.dataset.edit);
    const settings={name,month,date:date||null,days,dailyBudgetCents,amountCents:budget,owner,
      projectBudget:form.elements.projectBudget.checked};
    if (existing) Object.assign(existing,settings);
    else state.v2.trips.push({id:uuid(),items:[],...settings});
    await saveState(state,expected);
    resetTripForm();
    showToast('Viagem salva.');
  });
  submit('v2TripItemForm',async form=>{
    const expected=snapshot(), state=Store.decode(expected), date=value(form,'date'), cost=amount(form);
    const trip=(state.v2.trips||[]).find(row=>row.id===value(form,'trip'));
    const purchaseId=value(form,'purchaseId');
    if (!trip || !F.validDate(date) || cost<=0) throw new Error('Informe viagem, data e um valor positivo.');
    if (purchaseId && state.v2.trips.some(row=>row.items?.some(item=>item.purchaseId===purchaseId))) throw new Error('A compra já está vinculada a uma viagem.');
    trip.items ||= [];
    trip.items.push({id:uuid(),name:value(form,'category'),date,amountCents:cost,paid:form.elements.paid.checked,purchaseId:purchaseId||null});
    await saveState(state,expected);
  });

  document.addEventListener('click', event=>{
    const control=event.target.closest('[data-v2-action]');
    if (control && actions[control.dataset.v2Action]) void guarded(()=>actions[control.dataset.v2Action](control.dataset.id));
  });
  byId('v2ConfirmReview').addEventListener('click',()=>{
    if (!pending) return;
    const action=pending;
    byId('v2ReviewDialog').close();
    pending=null;
    void guarded(action);
  });
  byId('v2Import').addEventListener('change',event=>void guarded(()=>importOperations(event.currentTarget)));
  byId('v2StatementFile').addEventListener('change',event=>void guarded(()=>loadStatement(event.currentTarget)));
  byId('v2Reconcile').addEventListener('input',()=>renderReconcile());
  byId('v2Reconcile').elements.owner.addEventListener('change',()=>{reconItems=[];renderReconcile();});
  byId('v2Prompt').value=prompt;
  set('v2ContextOptions',Object.entries(options).map(([id,label])=>
    '<label class="workspace-check"><input name="group" value="'+id+'" type="checkbox"> '+text(label)+'</label>').join(''));
  byId('v2ContextForm').elements.from.value=td().slice(0,7)+'-01';
  byId('v2ContextForm').elements.until.value=F.monthEnd(td());
  byId('v2CashMonth').value=td().slice(0,7);
  resetTripForm();
  byId('v2BuyForm').elements.date.value=td();
  byId('v2ReserveForm').elements.date.value=td();
  byId('v2ReconcileItem').elements.date.value=td();
  if (localStorage.getItem('novais_private')==='1') togglePrivacy();
  function clearSession() {
    move=null; buy=null; pending=null; investmentEdit=null; reconItems=[]; statement=[];
    if (byId('v2ReviewDialog').open) byId('v2ReviewDialog').close();
    if (byId('v2InvestmentEditDialog').open) byId('v2InvestmentEditDialog').close();
    byId('v2InvestmentEditForm').reset();
    byId('v2InvestmentEditAsset').replaceChildren();
    for (const id of ['v2BuyResult','v2IncomeResult','v2ReconcileItems','v2ReconcileTotals','v2ReconcileHistory',
      'v2ReviewList','v2History','v2StatementRows','v2AssistantMessage']) byId(id).replaceChildren();
    resetTripForm();
    byId('v2WeeklyLivingForm').reset();
    byId('v2ReserveForm').reset();
    byId('v2ReserveSalary').reset();
    byId('v2ReserveForm').elements.date.value=td();
    byId('v2Reconcile').reset();
    byId('v2ReconcileItem').reset();
    byId('v2ReconcileItem').elements.date.value=td();
    byId('v2BuyForm').reset();
    byId('v2BuyForm').elements.date.value=td();
    byId('v2ReviewStatement').hidden=true;
  }
  return { render, renderCards, renderClosing, renderWeeklyPreviews, panel, togglePrivacy, clearSession, openChatGPT, clearMove:()=>{move=null;render();},
    applyMove:()=>void guarded(applyMove), reviewStatement:()=>void guarded(reviewStatement),
    editInvestmentTransaction:id=>void guarded(()=>openInvestmentEditor({transactionId:id})),
    investmentHistory,
    recordInvestmentYield:(investmentId,value,date,notes)=>void guarded(()=>local([{
      type:'investmentMove',movement:'yield',investmentId,amountCents:F.cents(value),date,...(notes ? {desc:notes} : {})
    }],{review:true,onSuccess:()=>{
      closeModal('investMoveModal');
      showToast('Rendimento registrado no investimento.');
    }})) };
})();
